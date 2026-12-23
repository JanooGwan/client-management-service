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
    return async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, status = 200) => {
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

test('다른 곳에서 먼저 고친 기록은 덮어쓰거나 지우지 않고, 같은 내용을 다시 보내면 성공한다', async t => {
  const { owner, other } = await setup(t);
  const { id: customer } = await owner('POST', 'customers', { name: '가상 고객' }, 201);
  for (const [kind, [first, second]] of Object.entries(records)) {
    const base = `customers/${customer}/${kind}`;
    const { id, version } = await owner('POST', base, first, 201);
    const item = base + '/' + id;
    const stale = item + '?version=' + version;
    const changed = await owner('PUT', stale, second);
    assert.notEqual(changed.version, version, kind);
    // The first response was lost, so the screen still holds the old version.
    assert.equal((await owner('PUT', stale, second)).version, changed.version, kind);

    assert.match((await owner('PUT', stale, first, 409)).error, /다른 곳에서/);
    assert.match((await owner('PUT', item, first, 409)).error, /새로고침/);
    assert.match((await owner('DELETE', stale, undefined, 409)).error, /다른 곳에서/);
    await owner('DELETE', item, undefined, 409);
    await other('PUT', item + '?version=' + changed.version, first, 404);
    await other('DELETE', item + '?version=' + changed.version, undefined, 404);

    const latest = await owner('GET', item);
    assert.deepEqual(latest, changed);
    for (const list of [base, `customers/${customer}/timeline`, ...(kind === 'events' ? ['events'] : [])]) {
      const rows = await owner('GET', list);
      assert.equal(rows.find((row: { id: string }) => row.id === id).version, changed.version, list);
    }
    await owner('DELETE', item + '?version=' + changed.version, undefined, 204);
    await owner('GET', item, undefined, 404);
  }
});

test('홈에서 할 일을 완료하면 그 전에 열어 둔 수정 화면은 완료를 되돌리지 못한다', async t => {
  const { owner } = await setup(t);
  const { id: customer } = await owner('POST', 'customers', { name: '가상 고객' }, 201);
  const base = `customers/${customer}/tasks`;
  const { id, version } = await owner('POST', base, { title: '가상 할 일' }, 201);
  await owner('POST', `open-tasks/${id}/complete`, undefined, 204);
  await owner('PUT', `${base}/${id}?version=${version}`, { title: '고친 할 일', completed: false }, 409);
  assert.equal((await owner('GET', `${base}/${id}`)).completed, true);
});

test('기간을 정하지 않은 일정은 다가올 일정부터 가까운 순서로, 지난 일정은 최근 순서로 나온다', async t => {
  const { owner } = await setup(t);
  const { id: customer } = await owner('POST', 'customers', { name: '가상 고객' }, 201);
  const hour = 3600000;
  for (const [title, from, to] of [
    ['오래전', -50, -49], ['방금 끝남', -2, -1], ['진행 중', -1, 1], ['곧 시작', 2, 3], ['다음 달', 700, 701]
  ] as const) {
    await owner('POST', `customers/${customer}/events`, {
      title, starts_at: new Date(Date.now() + from * hour).toISOString(), ends_at: new Date(Date.now() + to * hour).toISOString()
    }, 201);
  }
  const expected = ['진행 중', '곧 시작', '다음 달', '방금 끝남', '오래전'];
  for (const path of ['events', `customers/${customer}/events`]) {
    const titles = async (query: string) => (await owner('GET', path + query)).map((e: { title: string }) => e.title);
    assert.deepEqual(await titles(''), expected);
    assert.deepEqual([...await titles('?limit=2'), ...await titles('?limit=3&offset=2')], expected);
    const from = encodeURIComponent(new Date(Date.now() - 60 * hour).toISOString());
    assert.deepEqual(await titles('?from=' + from), ['오래전', '방금 끝남', '진행 중', '곧 시작', '다음 달']);
  }
});

test('첫 저장의 응답이 끊긴 사이 다른 곳에서 고친 내용은 다시 저장해도 덮어쓰지 않는다', async t => {
  const { owner } = await setup(t);
  const customer = randomUUID();
  const form = { name: '가상 고객', phone: '01000000001' };
  await owner('POST', 'customers?id=' + customer, form, 201);
  await owner('POST', 'customers?id=' + customer, form, 201);
  const mine = 'customers/' + customer;
  const { version } = await owner('GET', mine);
  await owner('PUT', mine + '?version=' + version, { name: '가상 고객', phone: '01000000002' });
  await owner('POST', 'customers?id=' + customer, form, 409);
  assert.equal((await owner('GET', mine)).phone, '01000000002');

  for (const [kind, [first, second]] of Object.entries(records)) {
    const id = randomUUID(), item = `${mine}/${kind}/${id}`;
    const created = await owner('POST', `${mine}/${kind}?id=${id}`, first, 201);
    const changed = await owner('PUT', item + '?version=' + created.version, second);
    assert.match((await owner('POST', `${mine}/${kind}?id=${id}`, first, 409)).error, /다른 곳에서/);
    assert.deepEqual(await owner('GET', item), changed);
    // The same content is already saved, so this repeat is not a conflict.
    await owner('POST', `${mine}/${kind}?id=${id}`, second, 201);
  }

  const contract = randomUUID();
  await owner('POST', `${mine}/contracts?id=${contract}`, { product: '가상 상품' }, 201);
  await owner('PATCH', `${mine}/contracts/${contract}`, { expiresOn: '2027-01-01' });
  await owner('POST', `${mine}/contracts?id=${contract}`, { product: '가상 상품' }, 409);
  assert.equal((await owner('GET', mine + '/messaging')).contracts[0].expiresOn, '2027-01-01');
});

test('저장할 수 없는 연도의 시각은 입력 오류로 거부한다', async t => {
  const { owner } = await setup(t);
  const { id } = await owner('POST', 'customers', { name: '가상 고객' }, 201);
  // The second one falls in year 0 and the third in year 10000 once converted to UTC.
  for (const time of ['0000-12-31T00:00:00Z', '0001-01-01T00:00:00+09:00', '9999-12-31T23:00:00-09:00']) {
    await owner('POST', `customers/${id}/notes`, { body: '가상 메모', consulted_at: time }, 400);
    await owner('GET', 'events?from=' + encodeURIComponent(time), undefined, 400);
  }
  await owner('POST', `customers/${id}/notes`, { body: '가상 메모', consulted_at: '0001-01-01T00:00:00Z' }, 201);
});
