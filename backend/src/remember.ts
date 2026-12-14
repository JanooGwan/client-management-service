import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('hex');
const cookie = '__Host-meetly-refresh';

function read(req: FastifyRequest) {
  const value = req.headers.cookie?.split(/;\s*/).find(part => part.startsWith(cookie + '='))?.slice(cookie.length + 1);
  return value && /^[a-f0-9]{64}$/.test(value) ? digest(value) : null;
}

function write(reply: FastifyReply, value = '', remaining = 0) {
  reply.header('Set-Cookie', cookie + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + remaining);
}

// Only store a coarse label. It is a hint, never proof of device identity.
function device(req: FastifyRequest) {
  const ua = req.headers['user-agent'] ?? '';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android 휴대폰' : 'Android 태블릿';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad|Macintosh.*Mobile/.test(ua)) return 'iPad';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Macintosh/.test(ua)) return 'Mac';
  return '웹 브라우저';
}

export async function issueLogin(pool: pg.Pool, req: FastifyRequest, reply: FastifyReply,
  user: { id: string; password_hash: string }, remember: boolean, cancelWithdrawal?: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // A password reset while scrypt was running must not produce a valid login.
    const valid = await client.query(`SELECT withdrawal_until FROM accounts
      WHERE id=$1 AND password_hash=$2 AND (withdrawal_until IS NULL OR withdrawal_until>clock_timestamp())
      FOR NO KEY UPDATE`, [user.id, user.password_hash]);
    if (!valid.rowCount) throw Object.assign(new Error(), { statusCode: 401 });
    const deadline: Date | null = valid.rows[0].withdrawal_until;
    if (deadline && deadline.toISOString() !== cancelWithdrawal) {
      await client.query('ROLLBACK');
      return reply.code(409).send({error:'탈퇴 신청 중인 계정이에요.', withdrawalUntil:deadline});
    }
    if (deadline) {
      // A stale confirmation cannot cancel a later request or restore an expired account.
      const restored = await client.query(`UPDATE accounts SET withdrawal_until=NULL
        WHERE id=$1 AND withdrawal_until=$2 AND withdrawal_until>clock_timestamp()`, [user.id,deadline]);
      if (!restored.rowCount) throw Object.assign(new Error(), { statusCode:401 });
    }
    const previous = read(req);
    if (remember || previous) {
      await client.query('DELETE FROM remembered_logins WHERE expires_at <= now() OR secret_hash=$1', [previous]);
    }
    await client.query('DELETE FROM sessions WHERE expires_at <= now()');
    const token = secret();
    const refresh = remember ? secret() : '';
    const loginId = remember ? (await client.query(
      'INSERT INTO remembered_logins(account_id,secret_hash,device) VALUES($1,$2,$3) RETURNING id',
      [user.id, digest(refresh), device(req)])).rows[0].id : null;
    const result = loginId
      ? await client.query(`INSERT INTO sessions(token_hash,account_id,login_id,expires_at)
          VALUES ($1,$2,$3,now()+interval '1 day') RETURNING expires_at`, [digest(token), user.id, loginId])
      : await client.query(`INSERT INTO sessions(token_hash,account_id,device,expires_at)
          VALUES ($1,$2,$3,now()+interval '1 day') RETURNING expires_at`, [digest(token), user.id, device(req)]);
    await client.query('COMMIT');
    write(reply, refresh, remember ? 30 * 86400 : 0);
    return { token, loginId, expires_at: result.rows[0].expires_at };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}

export function refreshRoute(app: FastifyInstance, pool: pg.Pool) {
  app.post('/auth/refresh', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    // Only same-origin clients can set this custom header. Never retry a tab's
    // pending request with a different account's cookie.
    const expected = req.headers['x-meetly-refresh'];
    const hash = read(req);
    if (!hash || typeof expected !== 'string' || !expected) return reply.code(401).send({});
    const token = secret(), refresh = secret();
    const result = await pool.query(`WITH rotated AS (
      UPDATE remembered_logins SET secret_hash=$2
      WHERE secret_hash=$1 AND expires_at>now() AND id::text=$3
      RETURNING id,account_id,expires_at
    ), issued AS (
      INSERT INTO sessions(token_hash,account_id,login_id,expires_at)
      SELECT $4,account_id,id,least(expires_at,now()+interval '1 day') FROM rotated
      RETURNING login_id,expires_at
    )
    SELECT a.email,r.id,i.expires_at,floor(extract(epoch FROM r.expires_at-now()))::int AS remaining
    FROM rotated r JOIN issued i ON i.login_id=r.id JOIN accounts a ON a.id=r.account_id`,
    [hash, digest(refresh), expected, digest(token)]);
    if (!result.rowCount) return reply.code(401).send({});
    const row = result.rows[0];
    write(reply, refresh, row.remaining);
    return { token, email: row.email, loginId: row.id, expires_at: row.expires_at };
  });
}

export async function revoke(pool: pg.Pool, req: FastifyRequest, reply: FastifyReply) {
  const result = await pool.query(`WITH removed AS (
    DELETE FROM sessions WHERE token_hash=$1 RETURNING login_id
  ) DELETE FROM remembered_logins WHERE id IN (SELECT login_id FROM removed)
    RETURNING secret_hash=$2 AS matches`, [req.sessionHash, read(req)]);
  if (result.rows[0]?.matches) write(reply);
  return reply.code(204).send();
}
