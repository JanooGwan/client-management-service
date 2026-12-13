import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';

const deriveKey = promisify(scrypt);
const credentials = z.strictObject({
  email: z.email().max(254).transform(value => value.toLowerCase()),
  password: z.string().min(8).max(128)
});
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

declare module 'fastify' {
  interface FastifyRequest { accountId: string; ownerId: string; sessionHash: string }
}

export function authenticate(pool: pg.Pool) {
  return async (request: FastifyRequest) => {
    const match = /^Bearer ([a-f0-9]{64})(?:\.([a-f0-9-]{36}))?$/i.exec(request.headers.authorization ?? '');
    if (match) {
      const [, token, demoId] = match;
      const session = demoId ? await pool.query(`
        SELECT s.account_id, d.id AS demo_id FROM sessions s
        LEFT JOIN accounts d ON d.demo_owner=s.account_id AND d.id::text=$2
        WHERE s.token_hash=$1 AND s.expires_at>now()`, [digest(token), demoId]) : await pool.query(
        'SELECT account_id FROM sessions WHERE token_hash=$1 AND expires_at>now()', [digest(token)]
      );
      if (session.rowCount) {
        const { account_id, demo_id } = session.rows[0];
        // A stale demo tab must never fall back to the owner's live book.
        if (demoId && !demo_id) throw Object.assign(new Error(), { statusCode: 403 });
        request.sessionHash = digest(token);
        request.ownerId = account_id;
        request.accountId = demo_id ?? account_id;
        return;
      }
    }
    throw Object.assign(new Error('로그인이 필요합니다.'), { statusCode: 401 });
  };
}

export function authRoutes(app: FastifyInstance, pool: pg.Pool) {
  const limited = { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } };
  app.post('/auth/register', limited, async (req, reply) => {
    const { email, password } = credentials.parse(req.body);
    const salt = randomBytes(16).toString('hex');
    const key = await deriveKey(password, salt, 64) as Buffer;
    const result = await pool.query(
      'INSERT INTO accounts (email, password_hash) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id, email',
      [email, salt + ':' + key.toString('hex')]
    );
    if (!result.rowCount) return reply.code(409).send({ error: '이미 등록된 계정입니다.' });
    return reply.code(201).send(result.rows[0]);
  });
  // Keep a separate budget for each normalized account, including unknown addresses.
  const accountLimit = app.createRateLimit({
    max: 5, timeWindow: '1 minute',
    keyGenerator: req => digest(credentials.parse(req.body).email)
  });
  app.post('/auth/login', limited, async (req, reply) => {
    const limit = await accountLimit(req);
    if (!limit.isAllowed && limit.isExceeded) {
      return reply.header('Retry-After', Math.max(1, limit.ttlInSeconds))
        .code(429).send({ error: '잠시 후 다시 시도하세요.' });
    }
    const { email, password } = credentials.parse(req.body);
    const result = await pool.query("SELECT id, password_hash FROM accounts WHERE email = $1 AND password_hash <> 'disabled'", [email]);
    const user = result.rows[0];
    const [salt, stored] = (user?.password_hash ?? '0'.repeat(32) + ':' + '0'.repeat(128)).split(':');
    const key = await deriveKey(password, salt, 64) as Buffer;
    if (!timingSafeEqual(key, Buffer.from(stored, 'hex')) || !user) {
      return reply.code(401).send({ error: '이메일 또는 비밀번호를 확인하세요.' });
    }
    const token = randomBytes(32).toString('hex');
    await pool.query('DELETE FROM sessions WHERE expires_at <= now()');
    const session = await pool.query(
      "INSERT INTO sessions (token_hash, account_id, expires_at) VALUES ($1, $2, now() + interval '1 day') RETURNING expires_at",
      [digest(token), user.id]
    );
    return { token, expires_at: session.rows[0].expires_at };
  });
  app.post('/auth/logout', { preHandler: authenticate(pool) }, async (req, reply) => {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [digest(req.headers.authorization!.slice(7).split('.')[0])]);
    return reply.code(204).send();
  });
}
