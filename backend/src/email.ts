import { createHmac, randomInt } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import nodemailer from 'nodemailer';
import type pg from 'pg';
import { z } from 'zod';
import { digest } from './remember.ts';
import { credentials, passwordHash } from './auth.ts';
import { logError } from './log.ts';

type Purpose = 'verify' | 'reset' | 'signup';
export type Mailer = {
  key: Buffer;
  send: (to: string, purpose: Purpose, code: string) => Promise<void>;
};

export function loadMailer(): Mailer | null {
  const { SMTP_HOST: host, SMTP_PORT: port = '587', SMTP_USER: user, SMTP_PASSWORD: pass,
    SMTP_FROM: from, MEETLY_MAIL_CODE_KEY: key } = process.env;
  if (!host) return null;
  if (!user || !pass || !from || !z.email().safeParse(from).success || !['465','587'].includes(port)
      || !key || !/^[a-f0-9]{64}$/i.test(key)) {
    console.error('인증 메일 설정이 불완전해 메일 발송을 중지합니다.');
    return null;
  }
  const smtp = nodemailer.createTransport({
    host, port: Number(port), secure: port === '465', requireTLS: true, auth: { user, pass },
    disableFileAccess: true, disableUrlAccess: true, connectionTimeout: 10000, socketTimeout: 15000
  });
  return {
    key: Buffer.from(key, 'hex'),
    async send(to, purpose, code) {
      const label = { signup: '회원가입 인증', verify: '이메일 인증', reset: '비밀번호 재설정' }[purpose];
      await smtp.sendMail({ from, to, subject: '[Meetly] ' + label + ' 안내',
        text: label + ' 번호는 ' + code + '입니다. 10분 이내에 Meetly에 입력하세요.\n다른 사람에게 알려 주지 마세요. 본인이 요청하지 않았다면 이 메일을 무시하세요.' });
    }
  };
}

const codeField = z.string().regex(/^\d{8}$/);
const limited = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
const unavailable = { error: '인증 메일 설정이 필요해요. 관리자에게 문의하세요.' };
const invalid = { error: '인증번호가 다르거나 만료됐어요. 5번 틀리면 새 번호가 필요해요.' };

function sign(mail: Mailer, email: string, purpose: Purpose, code: string) {
  return createHmac('sha256', mail.key).update(JSON.stringify([email, purpose, code])).digest('hex');
}

function signupHash(mail: Mailer, email: string) {
  return sign(mail, email, 'signup', '');
}

async function requestCode(pool: pg.Pool, mail: Mailer, purpose: Purpose, email: string) {
  const code = String(randomInt(100000000)).padStart(8, '0');
  const hash = sign(mail, email, purpose, code);
  await pool.query("DELETE FROM email_codes WHERE issued_at <= now()-interval '10 minutes'");
  const result = purpose === 'signup'
    ? await pool.query(`INSERT INTO email_codes(signup_hash,purpose,code_hash)
        SELECT $2,'signup',$3 WHERE NOT EXISTS (SELECT FROM accounts WHERE email=$1)
        ON CONFLICT (signup_hash) DO UPDATE SET code_hash=EXCLUDED.code_hash,attempts=0,issued_at=now()
          WHERE email_codes.issued_at <= now()-interval '1 minute'`, [email, signupHash(mail,email), hash])
    : await pool.query(`INSERT INTO email_codes(account_id,purpose,code_hash)
    SELECT id,$2,$3 FROM accounts WHERE email=$1 AND demo_owner IS NULL AND password_hash<>'disabled'
      AND (email_verified_at IS NOT NULL)=($2='reset')
    ON CONFLICT (account_id,purpose) DO UPDATE SET code_hash=EXCLUDED.code_hash,attempts=0,issued_at=now()
      WHERE email_codes.issued_at <= now()-interval '1 minute'
    RETURNING account_id`, [email, purpose, hash]);
  if (!result.rowCount) return;
  // Do not expose account existence or SMTP errors through response times.
  void mail.send(email, purpose, code).catch(error => logError('인증 메일을 전송할 수 없습니다.', error));
}

const address = credentials.pick({ email: true });
/** Limits codes per address to 5 an hour. Unknown addresses count too, so the answer reveals nothing. */
function addressLimit(app: FastifyInstance, purpose: Purpose) {
  const limiter = app.createRateLimit({
    max: 5, timeWindow: '1 hour',
    keyGenerator: req => purpose + ':' + digest(address.parse(req.body).email)
  });
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const limit = await limiter(req);
    if (limit.isAllowed || !limit.isExceeded) return false;
    reply.header('Retry-After', Math.max(1, limit.ttlInSeconds))
      .code(429).send({ error: '인증번호 요청이 많아요. 잠시 후 다시 시도해 주세요.' });
    return true;
  };
}

const signupInput = credentials.extend({
  code: codeField,
  passwordConfirm: credentials.shape.password
}).refine(data => data.password === data.passwordConfirm, { path: ['passwordConfirm'] });

async function register(pool: pg.Pool, mail: Mailer, data: z.infer<typeof signupInput>) {
  const { email, code, password } = data;
  const key = signupHash(mail,email);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize attempts on this address, including concurrent submits and resends.
    const attempt = await client.query(`UPDATE email_codes SET attempts=attempts+1
      WHERE signup_hash=$1 AND purpose='signup' AND attempts<5 AND issued_at>now()-interval '10 minutes'
      RETURNING code_hash=$2 AS valid`, [key, sign(mail,email,'signup',code)]);
    if (!attempt.rows[0]?.valid) {
      await client.query('COMMIT');
      return null;
    }
    const result = await client.query(`INSERT INTO accounts(email,password_hash,email_verified_at)
      VALUES ($1,$2,now()) ON CONFLICT (email) DO NOTHING RETURNING id,email`,
      [email, await passwordHash(password)]);
    await client.query('DELETE FROM email_codes WHERE signup_hash=$1', [key]);
    await client.query('COMMIT');
    return result.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export function registrationRoutes(app: FastifyInstance, pool: pg.Pool, mail: Mailer | null) {
  const tooMany = addressLimit(app, 'signup');
  app.post('/auth/register/request', limited, async (req, reply) => {
    const { email } = address.parse(req.body);
    if (!mail) return reply.code(503).send(unavailable);
    if (await tooMany(req, reply)) return reply;
    await requestCode(pool, mail, 'signup', email);
    return reply.code(202).send({});
  });
  app.post('/auth/register', { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } }, async (req, reply) => {
    const data = signupInput.parse(req.body);
    if (!mail) return reply.code(503).send(unavailable);
    const account = await register(pool, mail, data);
    if (!account) return reply.code(400).send(invalid);
    return reply.code(201).send(account);
  });
}

async function confirm(pool: pg.Pool, mail: Mailer, purpose: 'verify' | 'reset', email: string, code: string, password?: string) {
  const hash = sign(mail, email, purpose, code);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const account = await client.query('SELECT id FROM accounts WHERE email=$1 AND demo_owner IS NULL FOR NO KEY UPDATE', [email]);
    const id = account.rows[0]?.id;
    const attempt = await client.query(`UPDATE email_codes SET attempts=attempts+1
      WHERE account_id=$1 AND purpose=$2 AND attempts<5 AND issued_at>now()-interval '10 minutes'
      RETURNING code_hash=$3 AS valid`, [id, purpose, hash]);
    const valid = !!attempt.rows[0]?.valid;
    if (valid) {
      await client.query('DELETE FROM email_codes WHERE account_id=$1', [id]);
      if (purpose === 'verify') {
        await client.query('UPDATE accounts SET email_verified_at=now() WHERE id=$1', [id]);
      } else {
        await client.query('UPDATE accounts SET password_hash=$2 WHERE id=$1', [id, await passwordHash(password!)]);
        await client.query('DELETE FROM remembered_logins WHERE account_id=$1', [id]);
        await client.query('DELETE FROM sessions WHERE account_id=$1', [id]);
      }
    }
    await client.query('COMMIT');
    return valid;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export function recoveryRoutes(app: FastifyInstance, pool: pg.Pool, mail: Mailer | null) {
  const tooMany = addressLimit(app, 'reset');
  app.post('/auth/reset/request', limited, async (req, reply) => {
    const { email } = address.parse(req.body);
    if (!mail) return reply.code(503).send(unavailable);
    if (await tooMany(req, reply)) return reply;
    await requestCode(pool, mail, 'reset', email);
    return reply.code(202).send({});
  });
  app.post('/auth/reset/confirm', limited, async (req, reply) => {
    const { email, code, password } = credentials.extend({ code: codeField }).parse(req.body);
    if (!mail) return reply.code(503).send(unavailable);
    if (!await confirm(pool, mail, 'reset', email, code, password)) return reply.code(400).send(invalid);
    return reply.code(204).send();
  });
}

export function accountRoutes(api: FastifyInstance, pool: pg.Pool, mail: Mailer | null) {
  async function owner(id: string) {
    return (await pool.query('SELECT email,email_verified_at FROM accounts WHERE id=$1 AND demo_owner IS NULL', [id])).rows[0];
  }
  api.get('/email', async req => {
    const user = await owner(req.accountId);
    return { enabled: !!mail && !!user, verified: !!user?.email_verified_at };
  });
  api.post('/email/request', limited, async (req, reply) => {
    const user = await owner(req.accountId);
    if (!user) return reply.code(403).send({error:'내 수첩에서 확인하세요.'});
    if (!mail) return reply.code(503).send(unavailable);
    await requestCode(pool, mail, 'verify', user.email);
    return reply.code(202).send({});
  });
  api.post('/email/confirm', limited, async (req, reply) => {
    const { code } = z.strictObject({ code: codeField }).parse(req.body);
    const user = await owner(req.accountId);
    if (!user) return reply.code(403).send({error:'내 수첩에서 확인하세요.'});
    if (!mail) return reply.code(503).send(unavailable);
    if (!await confirm(pool, mail, 'verify', user.email, code)) return reply.code(400).send(invalid);
    return reply.code(204).send();
  });
}
