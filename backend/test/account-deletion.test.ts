import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import { runMonthlyWorker } from '../src/monthly.ts';
import { existingAccount } from './account.ts';

test('탈퇴 기한이 지나면 계정에 연결된 모든 테이블의 기록을 지우고 다른 계정은 유지한다', async t => {
  assert.ok(process.env.TEST_DATABASE_URL);
  const schema = 'deletion_' + randomUUID().replaceAll('-', '');
  const admin = connect(process.env.TEST_DATABASE_URL);
  await admin.query('CREATE SCHEMA ' + schema);
  const db = connect(process.env.TEST_DATABASE_URL, '-c search_path=' + schema);
  const app = await buildApp(db, { async send() { return 'accepted'; } }, () => new Date('2026-12-10T03:00:00Z'), undefined, null);
  t.after(async () => {
    await app.close();
    await db.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  await migrate(db);

  async function fill(email: string, sender: string) {
    const credentials = { email, password: 'synthetic-test-password' };
    const { id } = await existingAccount(db, credentials);
    const { token } = (await app.inject({ method: 'POST', url: '/auth/login', payload: { ...credentials, remember: true } })).json();
    async function call(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) {
      const response = await app.inject({ method, url: '/api/' + path, payload, headers: { authorization: 'Bearer ' + token } });
      assert.ok(response.statusCode < 300, method + ' ' + path + ' ' + response.body);
      return response.body ? response.json() : undefined;
    }
    await db.query("INSERT INTO messaging_senders VALUES ($1,$2,'가상','0805004233')", [id, sender]);
    for (const [index, status] of ['consented', 'opted_out'].entries()) {
      const path = 'customers/' + (await call('POST', 'customers', { name: '가상 ' + index, phone: '0100000000' + index })).id;
      await call('POST', path + '/notes', { body: '가상', consulted_at: '2026-12-01T00:00:00Z' });
      await call('POST', path + '/tasks', { title: '가상' });
      await call('POST', path + '/events', { title: '가상', starts_at: '2026-12-10T04:00:00Z', ends_at: '2026-12-10T05:00:00Z' });
      await call('POST', path + '/contracts', { product: '가상' });
      const { version } = await call('GET', path + '/messaging');
      await call('PUT', path + '/consent?version=' + version, { status, method: '가상 확인' });
      const label = await call('POST', 'labels', { kind: 'group', name: '가상 ' + index });
      await call('PUT', 'labels/' + label.id + '/members', { ids: [path.split('/')[1]], add: true });
    }
    await call('POST', 'messaging/templates', { purpose: 'notice', name: '가상', body: '가상' });
    const schedule = await call('POST', 'monthly-schedules', { name: '가상', day: 10, time: '23:00', mode: 'automatic', purpose: 'notice' });
    await call('PUT', `monthly-schedules/${schedule.id}/${schedule.month}/approval`, { body: '가상' });
    await call('POST', 'messaging/send', { requestId: randomUUID(), purpose: 'notice', body: '가상' });
    const { items } = await call('GET', 'notifications');
    await call('PUT', 'notifications/read', { keys: [items[0].key], read: true });
    await call('POST', 'demo');
    return id;
  }
  const leaving = await fill('leaving@example.invalid', '01000009001');
  await fill('staying@example.invalid', '01000009002');

  const tables = (await db.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables
    WHERE table_schema=$1 AND table_name<>'schema_migrations' ORDER BY 1`, [schema])).rows.map(row => row.table_name);
  const count = async () => Object.fromEntries(await Promise.all(tables.map(async table =>
    [table, (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n] as const)));
  const before = await count();
  // Push devices need a registered phone, and codes expire on their own.
  const untouched = ['email_codes', 'push_deliveries', 'push_devices'];
  for (const table of tables.filter(name => !untouched.includes(name))) assert.ok(before[table] > 0, table + ' 기록 없음');

  await db.query("UPDATE accounts SET withdrawal_until=now()-interval '1 second' WHERE id=$1", [leaving]);
  await runMonthlyWorker(db, null);
  const after = await count();
  for (const table of tables) assert.equal(after[table], before[table] / 2, table);
});
