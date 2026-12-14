import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { buildApp } from '../src/app.ts';
import { randomUUID } from 'node:crypto';
import { connect, migrate } from '../src/db.ts';

test('등록된 모든 API에서 공개 경로를 제외하고 세션을 요구한다', async t => {
  const pool = connect(process.env.TEST_DATABASE_URL);
  t.after(() => pool.end());
  const routes: { method: HTTPMethods; path: string }[] = [];
  const init = channel('fastify.initialization');
  const observe = (event: unknown) => {
    const { fastify } = event as { fastify: FastifyInstance };
    fastify.addHook('onRoute', route => {
      for (const method of [route.method].flat()) routes.push({ method, path: route.url });
    });
  };
  init.subscribe(observe);
  const app = await buildApp(pool, null).finally(() => init.unsubscribe(observe));
  t.after(() => app.close());
  await app.ready();
  const publicRoutes = new Set(['GET /health', 'HEAD /health', 'POST /auth/register/request', 'POST /auth/register', 'POST /auth/login',
    'POST /auth/reset/request', 'POST /auth/reset/confirm']);
  const protectedRoutes = routes.filter(r => !publicRoutes.has(r.method + ' ' + r.path));
  assert.ok(protectedRoutes.length >= 40);
  t.diagnostic('보호 경로 ' + protectedRoutes.length + '개 (HEAD 포함), HEAD 제외 ' +
    protectedRoutes.filter(r => r.method !== 'HEAD').length + '개');
  for (const { method, path } of protectedRoutes) {
    const url = path.replace(/:month/g, '2026-12').replace(/:[^/]+/g, '00000000-0000-4000-8000-000000000000');
    for (const authorization of [undefined, 'Bearer invalid']) {
      const result = await app.inject({ method,
        url, headers: authorization ? { authorization } : {} });
      assert.equal(result.statusCode, 401, method + ' ' + path);
      assert.equal(result.headers['cache-control'], 'no-store');
    }
  }
});

test('로컬 정책 검증용 요청에 계정별 제한과 IP별 제한이 각각 적용된다', async t => {
  const pool = connect(process.env.TEST_DATABASE_URL);
  const schema = 'crm_test_' + randomUUID().replaceAll('-', '');
  await pool.query('CREATE SCHEMA ' + schema);
  const db = connect(process.env.TEST_DATABASE_URL, '-c search_path=' + schema);
  const app = await buildApp(db, null);
  t.after(async () => {
    await app.close();
    await db.end();
    try { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); }
    finally { await pool.end(); }
  });
  await migrate(db);
  const invalid = (i: number) => app.inject({
    method: 'POST', url: '/auth/register', payload: {},
    headers: { 'x-forwarded-for': '192.0.2.' + i }
  });
  for (let i = 1; i <= 15; i++) assert.equal((await invalid(i)).statusCode, 400);
  assert.equal((await invalid(16)).statusCode, 429);

  const body = { email: 'synthetic@example.invalid', password: 'synthetic-test-password' };
  const login = (email: string, i: number) => app.inject({
    method: 'POST', url: '/auth/login', payload: { ...body, email }, remoteAddress: '192.0.2.' + i
  });
  for (let i = 1; i <= 5; i++) assert.equal((await login(body.email, i)).statusCode, 401);
  const limited = await login(body.email.toUpperCase(), 6);
  assert.equal(limited.statusCode, 429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
  assert.equal((await login('other@example.invalid', 6)).statusCode, 401);
});

test('지정된 프록시 주소만 신뢰하며 전체 신뢰 설정은 거부한다', async t => {
  const previous = process.env.MEETLY_PROXY_IP;
  const pool = connect(process.env.TEST_DATABASE_URL);
  t.after(async () => {
    if (previous === undefined) delete process.env.MEETLY_PROXY_IP;
    else process.env.MEETLY_PROXY_IP = previous;
    await pool.end();
  });
  process.env.MEETLY_PROXY_IP = '0.0.0.0/0';
  await assert.rejects(buildApp(pool, null), /MEETLY_PROXY_IP/);
  process.env.MEETLY_PROXY_IP = '192.0.2.10';
  const app = await buildApp(pool, null);
  t.after(() => app.close());
  const request = (remoteAddress: string, client: string) => app.inject({
    method: 'POST', url: '/auth/login', payload: {}, remoteAddress,
    headers: { 'x-forwarded-for': client }
  });
  for (let i = 0; i < 15; i++) {
    assert.equal((await request('192.0.2.10', '192.0.2.20')).statusCode, 400);
  }
  assert.equal((await request('192.0.2.10', '192.0.2.20')).statusCode, 429);
  assert.equal((await request('192.0.2.10', '192.0.2.21')).statusCode, 400);
  assert.equal((await request('192.0.2.20', '192.0.2.21')).statusCode, 429);
});
