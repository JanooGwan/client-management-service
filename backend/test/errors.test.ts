import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import { solapiTransport } from '../src/dispatch.ts';
import { existingAccount } from './account.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('테스트용 PostgreSQL의 TEST_DATABASE_URL이 필요합니다.');

test('사용 중인 DB 연결이 끊겨도 서버는 종료되지 않고 다음 요청을 처리한다', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const pool = connect(url);
  const admin = connect(url);
  const client = await pool.connect();
  let released = false;
  const release = () => { if (!released) client.release(); released = true; };
  t.after(async () => { release(); await pool.end(); await admin.end(); });
  const { pid } = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0];
  const closed = new Promise(resolve => { client.once('end', resolve); setTimeout(resolve, 3000); });
  await admin.query('SELECT pg_terminate_backend($1)', [pid]);
  await closed;
  await assert.rejects(client.query('SELECT 1'));
  release();
  assert.equal((await pool.query('SELECT 1 AS ok')).rows[0].ok, 1);
  assert.ok(log.mock.calls.some(call => String(call.arguments[0]).includes('57P01')));
});

test('서버 오류는 원인을 찾을 정보만 기록하고 고객 정보와 본문은 남기지 않는다', async t => {
  const schema = 'errors_' + randomUUID().replaceAll('-', '');
  const admin = connect(url);
  await admin.query('CREATE SCHEMA ' + schema);
  const db = connect(url, '-c search_path=' + schema);
  const app = await buildApp(db, null, undefined, undefined, null);
  t.after(async () => {
    await app.close();
    await db.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  await migrate(db);
  const credentials = { email: 'errors@example.invalid', password: 'synthetic-test-password' };
  await existingAccount(db, credentials);
  const { token } = (await app.inject({ method: 'POST', url: '/auth/login', payload: credentials })).json();
  const headers = { authorization: 'Bearer ' + token };
  const { id } = (await app.inject({ method: 'POST', url: '/api/customers', headers, payload: { name: '가상 고객' } })).json();
  // PostgreSQL repeats the whole failing row in this error's detail.
  await db.query("ALTER TABLE notes ADD CONSTRAINT synthetic_failure CHECK (body NOT LIKE '가상 비밀%')");

  const log = t.mock.method(console, 'error', () => {});
  const ids = new Set<string>();
  for (let i = 0; i < 2; i++) {
    const response = await app.inject({ method: 'POST', url: `/api/customers/${id}/notes?secret=query`, headers,
      payload: { body: '가상 비밀 상담', consulted_at: '2026-12-10T04:00:00Z' } });
    assert.equal(response.statusCode, 500);
    const number = /오류 번호 ([0-9a-f]{8})/.exec(response.json().error)?.[1];
    assert.ok(number, response.body);
    ids.add(number);
    const line = String(log.mock.calls[i].arguments.join(' '));
    for (const part of [number, 'POST', '/api/customers/:customerId/notes', '23514', 'synthetic_failure', 'records.ts'])
      assert.ok(line.includes(part), part + ' / ' + line);
    for (const secret of ['비밀', id, token, 'query', credentials.email]) assert.equal(line.includes(secret), false, line);
  }
  assert.equal(ids.size, 2);
  assert.equal(log.mock.callCount(), 2);
});

test('문자 발송 업체 오류는 상태와 오류 종류만 기록한다', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const message = { from: '0200000000', to: '01000000001', body: '가상 본문' };
  const reply = (status: number, body: string) => solapiTransport('key', 'secret', async () => new Response(body, { status }));
  assert.equal(await reply(402, '{"errorCode":"NotEnoughBalance","errorMessage":"01000000001 잔액 부족"}').send(message), 'uncertain');
  assert.equal(await reply(400, '<html>01000000001</html>').send(message), 'failed');
  const lines = log.mock.calls.map(call => call.arguments.join(' '));
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes('402') && lines[0].includes('NotEnoughBalance'), lines[0]);
  assert.ok(lines[1].includes('400'), lines[1]);
  for (const line of lines) assert.doesNotMatch(line, /01000000001|가상 본문|secret/);
});
