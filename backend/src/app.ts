import { profileRoutes } from './profile.ts';
import { templateRoutes } from './templates.ts';
import { accountRoutes, recoveryRoutes, registrationRoutes, loadMailer, type Mailer } from './email.ts';
import { pushRoutes, type PushConfig } from './push.ts';
import { demoRoutes } from './demo.ts';
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { reconcileRoutes } from './reconcile.ts';
import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import type pg from 'pg';
import { ZodError } from 'zod';
import { authenticate, authRoutes } from './auth.ts';
import { customerRoutes } from './customers.ts';
import { customerMessagingRoutes } from './customerMessaging.ts';
import { DispatchError, dispatchRoutes, type SmsTransport } from './dispatch.ts';
import { MonthlyError, monthlyRoutes } from './monthly.ts';
import { notificationRoutes } from './notifications.ts';
import { logError } from './log.ts';
import { recordRoutes } from './records.ts';

export async function buildApp(pool: pg.Pool, transport?: SmsTransport | null, monthlyClock?: () => Date, push?: PushConfig, mail: Mailer | null = loadMailer()) {
  const proxy = process.env.MEETLY_PROXY_IP;
  if (proxy && !isIP(proxy)) throw new Error('MEETLY_PROXY_IP에는 프록시 IP 하나만 지정하세요.');
  const app = Fastify({ logger: false, bodyLimit: 65536, trustProxy: proxy || false,
    genReqId: () => randomBytes(4).toString('hex') });
  // Runs before waiting for open requests, so a long send stops after its current recipient.
  let closing = false;
  const stopped = () => closing;
  app.addHook('preClose', async () => { closing = true; });
  await app.register(rateLimit, { global: false });
  app.decorateRequest('sessionHash', '');
  app.decorateRequest('ownerId', '');
  app.decorateRequest('accountId', '');
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
  });
  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, req, reply) => {
    if (error instanceof DispatchError || error instanceof MonthlyError) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: '입력값을 확인하세요.', fields: error.issues.map(i => i.path.join('.')) });
    }
    if (error.code === '23503') return reply.code(404).send({ error: '연결된 항목을 찾을 수 없습니다.' });
    if (error.code === '22021') return reply.code(400).send({ error: '저장할 수 없는 문자가 포함되어 있습니다.' });
    const status = error.statusCode ?? 500;
    if (status >= 500) {
      logError('API 요청 처리 오류', error, { request: req.id, method: req.method, route: req.routeOptions.url });
      return reply.code(status).send({ error: `서버 오류가 발생했습니다. 계속되면 오류 번호 ${req.id}를 알려 주세요.` });
    }
    return reply.code(status).send({ error:
      ({ 401: '로그인이 필요합니다.', 403: '체험 수첩을 열 수 없습니다. 내 수첩으로 돌아가세요.', 404: '항목을 찾을 수 없습니다.', 429: '잠시 후 다시 시도하세요.' } as Record<number,string>)[status] ?? '요청을 확인하세요.' });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: '경로를 찾을 수 없습니다.' }));
  app.get('/health', async () => {
    await pool.query('SELECT 1');
    return { status: 'ok' };
  });
  authRoutes(app, pool);
  registrationRoutes(app, pool, mail);
  recoveryRoutes(app, pool, mail);
  await app.register(async api => {
    api.addHook('preHandler', authenticate(pool));
    accountRoutes(api, pool, mail);
    await api.register(profileRoutes(pool), { prefix: '/profile' });
    pushRoutes(api, pool, push);
    demoRoutes(api, pool);
    customerRoutes(api, pool);
    recordRoutes(api, pool);
    notificationRoutes(api, pool, monthlyClock);
    customerMessagingRoutes(api, pool);
    reconcileRoutes(api, pool);
    templateRoutes(api, pool);
    dispatchRoutes(api, pool, transport, stopped);
    monthlyRoutes(api, pool, transport, monthlyClock, stopped);
  }, { prefix: '/api' });
  return app;
}
