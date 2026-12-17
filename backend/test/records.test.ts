import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import { existingAccount } from './account.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('테스트용 PostgreSQL의 TEST_DATABASE_URL이 필요합니다.');

async function setup(t: TestContext) {
  const schema = 'records_' + randomUUID().replaceAll('-', '');
  const admin = connect(url);
  await admin.query('CREATE SCHEMA ' + schema);
  const db = connect(url, '-c search_path=' + schema);
  await migrate(db);
  const app = await buildApp(db, null, undefined, undefined, null);
  t.after(async () => {
    await app.close();
    await db.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  async function book(email: string) {
    const credentials = { email, password: 'synthetic-test-password' };
    await existingAccount(db, credentials);
    const { token } = (await app.inject({ method: 'POST', url: '/auth/login', payload: credentials })).json();
    return async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object, status = 200) => {
      const response = await app.inject({ method, url: '/api/' + path, payload, headers: { authorization: 'Bearer ' + token } });
      assert.equal(response.statusCode, status, method + ' ' + path + ' ' + response.body);
      return response.body ? response.json() : undefined;
    };
  }
  return { db, owner: await book('owner@example.invalid'), other: await book('other@example.invalid') };
}

const at = '2026-12-10T04:00:00.000Z';
const records = {
  notes: [{ body: '처음 내용', consulted_at: at }, { body: '고친 내용', consulted_at: at }],
  tasks: [{ title: '처음 할 일' }, { title: '고친 할 일' }],
  events: [{ title: '처음 일정', starts_at: at, ends_at: at }, { title: '고친 일정', starts_at: at, ends_at: at }]
};

test('응답을 받지 못해 같은 저장을 다시 보내도 기록은 하나만 남고 마지막 내용이 저장된다', async t => {
  const { owner, other } = await setup(t);
  const id = randomUUID();
  await owner('POST', 'customers?id=' + id, { name: '가상 고객', phone: '01000000001' }, 201);
  const again = await owner('POST', 'customers?id=' + id, { name: '가상 고객 수정', phone: '01000000002' }, 201);
  assert.equal(again.id, id);
  assert.deepEqual((await owner('GET', 'customers')).map((c: { name: string }) => c.name), ['가상 고객 수정']);
  const mine = 'customers/' + id;

  for (const [kind, [first, second]] of Object.entries(records)) {
    const record = randomUUID();
    await owner('POST', `${mine}/${kind}?id=${record}`, first, 201);
    await owner('POST', `${mine}/${kind}?id=${record}`, second, 201);
    const rows = await owner('GET', `${mine}/${kind}`);
    assert.equal(rows.length, 1, kind);
    assert.equal(rows[0].body ?? rows[0].title, (second as { body?: string }).body ?? (second as { title?: string }).title);
  }
  const contract = randomUUID();
  await owner('POST', `${mine}/contracts?id=${contract}`, { product: '가상 상품' }, 201);
  await owner('POST', `${mine}/contracts?id=${contract}`, { product: '가상 상품 B', expiresOn: '2027-01-01' }, 201);
  assert.deepEqual((await owner('GET', mine + '/messaging')).contracts,
    [{ id: contract, product: '가상 상품 B', status: 'active', expiresOn: '2027-01-01' }]);

  const schedule = { name: '월간 안내', mode: 'reminder', day: 14, time: '09:00', purpose: 'notice' };
  const monthly = randomUUID();
  await owner('POST', 'monthly-schedules?id=' + monthly, schedule, 201);
  await owner('POST', 'monthly-schedules?id=' + monthly, { ...schedule, day: 15 }, 201);
  const schedules = await owner('GET', 'monthly-schedules');
  assert.deepEqual(schedules.map((s: { id: string; day: number }) => [s.id, s.day]), [[monthly, 15]]);
  assert.deepEqual(await other('GET', 'monthly-schedules'), []);
});

test('다른 계정의 번호로 저장을 보내도 그 계정의 기록을 바꾸지 못한다', async t => {
  const { owner, other } = await setup(t);
  const customer = randomUUID();
  await owner('POST', 'customers?id=' + customer, { name: '가상 고객' }, 201);
  await other('POST', 'customers?id=' + customer, { name: '침입' }, 409);
  const { id: foreign } = await other('POST', 'customers', { name: '다른 고객' }, 201);
  const { id: sibling } = await owner('POST', 'customers', { name: '가상 고객 둘' }, 201);
  for (const [kind, [first, second]] of Object.entries(records)) {
    const { id } = await owner('POST', `customers/${customer}/${kind}`, first, 201);
    await other('POST', `customers/${foreign}/${kind}?id=${id}`, second, 404);
    await other('POST', `customers/${customer}/${kind}?id=${id}`, second, 404);
    await owner('POST', `customers/${sibling}/${kind}?id=${id}`, second, 404);
    const row = await owner('GET', `customers/${customer}/${kind}/${id}`);
    assert.equal(row.body ?? row.title, (first as { body?: string }).body ?? (first as { title?: string }).title);
  }
  const contract = await owner('POST', `customers/${customer}/contracts`, { product: '가상 상품' }, 201);
  await other('POST', `customers/${foreign}/contracts?id=${contract.id}`, { product: '침입' }, 404);
  const schedule = { name: '월간 안내', mode: 'reminder', day: 14, time: '09:00', purpose: 'notice' };
  const { id: monthly } = await owner('POST', 'monthly-schedules', schedule, 201);
  await other('POST', 'monthly-schedules?id=' + monthly, { ...schedule, name: '침입' }, 409);
  assert.equal((await owner('GET', 'monthly-schedules'))[0].name, '월간 안내');
  assert.equal((await owner('GET', `customers/${customer}/messaging`)).contracts[0].product, '가상 상품');
  assert.equal((await owner('GET', 'customers/' + customer)).name, '가상 고객');
});

test('수신 동의를 기록한 고객은 처음 저장을 다시 보내도 전화번호가 바뀌지 않는다', async t => {
  const { owner } = await setup(t);
  const id = randomUUID();
  await owner('POST', 'customers?id=' + id, { name: '가상 고객', phone: '01000000001' }, 201);
  const { version } = await owner('GET', `customers/${id}/messaging`);
  await owner('PUT', `customers/${id}/consent?version=${version}`, { status: 'consented', method: '가상 확인' });
  await owner('POST', 'customers?id=' + id, { name: '가상 고객', phone: '01000000002' }, 409);
  assert.equal((await owner('GET', 'customers/' + id)).phone, '01000000001');
});
