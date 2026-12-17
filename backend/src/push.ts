import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { TokenMessage } from 'firebase-admin/messaging';
import type pg from 'pg';
import { z } from 'zod';
import { currentSchedules } from './monthly.ts';
import { logError } from './log.ts';

export type PushConfig = { key: Buffer; send: (message: TokenMessage) => Promise<unknown> };

export async function loadPush(): Promise<PushConfig | undefined> {
  const projectId = process.env.MEETLY_FCM_PROJECT_ID;
  if (!projectId) return;
  const hex = process.env.MEETLY_FCM_TOKEN_KEY ?? '';
  if (!/^[a-f\d]{64}$/i.test(hex)) throw new Error('FCM 토큰용 32바이트 암호화 키가 필요합니다.');
  const { initializeApp, applicationDefault } = await import('firebase-admin/app');
  const { getMessaging } = await import('firebase-admin/messaging');
  const client = getMessaging(initializeApp({ projectId, credential: applicationDefault() }));
  return { key: Buffer.from(hex, 'hex'), send: message => client.send(message) };
}

function encrypt(token: string, key: Buffer, session: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(session));
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

function decrypt(data: Buffer, key: Buffer, session: string) {
  const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  cipher.setAAD(Buffer.from(session));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
}

export function pushRoutes(api: FastifyInstance, pool: pg.Pool, config?: PushConfig) {
  const path = '/push/device';
  api.get(path, async req => {
    if (req.accountId !== req.ownerId) return { available: false, enabled: false };
    const device = await pool.query('SELECT 1 FROM push_devices WHERE session_hash=$1', [req.sessionHash]);
    return { available: !!config, enabled: !!device.rowCount };
  });
  api.put(path, { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (req.accountId !== req.ownerId) return reply.code(403).send({ error: '체험 중에는 알림을 켤 수 없어요.' });
    if (!config) return reply.code(503).send({ error: '푸시 알림 서비스가 연결되지 않았어요.' });
    const { token } = z.strictObject({ token: z.string().min(20).max(4096).regex(/^\S+$/) }).parse(req.body);
    const hash = createHash('sha256').update(token).digest('hex');
    // On a shared device only the latest signed-in session can receive notifications.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [hash]);
      await client.query('DELETE FROM push_devices WHERE token_hash=$1 AND session_hash<>$2', [hash, req.sessionHash]);
      await client.query(`INSERT INTO push_devices(session_hash,token_hash,encrypted_token) VALUES($1,$2,$3)
        ON CONFLICT(session_hash) DO UPDATE SET token_hash=excluded.token_hash,encrypted_token=excluded.encrypted_token`,
        [req.sessionHash, hash, encrypt(token, config.key, req.sessionHash)]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally { client.release(); }
    return reply.code(204).send();
  });
  api.delete(path, async (req, reply) => {
    if (req.accountId !== req.ownerId) return reply.code(403).send({ error: '내 수첩에서 변경하세요.' });
    await pool.query('DELETE FROM push_devices WHERE session_hash=$1', [req.sessionHash]);
    return reply.code(204).send();
  });
}

const messages: Record<string, string> = {
  awaiting_approval: '24시간 안에 발송할 월간 문자의 문구를 승인해 주세요.',
  held: '월간 문자 발송을 보류했어요. 앱에서 확인해 주세요.',
  review: '월간 문자 발송 결과를 확인해 주세요.',
  reminder: '월간 문자를 직접 발송할 시간이에요.',
};

export async function runPush(pool: pg.Pool, config: PushConfig, at = new Date()) {
  await pool.query('DELETE FROM push_devices d USING sessions s WHERE d.session_hash=s.token_hash AND s.expires_at<=now()');
  const owners = await pool.query(`SELECT DISTINCT s.account_id FROM sessions s
    JOIN push_devices d ON s.token_hash=d.session_hash WHERE s.expires_at>now()`);
  for (const { account_id } of owners.rows) {
    for (const schedule of await currentSchedules(pool, account_id, at)) {
      const { state, month, id } = schedule;
      const until = Date.parse(schedule.due_at) - at.getTime();
      const pending = state === 'awaiting_approval' && schedule.mode === 'automatic' && until > 0 && until <= 86400000;
      if (!pending && !schedule.attention) continue;
      // The claim is atomic across workers. A completed claim has no retry date.
      const claims = await pool.query(`WITH claimed AS (
        INSERT INTO push_deliveries(session_hash,schedule_id,month,kind,retry_after)
        SELECT d.session_hash,$2,$3,$4,now()+interval '5 minutes' FROM push_devices d
        JOIN sessions s ON s.token_hash=d.session_hash WHERE s.account_id=$1 AND s.expires_at>now()
        ON CONFLICT(session_hash,schedule_id,month,kind) DO UPDATE
          SET attempts=push_deliveries.attempts+1,retry_after=excluded.retry_after
          WHERE push_deliveries.retry_after<=now() AND push_deliveries.attempts<3
        RETURNING session_hash)
        SELECT d.* FROM claimed JOIN push_devices d USING(session_hash)`, [account_id, id, month, state]);
      for (const device of claims.rows) {
        const session = device.session_hash;
        try {
          // Earlier deliveries may have taken long enough for the user to log out.
          const active = await pool.query(`SELECT 1 FROM push_devices d
            JOIN sessions s ON s.token_hash=d.session_hash
            WHERE d.session_hash=$1 AND d.token_hash=$2 AND s.expires_at>now()`, [session, device.token_hash]);
          if (!active.rowCount) continue;
          const token = decrypt(device.encrypted_token, config.key, session);
          await config.send({
            token, data: { kind: 'monthly' }, notification: { title: 'Meetly', body: messages[state] },
            android: { ttl: 3600000, notification: { tag: 'meetly-monthly' } },
            apns: { headers: { 'apns-expiration': String(Math.floor(at.getTime()/1000) + 3600) } },
          });
          await pool.query(`UPDATE push_deliveries SET retry_after=NULL
            WHERE session_hash=$1 AND schedule_id=$2 AND month=$3 AND kind=$4`, [session, id, month, state]);
        } catch (e) {
          if ((e as { code?: string })?.code === 'messaging/registration-token-not-registered') {
            await pool.query('DELETE FROM push_devices WHERE session_hash=$1 AND token_hash=$2', [session, device.token_hash]);
          } else logError('월간 푸시 알림 실패. 기기별 최대 3회 시도합니다.', e);
        }
      }
    }
  }
}

export function startPushWorker(pool: pg.Pool, config: PushConfig) {
  let pending: Promise<void> | undefined;
  const tick = () => {
    pending ??= runPush(pool, config)
      .catch(error => logError('월간 푸시 알림 확인 실패', error))
      .finally(() => { pending = undefined; });
  };
  const timer = setInterval(tick, 60000);
  timer.unref();
  tick();
  return { async stop() { clearInterval(timer); await pending; } };
}
