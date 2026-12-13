import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';

test('체험 수첩의 데이터와 발송 권한 분리', async t => {
  const dbUrl = process.env.TEST_DATABASE_URL;
  assert.ok(dbUrl, '테스트용 PostgreSQL의 TEST_DATABASE_URL이 필요합니다.');
  const schema = 'crm_test_' + randomUUID().replaceAll('-', '');
  const admin = connect(dbUrl);
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = connect(dbUrl, '-c search_path=' + schema);
  let calls = 0;
  const app = await buildApp(pool, { async send() { calls++; return 'accepted'; } });
  t.after(async () => {
    await app.close();
    await pool.end();
    try {
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    } finally {
      await admin.end();
    }
  });
  await migrate(pool);
  await migrate(pool);
  const base = await app.listen({ port: 0, host: '127.0.0.1' });

  async function request(method: string, path: string, status: number, token?: string, body?: object) {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = 'Bearer ' + token;
    if (body) headers['content-type'] = 'application/json';
    const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) });
    const raw = await response.text();
    assert.equal(response.status, status, method + ' ' + path + ' ' + raw);
    return raw ? JSON.parse(raw) : undefined;
  }

  const accounts = ['owner@example.invalid', 'other@example.invalid'];
  const password = 'synthetic-test-password';
  const tokens: string[] = [];
  for (const email of accounts) {
    await request('POST', '/auth/register', 201, undefined, { email, password });
    tokens.push((await request('POST', '/auth/login', 200, undefined, { email, password })).token);
  }
  const [owner, other] = tokens;
  const real = await request('POST', '/api/customers', 201, owner, { name: '가상 원본' });
  const enter = () => request('POST', '/api/demo', 200, owner);
  const [{ id }, again] = await Promise.all([enter(), enter()]);
  assert.equal(again.id, id);
  const demo = owner + '.' + id;
  const list = (token: string) => request('GET', '/api/customers', 200, token);
  assert.equal((await list(demo)).length, 30);
  assert.equal((await list(owner)).length, 1);
  assert.equal((await list(other)).length, 0);
  await request('GET', '/api/customers', 403, other + '.' + id);
  await request('DELETE', '/api/customers/' + real.id, 404, demo);
  await request('DELETE', '/api/demo', 403, owner);
  await request('POST', '/api/demo', 403, demo);
  const practice = await request('POST', '/api/messaging/practice', 200, demo, { purpose: 'promotion', source: 'book' });
  assert.equal(practice.count, 20);
  assert.equal(practice.customers.filter((c: {reason: string | null}) => c.reason).length, 10);
  await pool.query("INSERT INTO messaging_senders(account_id,number) VALUES ($1,'01000009999')", [id]);
  assert.equal((await request('GET', '/api/messaging/sender', 200, demo)).ready, false);
  await request('POST', '/api/messaging/send', 409, demo, { purpose: 'notice', body: '연습', requestId: randomUUID() });
  assert.equal(calls, 0);

  await t.test('홈에서 자신의 미완료 할 일만 조회하고 완료한다', async () => {
    const open = '/api/open-tasks';
    const tasks = await request('GET', open, 200, demo);
    assert.equal(tasks.length, 3);
    assert.ok(tasks[0].customer_name);
    assert.equal((await request('GET', open + '?limit=1&offset=1', 200, demo))[0].id, tasks[1].id);
    assert.deepEqual(await request('GET', open, 200, owner), []);
    const finish = open + '/' + tasks[0].id + '/complete';
    await request('POST', finish, 404, other);
    await request('POST', finish, 204, demo);
    assert.equal((await request('GET', open, 200, demo)).length, 2);
    const [monthly] = await request('GET', '/api/monthly-schedules', 200, demo);
    const preview = '/api/monthly-schedules/' + monthly.id + '/' + monthly.month + '/preview';
    assert.equal((await request('GET', preview, 200, demo)).count, 20);
  });

  await request('DELETE', '/api/demo', 204, demo);
  await request('GET', '/api/customers', 403, demo);
  assert.equal((await list(owner))[0].id, real.id);
  const fresh = await enter();
  assert.notEqual(fresh.id, id);
  assert.equal((await list(owner + '.' + fresh.id)).length, 30);
  await request('POST', '/auth/logout', 204, owner + '.' + fresh.id);
  await request('GET', '/api/customers', 401, owner);
});
