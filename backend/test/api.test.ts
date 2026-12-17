import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';

test('PostgreSQL API 통합 검증', async t => {
  const dbUrl = process.env.TEST_DATABASE_URL;
  assert.ok(dbUrl, '테스트용 PostgreSQL의 TEST_DATABASE_URL이 필요합니다.');
  const schema = 'crm_test_' + randomUUID().replaceAll('-', '');
  const admin = connect(dbUrl);
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = connect(dbUrl, '-c search_path=' + schema);
  let code = '';
  const app = await buildApp(pool, null, undefined, undefined, {
    key: randomBytes(32), async send(_email, _purpose, value) { code = value; }
  });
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

  await t.test('회원가입은 7자와 129자를 거부하고 8자 비밀번호로 가입과 로그인을 허용한다', async () => {
    const email = 'length@example.invalid';
    await request('POST', '/auth/register/request', 202, undefined, {email});
    for (const length of [7, 129]) {
      await request('POST', '/auth/register', 400, undefined, { email, password: 'a'.repeat(length), passwordConfirm: 'a'.repeat(length), code });
    }
    const credentials = { email, password: 'a'.repeat(8) };
    await request('POST', '/auth/register', 201, undefined, { ...credentials, passwordConfirm: credentials.password, code });
    await request('POST', '/auth/login', 200, undefined, credentials);
  });

  const accounts = ['owner@example.invalid', 'other@example.invalid'];
  const password = 'synthetic-test-password';
  const tokens: string[] = [];
  for (const email of accounts) {
    await request('POST', '/auth/register/request', 202, undefined, {email});
    await request('POST', '/auth/register', 201, undefined, { email, password, passwordConfirm: password, code });
    tokens.push((await request('POST', '/auth/login', 200, undefined, { email, password })).token);
  }
  const [owner, other] = tokens;
  const customers = '/api/customers';
  const customer = { name: '가상 고객', phone: '010-0000-0000' };
  const saved = await request('POST', customers, 201, owner, customer);
  const path = customers + '/' + saved.id;

  await t.test('인증, 고객 검색 및 계정 경계', async () => {
    await request('POST', '/auth/register', 400, undefined, { email: accounts[0], password, passwordConfirm: password, code });
    await request('POST', '/auth/login', 401, undefined, { email: accounts[0], password: password + 'x' });
    await request('GET', customers, 401);
    await request('POST', customers, 400, owner, { ...customer, account_id: saved.id });
    assert.equal((await request('GET', customers + '?q=010%200000', 200, owner))[0].id, saved.id);
    assert.equal((await request('GET', customers + '?q=' + encodeURIComponent('가상'), 200, owner)).length, 1);
    assert.deepEqual(await request('GET', customers + '?q=010', 200, other), []);
    assert.deepEqual(await request('GET', customers + '?offset=1', 200, owner), []);
    const detail = await request('GET', path, 200, owner);
    await request('PUT', path + '?version=' + detail.version, 200, owner, { ...customer, email: 'fake@example.invalid' });
    assert.equal((await request('GET', path, 200, owner)).email, 'fake@example.invalid');
    await request('GET', path, 404, other);
    await request('PUT', path, 404, other, customer);
    await request('DELETE', path, 404, other);
    await request('GET', path + '/deletion-preview', 404, other);
  });

  const note = { body: '가상 상담', consulted_at: '2026-11-23T09:00:00+09:00' };
  const task = { title: '가상 할 일', completed: false };
  const event = { title: '가상 일정', starts_at: note.consulted_at, ends_at: '2026-11-23T10:00:00+09:00' };
  await t.test('고객 타임라인은 계정과 고객을 구분하고 통합 정렬 후 페이지를 나눈다', async () => {
    const person = await request('POST', customers, 201, owner, { name: '가상 타임라인' });
    const base = customers + '/' + person.id;
    const timeline = base + '/timeline';
    await request('GET', timeline, 401);
    await request('GET', timeline, 404, other);
    await request('POST', base + '/notes', 201, owner, note);
    await request('POST', base + '/events', 201, owner, { ...event, starts_at: '2090-11-23T09:00:00Z', ends_at: '2090-11-23T10:00:00Z' });
    const upcoming = base + '/events?from=2090-11-23T09:00:00Z';
    assert.equal((await request('GET', upcoming, 200, owner)).length, 1);
    await request('GET', upcoming, 404, other);
    assert.deepEqual(await request('GET', base + '/events?from=2091-01-01T00:00:00Z', 200, owner), []);
    await request('POST', base + '/tasks', 201, owner, task);
    assert.deepEqual(await request('GET', path + '/timeline', 200, owner), []);
    const items = await request('GET', timeline + '?limit=2', 200, owner);
    assert.deepEqual(items.map((r: {kind:string}) => r.kind), ['events','tasks']);
    assert.equal(items[1].completed, false);
    assert.equal((await request('GET', timeline + '?offset=2', 200, owner))[0].body, note.body);
    const preview = await request('GET', base + '/deletion-preview', 200, owner);
    await request('DELETE', base + '?version=' + preview.version, 204, owner);
    await request('GET', timeline, 404, owner);
  });

  for (const [resource, body] of Object.entries({ notes: note, tasks: task, events: event })) {
    await t.test(resource + ' 생성·수정·삭제 및 계정 경계', async () => {
      const collection = path + '/' + resource;
      const record = await request('POST', collection, 201, owner, body);
      const item = collection + '/' + record.id;
      assert.equal((await request('GET', item, 200, owner)).customer_id, saved.id);
      await request('GET', item, 404, other);
      await request('GET', collection, 404, other);
      await request('POST', collection, 404, other, body);
      await request('PUT', item, 404, other, body);
      await request('DELETE', item, 404, other);
      const update = resource === 'tasks' ? { ...body, completed: true } : body;
      let { version } = await request('PUT', item + '?version=' + record.version, 200, owner, update);
      if (resource === 'tasks') {
        assert.equal((await request('GET', item, 200, owner)).completed, true);
        const reopened = await request('PUT', item + '?version=' + version, 200, owner, task);
        assert.equal(reopened.completed, false);
        version = reopened.version;
      }
      await request('DELETE', item + '?version=' + version, 204, owner);
      await request('GET', item, 404, owner);
      await request('POST', collection, 201, owner, body);
    });
  }

  await t.test('시간순 조회, 일정 검증, 연관 삭제, 세션 폐기', async () => {
    await request('POST', path + '/notes', 201, owner, { ...note, consulted_at: '2026-11-22T00:00:00Z' });
    const notes = await request('GET', path + '/notes', 200, owner);
    assert.equal(notes.length, 2);
    assert.ok(notes[0].consulted_at > notes[1].consulted_at);
    await request('POST', path + '/events', 400, owner, { ...event, ends_at: '2026-11-22T00:00:00Z' });
    assert.deepEqual(await request('GET', '/api/events', 200, other), []);
    assert.equal((await request('GET', '/api/events?from=2026-11-23T00:30:00Z', 200, owner))[0].customer_id, saved.id);
    assert.deepEqual(await request('GET', '/api/events?from=2026-11-24T00:00:00Z', 200, owner), []);
    const { version, name, ...counts } = await request('GET', path + '/deletion-preview', 200, owner);
    assert.equal(name, customer.name);
    assert.deepEqual(counts, { notes: 2, tasks: 1, events: 1 });
    await request('DELETE', path + '?version=' + version, 204, owner);
    for (const table of ['notes', 'tasks', 'events']) {
      assert.equal((await pool.query('SELECT id FROM ' + table)).rowCount, 0);
    }
    await request('POST', '/auth/logout', 204, owner);
    await request('GET', customers, 401, owner);
    await pool.query("UPDATE sessions SET expires_at = now() - interval '1 minute'");
    await request('GET', customers, 401, other);
  });
});
