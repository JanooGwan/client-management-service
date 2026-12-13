import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { buildApp } from '../src/app.ts';
import { connect } from '../src/db.ts';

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
  const publicRoutes = new Set(['GET /health', 'HEAD /health', 'POST /auth/register', 'POST /auth/login']);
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
