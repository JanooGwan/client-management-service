import { existingAccount } from './account.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { HTTPMethods } from 'fastify';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import type { SmsTransport } from '../src/dispatch.ts';
import { monthlyDueAt, runMonthlyWorker } from '../src/monthly.ts';

test('서울 월말과 윤년 예약 시각', () => {
  assert.equal(monthlyDueAt('2027-02', 31, '00:10').toISOString(), '2027-02-27T15:10:00.000Z');
  assert.equal(monthlyDueAt('2028-02', 31, '09:30').toISOString(), '2028-02-29T00:30:00.000Z');
  assert.equal(monthlyDueAt('2028-01', 1, '00:00').toISOString(), '2027-12-31T15:00:00.000Z');
});

test('월간 문구 승인, 수동 발송과 자동 예약', async t => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, '테스트용 PostgreSQL의 TEST_DATABASE_URL이 필요합니다.');
  const schema = 'crm_test_' + randomUUID().replaceAll('-', '');
  const admin = connect(url);
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = connect(url, '-c search_path=' + schema);
  let time = '2028-02-01T09:00:00+09:00';
  const now = () => new Date(time);
  const sent: string[] = [];
  let outcome: 'accepted' | 'uncertain' = 'accepted';
  const transport: SmsTransport = { async send({ to }) { sent.push(to); return outcome; } };
  const app = await buildApp(pool, transport, now);
  t.after(async () => {
    await app.close();
    await pool.end();
    try { await admin.query('DROP SCHEMA ' + schema + ' CASCADE'); }
    finally { await admin.end(); }
  });
  await migrate(pool);

  async function request(method: HTTPMethods, path: string, status: number, token?: string, payload?: object) {
    const result = await app.inject({ method, url: path, headers: token ? { authorization: 'Bearer ' + token } : {}, payload });
    assert.equal(result.statusCode, status, method + ' ' + path + ' ' + result.body);
    return result.body ? result.json() : undefined;
  }
  async function account(email: string) {
    const credentials = { email, password: 'synthetic-test-password' };
    const { id } = await existingAccount(pool, credentials);
    const { token } = await request('POST', '/auth/login', 200, undefined, credentials);
    return { id, token };
  }
  const owner = await account('monthly@example.invalid');
  const other = await account('other-monthly@example.invalid');
  await pool.query('INSERT INTO messaging_senders(account_id,number) VALUES ($1,$2)', [owner.id, '01000009999']);
  const base = '/api/monthly-schedules';
  const inbox = '/api/monthly-attention';
  const draft = { name: '가상 계약 안내', day: 31, time: '09:30', mode: 'automatic', purpose: 'notice', product: '가상 상품' };
  const copy = { body: '가상 이번 달 안내' };
  const run = () => runMonthlyWorker(pool, transport, now);
  async function customer(token: string, suffix: string) {
    const saved = await request('POST', '/api/customers', 201, token, { name: '가상 고객', phone: '0100000' + suffix });
    const path = '/api/customers/' + saved.id + '/contracts';
    const contract = await request('POST', path, 201, token, { product: draft.product });
    return path + '/' + contract.id;
  }
  async function create(extra = {}) {
    const s = await request('POST', base, 201, owner.token, { ...draft, ...extra });
    const path = base + '/' + s.id;
    return { s, path, approval: path + '/' + s.month + '/approval', send: path + '/' + s.month + '/send' };
  }
  await t.test('계정 경계와 입력값, 문구 없는 회차의 보류', async () => {
    time = '2028-02-29T09:29:00+09:00';
    await request('GET', inbox, 401);
    await request('POST', base, 400, owner.token, { ...draft, day: 32 });
    await request('POST', base, 400, owner.token, { ...draft, time: '24:00' });
    await request('POST', base, 400, owner.token, { ...draft, account_id: other.id });
    await request('POST', base, 400, owner.token, { ...draft, purpose: 'promotion', time: '21:00' });
    const item = await create();
    assert.equal(item.s.state, 'awaiting_approval');
    time = '2028-02-29T09:31:00+09:00';
    await run();
    const [attention] = await request('GET', inbox, 200, owner.token);
    assert.equal(attention.id, item.s.id);
    assert.equal(attention.state, 'held');
    assert.equal(attention.body, null);
    assert.deepEqual(await request('GET', base, 200, other.token), []);
    assert.deepEqual(await request('GET', inbox, 200, other.token), []);
    await request('PUT', item.approval, 404, other.token, copy);
    await request('POST', item.send, 404, other.token);
    await request('DELETE', item.path, 404, other.token);
    await request('POST', item.send, 409, owner.token);
    await request('PUT', item.path + '/2028-03/approval', 409, owner.token, copy);
    const late = await request('PUT', item.approval, 200, owner.token, copy);
    assert.equal(late.state, 'held');
    await run();
    assert.deepEqual(sent, []);
    await request('DELETE', item.path, 204, owner.token);
    await request('POST', item.send, 404, owner.token);
    assert.deepEqual(await request('GET', inbox, 200, owner.token), []);
  });
  await t.test('이번 달 예약 시각이 지난 뒤 추가한 일정은 다음 달부터 알리고 이번 달에는 직접 보낼 수 있다', async () => {
    time = '2028-04-10T12:00:00+09:00';
    const items = [await create({ day: 10 }), await create({ day: 10, mode: 'reminder' })];
    assert.deepEqual(items.map(item => item.s.state), ['next_month', 'next_month']);
    assert.deepEqual(await request('GET', inbox, 200, owner.token), []);
    assert.equal((await request('GET', '/api/notifications', 200, owner.token)).items.length, 0);
    const approved = await request('PUT', items[1].approval, 200, owner.token, copy);
    assert.equal(approved.state, 'reminder');
    // Approving this month's text only allows sending by hand, even within the hour after the time.
    time = '2028-04-10T09:40:00+09:00';
    const fresh = await create({ day: 10 });
    assert.equal((await request('PUT', fresh.approval, 200, owner.token, copy)).state, 'next_month');
    await run();
    assert.equal((await request('GET', base, 200, owner.token)).find((s: { id: string }) => s.id === fresh.s.id).batch_id, null);
    assert.deepEqual((await request('GET', inbox, 200, owner.token)).map((s: { id: string }) => s.id), [items[1].s.id]);
    const recipient = await customer(owner.token, '0410');
    sent.length = 0;
    assert.equal((await request('POST', fresh.send, 200, owner.token, { expectedBody: copy.body })).state, 'dispatched');
    assert.deepEqual(sent, ['01000000410']);
    sent.length = 0;
    await request('PATCH', recipient, 200, owner.token, { status: 'cancelled' });
    await request('DELETE', fresh.path, 204, owner.token);
    time = '2028-05-10T12:00:00+09:00';
    const [late] = await request('GET', inbox, 200, owner.token);
    assert.equal(late.month, '2028-05');
    for (const item of items) await request('DELETE', item.path, 204, owner.token);
  });
  await t.test('발송 때 계약 상태 조회, 동시 수동·자동 발송과 재시작 중복 방지', async () => {
    time = '2028-02-01T09:00:00+09:00';
    const cancelled = await customer(owner.token, '0001');
    await customer(other.token, '0002');
    const item = await create();
    await request('PUT', item.approval, 200, owner.token, copy);
    await request('PATCH', cancelled, 200, owner.token, { status: 'cancelled' });
    await customer(owner.token, '0003');
    await run();
    assert.deepEqual(sent, []);
    time = '2028-02-29T09:31:00+09:00';
    await request('POST', item.send, 409, owner.token, { expectedBody: '이전 문구' });
    await Promise.all([run(), run(), request('POST', item.send, 200, owner.token, { expectedBody: copy.body })]);
    const [done] = await request('GET', base, 200, owner.token);
    assert.equal(done.state, 'dispatched');
    assert.ok(done.batch_id);
    const [history] = await request('GET', '/api/messaging/history', 200, owner.token);
    assert.equal(history.id, done.batch_id);
    assert.equal(history.source, 'monthly');
    // Crash after committing the provider attempt and before marking the occurrence complete.
    await pool.query(`UPDATE monthly_occurrences SET status='processing',batch_id=NULL,attempted_at=$1
      WHERE schedule_id=$2`, [new Date(now().getTime() - 10 * 60_000), item.s.id]);
    await run();
    assert.equal((await request('POST', item.send, 200, owner.token)).batch_id, done.batch_id);
    await request('PUT', item.approval, 409, owner.token, copy);
    assert.deepEqual(sent, ['01000000003']);
    time = '2028-02-29T15:00:00Z'; // Seoul is already in March.
    const [next] = await request('GET', base, 200, owner.token);
    assert.equal(next.month, '2028-03');
    assert.equal(next.body, null);
    assert.equal(next.batch_id, null);
    await request('POST', item.send, 409, owner.token);
    await request('DELETE', item.path, 204, owner.token);
  });
  await t.test('알림은 직접 발송하고 자동 예약은 유효 시간 내에만 복구', async () => {
    time = '2028-03-01T08:00:00+09:00';
    const manual = await create({ mode: 'reminder', day: 1 });
    const delayed = await create({ day: 1 });
    const recoverable = await create({ day: 1, time: '10:30' });
    const disabled = await create({ day: 1, time: '10:30' });
    for (const item of [manual, delayed, recoverable, disabled]) {
      await request('PUT', item.approval, 200, owner.token, copy);
    }
    await request('DELETE', disabled.path, 204, owner.token);
    time = '2028-03-01T10:40:00+09:00';
    const waiting = await request('GET', inbox, 200, owner.token);
    assert.deepEqual(waiting.map((s: {state: string}) => s.state).sort(), ['held', 'reminder']);
    // Crash after reserving but before creating a durable campaign.
    await pool.query(`UPDATE monthly_occurrences SET status='processing',attempted_at=$1
      WHERE schedule_id=$2`, [new Date(now().getTime() - 8 * 60_000), recoverable.s.id]);
    await run();
    assert.equal(sent.length, 2);
    assert.equal((await request('POST', manual.send, 200, owner.token)).state, 'dispatched');
    await run();
    assert.equal(sent.length, 3);
    const [stillDue] = await request('GET', inbox, 200, owner.token);
    assert.equal(stillDue.id, delayed.s.id);
    await request('DELETE', delayed.path, 204, owner.token);
    await request('DELETE', manual.path, 204, owner.token);
    await request('DELETE', recoverable.path, 204, owner.token);
  });
  await t.test('발송 대상이 없으면 보류하고 접수 미확인 건은 자동 재시도하지 않는다', async () => {
    time = '2028-03-02T10:00:00+09:00';
    const empty = await create({ product: '가상 미계약 상품' });
    const uncertain = await create();
    await request('PUT', empty.approval, 200, owner.token, copy);
    assert.equal((await request('POST', empty.send, 200, owner.token)).state, 'held');
    outcome = 'uncertain';
    await request('PUT', uncertain.approval, 200, owner.token, copy);
    const partial = await request('POST', uncertain.send, 200, owner.token);
    assert.equal(partial.state, 'review');
    assert.ok(partial.batch_id);
    await request('POST', uncertain.send, 200, owner.token);
    await request('PUT', uncertain.approval, 409, owner.token, copy);
    await run();
    assert.equal(sent.length, 4);
    const inboxRows = await request('GET', inbox, 200, owner.token);
    assert.equal(inboxRows.length, 2);
    await request('DELETE', empty.path, 204, owner.token);
    await request('DELETE', uncertain.path, 204, owner.token);
  });
  await t.test('연말 보류와 알림을 다음 달에 확인하고 닫을 수 있다', async () => {
    time = '2028-12-31T23:00:00+09:00';
    const missing = await create({ time: '23:59' });
    const preapproved = await create({ time: '23:59' });
    const reminder = await create({ time: '23:59', mode: 'reminder' });
    await request('PUT', preapproved.approval, 200, owner.token, copy);
    time = '2029-01-01T00:00:01+09:00';
    await create({ time: '23:59' });
    await run();
    const archived = await request('GET', inbox, 200, owner.token);
    assert.deepEqual(archived.map((item: { id: string }) => item.id).sort(),
      [missing.s.id, preapproved.s.id, reminder.s.id].sort());
    assert.ok(archived.every((item: { archived: boolean; month: string }) => item.archived && item.month === '2028-12'));
    await request('POST', preapproved.send, 409, owner.token);
    const dismiss = preapproved.path + '/2028-12/dismiss';
    await request('POST', dismiss, 404, other.token);
    await request('POST', dismiss, 204, owner.token);
    await request('POST', dismiss, 204, owner.token);
    await request('POST', preapproved.path + '/2029-01/dismiss', 409, owner.token);
    assert.equal((await request('GET', inbox, 200, owner.token)).length, 2);
    assert.equal((await request('GET', base, 200, owner.token)).length, 4);
    assert.equal(sent.length, 4);
  });
  await t.test('예약 전에 직접 보낸 회차는 예약 시각에도 다시 보내지 않는다', async () => {
    outcome = 'accepted';
    time = '2029-01-02T08:00:00+09:00';
    const early = await create({ day: 2 });
    await request('PUT', early.approval, 200, owner.token, copy);
    const sentEarly = await request('POST', early.send, 200, owner.token, { expectedBody: copy.body });
    time = '2029-01-02T09:30:00+09:00';
    await run();
    assert.equal((await request('POST', early.send, 200, owner.token)).batch_id, sentEarly.batch_id);
    assert.equal(sent.length, 5);
  });
  await t.test('사은품 문자 미리보기는 같은 일정의 지난달 접수 고객 중 이번 달 제외된 고객과 사유를 표시한다', async () => {
    time = '2029-12-01T10:00:00+09:00';
    sent.length = 0;
    await pool.query("UPDATE messaging_senders SET brand='가상', opt_out_number='0805004233' WHERE account_id=$1", [owner.id]);
    const numbers = ['01000000081', '01000000082'];
    const contacts = [];
    for (const [index, name] of ['가상 고객 A', '가상 고객 B'].entries()) {
      const person = await request('POST', '/api/customers', 201, owner.token, { name, phone: numbers[index] });
      const path = '/api/customers/' + person.id;
      const contract = await request('POST', path + '/contracts', 201, owner.token, { product: '가상 보험' });
      const settings = await request('GET', path + '/messaging', 200, owner.token);
      await request('PUT', path + '/consent?version=' + settings.version, 200, owner.token, { status: 'consented', method: '가상 확인' });
      contacts.push({ id: person.id, contract: path + '/contracts/' + contract.id });
    }
    const item = await create({ purpose: 'promotion', product: undefined, mode: 'reminder' });
    assert.deepEqual(await request('GET', item.path + '/2029-12/preview', 200, owner.token), { count: 2, excluded: null });
    await request('PUT', item.approval, 200, owner.token, copy);
    const december = await request('POST', item.send, 200, owner.token);
    assert.deepEqual(sent, numbers);

    time = '2030-01-01T10:00:00+09:00';
    const preview = item.path + '/2030-01/preview';
    await request('GET', preview, 404, other.token);
    assert.deepEqual(await request('GET', preview, 200, owner.token), { count: 2, excluded: [] });
    await request('PATCH', contacts[1].contract, 200, owner.token, { status: 'cancelled' });
    assert.deepEqual(await request('GET', preview, 200, owner.token), {
      count: 1, excluded: [{ id: contacts[1].id, name: '가상 고객 B', reason: '유지 중인 계약 없음' }]
    });
    const unrelated = await create({ purpose: 'promotion', product: undefined });
    assert.deepEqual(await request('GET', unrelated.path + '/2030-01/preview', 200, owner.token), { count: 1, excluded: null });
    await request('PUT', item.path + '/2030-01/approval', 200, owner.token, copy);
    await request('POST', item.path + '/2030-01/send', 200, owner.token);
    assert.deepEqual(sent.slice(2), [numbers[0]]);

    await pool.query('UPDATE message_attempts SET recipient_ids=NULL WHERE campaign_id=$1', [december.batch_id]);
    assert.deepEqual(await request('GET', preview, 200, owner.token), { count: 1, excluded: null });
  });
  await t.test('발송 직전 이번 달 고객별 포함·제외는 승인 뒤 변경과 첫 발송에도 현재 조건을 따른다', async () => {
    time = '2030-02-01T11:00:00+09:00';
    const advisor = await account('audience@example.invalid');
    const token = advisor.token;
    const schedule = await request('POST', base, 201, token, {
      ...draft, product: '가상 보험', purpose: 'promotion', mode: 'reminder'
    });
    const occurrence = base + '/' + schedule.id + '/' + schedule.month;
    const preview = occurrence + '/preview?customers=true';
    async function add(name: string, phone: string, consent: boolean) {
      const { id } = await request('POST', '/api/customers', 201, token, { name, phone });
      const path = '/api/customers/' + id;
      const contract = await request('POST', path + '/contracts', 201, token, { product: '가상 보험' });
      if (consent) {
        const settings = await request('GET', path + '/messaging', 200, token);
        await request('PUT', path + '/consent?version=' + settings.version, 200, token, { status: 'consented', method: '가상 확인' });
      }
      return { id, contract: path + '/contracts/' + contract.id };
    }
    const b = await add('B', '01000000012', true);
    const c = await add('C', '01000000013', false);
    await request('PUT', occurrence + '/approval', 200, token, copy);
    await request('PATCH', b.contract, 200, token, { status: 'cancelled' });
    const a = await add('A', '01000000011', true);

    await request('GET', preview, 401);
    await request('GET', preview, 404, other.token);
    const current = await request('GET', preview, 200, token);
    assert.equal(current.excluded, null); // First month, no prior dispatch.
    assert.equal(current.count, 1);
    assert.deepEqual(current.customers, [
      { id: a.id, name: 'A', reason: null },
      { id: b.id, name: 'B', reason: '해당 상품의 유지 중인 계약 없음' },
      { id: c.id, name: 'C', reason: '광고 수신 동의 미확인' }
    ]);

    // Two eligible customers sharing a number receive a single message.
    await add('D', '01000000011', true);
    const shared = await request('GET', preview, 200, token);
    assert.equal(shared.count, 1);
    assert.deepEqual(shared.customers.filter((row: { reason: string | null }) => !row.reason)
      .map((row: { name: string }) => row.name), ['A', 'D']);
    await pool.query("INSERT INTO messaging_senders(account_id,number,brand,opt_out_number) VALUES ($1,'01000008001','가상','0805004233')", [advisor.id]);
    sent.length = 0;
    await request('POST', occurrence + '/send', 200, token, { expectedBody: copy.body });
    assert.deepEqual(sent, ['01000000011']);
  });
});
