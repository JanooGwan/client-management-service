import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { credentials, passwordHash, passwordMatches } from './auth.ts';

const passwordInput = z.strictObject({
  currentPassword: credentials.shape.password,
  password: credentials.shape.password,
  passwordConfirm: credentials.shape.password
}).refine(v => v.password === v.passwordConfirm);
const logoutInput = z.strictObject({ id: z.union([z.uuid(), z.literal('all')]) });

// Serialize security changes with login issuance. Recheck the session after
// waiting for the lock, since another device may have revoked it meanwhile.
async function change<T>(pool: pg.Pool, req: FastifyRequest,
  action: (db: pg.PoolClient, hash: string) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const owner = await db.query('SELECT password_hash FROM accounts WHERE id=$1 AND demo_owner IS NULL FOR NO KEY UPDATE',
      [req.accountId]);
    const session = await db.query('SELECT 1 FROM sessions WHERE account_id=$1 AND token_hash=$2 AND expires_at>now()',
      [req.accountId, req.sessionHash]);
    if (!owner.rowCount || !session.rowCount) throw Object.assign(new Error(), {statusCode:401});
    const result = await action(db, owner.rows[0].password_hash);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

async function logoutAll(db: pg.PoolClient, id: string) {
  await db.query('DELETE FROM remembered_logins WHERE account_id=$1', [id]);
  await db.query('DELETE FROM sessions WHERE account_id=$1', [id]);
}

export function profileRoutes(pool: pg.Pool) {
  return async function profile(api: FastifyInstance) {
    api.addHook('preHandler', async req => {
      if (req.ownerId !== req.accountId) throw Object.assign(new Error(), {statusCode:403});
    });
    const checkLimit = api.createRateLimit({
      max: 5, timeWindow: '1 minute', keyGenerator: req => 'profile:' + req.accountId
    });
    async function limit(req: FastifyRequest) {
      const result = await checkLimit(req);
      if (!result.isAllowed && result.isExceeded) throw Object.assign(new Error(), {statusCode:429});
    }

    api.get('/', {prefixTrailingSlash:'no-slash'}, async req => {
      // Retain remembered logins even between the expiry of a token and its refresh.
      const { rows } = await pool.query(`WITH logins AS (
        SELECT id,device,expires_at - interval '720 hours' AS started,true AS remembered
          FROM remembered_logins WHERE account_id=$1 AND expires_at>now()
        UNION ALL
        SELECT public_id,device,expires_at - interval '24 hours',false
          FROM sessions WHERE account_id=$1 AND expires_at>now() AND login_id IS NULL
      )
      SELECT l.*, l.id=coalesce(s.login_id,s.public_id) AS current, a.email
      FROM sessions s JOIN accounts a ON a.id=s.account_id CROSS JOIN logins l
      WHERE s.token_hash=$2 AND s.account_id=$1 AND s.expires_at>now()
      ORDER BY current DESC, started DESC`, [req.accountId,req.sessionHash]);
      if (!rows.length) throw Object.assign(new Error(), {statusCode:401});
      return { email:rows[0].email, sessions:rows.map(({email,...login}) => login) };
    });

    api.post('/logout', async (req, reply) => {
      const { id } = logoutInput.parse(req.body);
      const found = await change(pool, req, async db => {
        if (id === 'all') {
          await logoutAll(db, req.accountId);
          return true;
        }
        const saved = await db.query('DELETE FROM remembered_logins WHERE account_id=$1 AND id=$2', [req.accountId,id]);
        if (saved.rowCount) return true;
        const one = await db.query('DELETE FROM sessions WHERE account_id=$1 AND public_id=$2 AND login_id IS NULL',
          [req.accountId,id]);
        return !!one.rowCount;
      });
      return found ? reply.code(204).send() : reply.code(404).send({error:'이미 종료된 로그인이에요.'});
    });

    api.post('/withdraw', { preHandler:limit }, async (req, reply) => {
      const {currentPassword} = z.strictObject({currentPassword:credentials.shape.password}).parse(req.body);
      const deadline = await change(pool, req, async (db, hash) => {
        if (!await passwordMatches(currentPassword, hash)) return null;
        const {rows} = await db.query(`UPDATE accounts SET withdrawal_until=clock_timestamp()+interval '168 hours'
          WHERE id=$1 AND withdrawal_until IS NULL RETURNING withdrawal_until`, [req.accountId]);
        if (!rows.length) throw Object.assign(new Error(), {statusCode:401});
        await db.query('UPDATE monthly_schedules SET enabled=false WHERE account_id=$1 AND enabled', [req.accountId]);
        await db.query('DELETE FROM email_codes WHERE account_id=$1', [req.accountId]);
        await logoutAll(db, req.accountId);
        return rows[0].withdrawal_until;
      });
      if (!deadline) return reply.code(400).send({error:'현재 비밀번호를 확인하세요.'});
      return {withdrawalUntil:deadline};
    });

    api.post('/password', { preHandler:limit }, async (req, reply) => {
      const data = passwordInput.parse(req.body);
      if (data.password === data.currentPassword) {
        return reply.code(400).send({error:'현재와 다른 새 비밀번호를 입력하세요.'});
      }
      const ok = await change(pool, req, async (db, hash) => {
        if (!await passwordMatches(data.currentPassword, hash)) return false;
        await db.query('UPDATE accounts SET password_hash=$2 WHERE id=$1', [req.accountId,await passwordHash(data.password)]);
        await db.query('DELETE FROM email_codes WHERE account_id=$1', [req.accountId]);
        await logoutAll(db,req.accountId);
        return true;
      });
      return ok ? reply.code(204).send() : reply.code(400).send({error:'현재 비밀번호를 확인하세요.'});
    });
  };
}
