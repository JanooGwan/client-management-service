import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import { resumeCampaigns, type SmsTransport } from '../src/dispatch.ts';
import { runMonthlyWorker, startMonthlyWorker } from '../src/monthly.ts';
import { existingAccount } from './account.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('테스트용 PostgreSQL의 TEST_DATABASE_URL이 필요합니다.');

async function setup(t: TestContext, customers = 4) {
  const schema = 'delivery_' + randomUUID().replaceAll('-', '');
  const admin = connect(url);
  await admin.query('CREATE SCHEMA ' + schema);
  const db = connect(url, '-c search_path=' + schema);
  await migrate(db);
  const sent: string[] = [];
  let hold: { number: string; until: Promise<void>; reached: () => void } | undefined;
  const transport: SmsTransport = { async send({ to }) {
    sent.push(to);
    if (hold?.number === to) { hold.reached(); await hold.until; }
    return 'accepted';
  } };
  const at = { now: new Date('2028-02-10T10:00:00+09:00') };
  const app = await buildApp(db, transport, () => at.now, undefined, null);
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await app.close(); } };
  t.after(async () => {
    await close();
    await db.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  async function book(email: string, sender: string) {
    const credentials = { email, password: 'synthetic-test-password' };
    const { id } = await existingAccount(db, credentials);
    await db.query("INSERT INTO messaging_senders VALUES ($1,$2,'가상','0805004233')", [id, sender]);
    const { token } = (await app.inject({ method: 'POST', url: '/auth/login', payload: credentials })).json();
    const api = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object, status?: number) => {
      const response = await app.inject({ method, url: '/api/' + path, payload, headers: { authorization: 'Bearer ' + token } });
      assert.ok(status ? response.statusCode === status : response.statusCode < 300, method + ' ' + path + ' ' + response.body);
      return response.body ? response.json() : undefined;
    };
    const customer = async (phone: string, consent?: string) => {
      const { id } = await api('POST', 'customers', { name: '가상 고객', phone });
      await api('POST', `customers/${id}/contracts`, { product: '가상 상품' });
      if (consent) await record(id, consent);
      return id as string;
    };
    const record = async (id: string, status: string) => {
      const { version } = await api('GET', `customers/${id}/messaging`);
      await api('PUT', `customers/${id}/consent?version=${version}`, { status, method: status === 'unknown' ? null : '가상 확인' });
    };
    return { id, api, customer, record };
  }
  const owner = await book('owner@example.invalid', '01000009001');
  const numbers = Array.from({ length: customers }, (_, i) => '0100000000' + (i + 1));
  for (const number of numbers) await owner.customer(number);
  /** Keeps the provider from answering for one number, as when the server stops in the middle. */
  function holdAt(number: string) {
    let reached!: () => void, release!: () => void;
    const waiting = new Promise<void>(resolve => { reached = resolve; });
    hold = { number, reached, until: new Promise<void>(resolve => { release = resolve; }) };
    return { waiting, release: () => { hold = undefined; release(); } };
  }
  return { db, app, at, sent, transport, close, book, owner, numbers, holdAt };
}

const notice = () => ({ purpose: 'notice', body: '가상 안내', requestId: randomUUID() });
const expire = "UPDATE message_campaigns SET leased_until=now()-interval '1 second'";

test('서버가 발송 중에 멈추면 보내지 않은 번호만 이어서 보내고 보내던 번호는 확인 필요로 남긴다', async t => {
  const { db, sent, transport, owner, numbers, holdAt } = await setup(t);
  const stuck = holdAt(numbers[1]);
  const message = notice();
  const first = owner.api('POST', 'messaging/send', message);
  await stuck.waiting;
  const during = await owner.api('POST', 'messaging/send', message);
  assert.deepEqual([during.targetCount, during.accepted, during.pending, during.uncertain], [4, 1, 3, 0]);
  // Another server must leave a campaign alone while its sender is alive.
  await resumeCampaigns(db, transport);
  assert.deepEqual(sent, numbers.slice(0, 2));

  await db.query(expire);
  await resumeCampaigns(db, transport);
  assert.deepEqual(sent, numbers);
  const done = await owner.api('POST', 'messaging/send', message);
  assert.deepEqual([done.accepted, done.pending, done.uncertain, done.skipped], [3, 0, 1, 0]);
  const saved = await db.query('SELECT (SELECT count(*)::int FROM message_attempts WHERE number IS NOT NULL) AS numbers, (SELECT count(*)::int FROM message_campaigns WHERE job IS NOT NULL) AS jobs');
  assert.deepEqual(saved.rows[0], { numbers: 0, jobs: 0 });

  // The first server comes back with its answer. It records that result but sends nothing more.
  stuck.release();
  assert.deepEqual((await first).accepted, 4);
  assert.deepEqual(sent, numbers);
});

test('두 서버가 동시에 이어받아도 한 번호에 한 번만 보낸다', async t => {
  const { db, sent, transport, owner, numbers, holdAt } = await setup(t, 6);
  const stuck = holdAt(numbers[0]);
  const first = owner.api('POST', 'messaging/send', notice());
  await stuck.waiting;
  await db.query(expire);
  await Promise.all([resumeCampaigns(db, transport), resumeCampaigns(db, transport), resumeCampaigns(db, transport)]);
  stuck.release();
  await first;
  assert.deepEqual(sent.toSorted(), numbers);
});

test('한 시간이 지난 발송은 이어서 보내지 않고 제외로 끝낸다', async t => {
  const { db, sent, transport, owner, numbers, holdAt } = await setup(t);
  const stuck = holdAt(numbers[0]);
  const message = notice();
  const first = owner.api('POST', 'messaging/send', message);
  await stuck.waiting;
  await db.query(expire + ", created_at=now()-interval '61 minutes'");
  await resumeCampaigns(db, transport);
  stuck.release();
  await first;
  const result = await owner.api('POST', 'messaging/send', message);
  assert.deepEqual([result.accepted, result.pending, result.skipped], [1, 0, 3]);
  assert.deepEqual(sent, numbers.slice(0, 1));
});

test('서버 중단 없이도 발송 시작 후 한 시간이 지나면 남은 번호에는 보내지 않는다', async t => {
  const { db, sent, owner, numbers, holdAt, book } = await setup(t, 2);
  const other = await book('other@example.invalid', '01000009002');
  const message = notice();
  const stuck = holdAt(numbers[0]);
  const sending = owner.api('POST', 'messaging/send', message);
  await stuck.waiting;
  try {
    await db.query("UPDATE message_campaigns SET created_at=now()-interval '1 hour' WHERE request_id=$1", [message.requestId]);
  } finally {
    stuck.release();
  }
  const result = await sending;
  await other.api('GET', 'messaging/send/' + message.requestId, undefined, 404);
  assert.deepEqual([result.accepted, result.pending, result.skipped], [1, 0, 1]);
  assert.deepEqual(sent, [numbers[0]]);
});

test('이어서 보내는 도중에 한 시간이 지나면 남은 번호에는 보내지 않는다', async t => {
  const { db, sent, transport, owner, numbers, holdAt } = await setup(t);
  const stuck = holdAt(numbers[0]);
  const message = notice();
  const first = owner.api('POST', 'messaging/send', message);
  await stuck.waiting;
  await db.query(expire + ", created_at=now()-interval '59 minutes'");
  const resumed = holdAt(numbers[1]);
  const second = resumeCampaigns(db, transport);
  await resumed.waiting;
  await db.query("UPDATE message_campaigns SET created_at=now()-interval '61 minutes'");
  resumed.release();
  await second;
  stuck.release();
  await first;
  assert.deepEqual(sent, numbers.slice(0, 2));
  const result = await owner.api('POST', 'messaging/send', message);
  assert.deepEqual([result.accepted, result.pending, result.skipped], [2, 0, 2]);
});

test('발송 상태 조회는 새 발송을 만들지 않고 다른 계정의 발송을 보여 주지 않는다', async t => {
  const { owner, book, sent, numbers } = await setup(t, 1);
  const other = await book('other@example.invalid', '01000009002');
  await other.customer('01000000009');
  const message = notice();
  const path = 'messaging/send/' + message.requestId;
  await owner.api('GET', path, undefined, 404);
  await owner.api('POST', 'messaging/send', message);
  const result = await owner.api('GET', path);
  assert.deepEqual([result.accepted, result.pending], [1, 0]);
  await other.api('GET', path, undefined, 404);
  assert.deepEqual(sent, numbers);
});

test('저장할 수 없는 글자가 든 문구와 상품명은 서버 오류 없이 거절한다', async t => {
  const { owner, sent } = await setup(t, 1);
  for (const broken of ['가상\u0000', '가상\ud83d']) {
    await owner.api('POST', 'messaging/send', { ...notice(), body: broken }, 400);
    await owner.api('POST', 'messaging/send', { ...notice(), product: broken }, 400);
  }
  assert.deepEqual(sent, []);
});

test('서버를 종료하면 보내던 번호까지만 보내고 다음 서버가 바로 이어받는다', async t => {
  const { db, sent, transport, owner, numbers, holdAt, close } = await setup(t);
  const stuck = holdAt(numbers[1]);
  const first = owner.api('POST', 'messaging/send', notice());
  await stuck.waiting;
  const closing = close();
  // Let the shutdown notice arrive before the provider answers.
  await new Promise(resolve => setTimeout(resolve, 100));
  stuck.release();
  const result = await first;
  await closing;
  assert.deepEqual([result.accepted, result.pending], [2, 2]);
  assert.deepEqual(sent, numbers.slice(0, 2));
  await resumeCampaigns(db, transport);
  assert.deepEqual(sent, numbers);
  const { rows } = await db.query('SELECT DISTINCT outcome FROM message_attempts');
  assert.deepEqual(rows, [{ outcome: 'accepted' }]);
});

test('이어서 보내기 전에 해지하거나 탈퇴하면 남은 번호에 보내지 않는다', async t => {
  const { db, sent, transport, owner, numbers, holdAt } = await setup(t);
  const stuck = holdAt(numbers[0]);
  const first = owner.api('POST', 'messaging/send', notice());
  await stuck.waiting;
  await db.query(expire);
  await db.query("UPDATE customer_contracts SET status='cancelled' WHERE customer_id=(SELECT id FROM customers WHERE phone=$1)", [numbers[1]]);
  await db.query("UPDATE accounts SET withdrawal_until=now()+interval '7 days' WHERE id=$1", [owner.id]);
  await resumeCampaigns(db, transport);
  stuck.release();
  await first;
  assert.deepEqual(sent, numbers.slice(0, 1));
});

test('월간 발송이 중간에 멈춰도 남은 번호를 보낸 뒤 결과를 확정한다', async t => {
  const { db, at, sent, transport, owner, numbers, holdAt } = await setup(t);
  const schedule = await owner.api('POST', 'monthly-schedules', { name: '가상', day: 10, time: '11:00', mode: 'automatic', purpose: 'notice' });
  const path = `monthly-schedules/${schedule.id}/${schedule.month}`;
  await owner.api('PUT', path + '/approval', { body: '가상 월간' });
  at.now = new Date('2028-02-10T11:00:30+09:00');
  const stuck = holdAt(numbers[1]);
  const first = runMonthlyWorker(db, transport, () => at.now);
  await stuck.waiting;
  const state = async () => (await owner.api('GET', 'monthly-schedules'))[0].state;

  // Long sends must not be closed while some numbers are still waiting.
  at.now = new Date('2028-02-10T11:08:00+09:00');
  await runMonthlyWorker(db, transport, () => at.now);
  assert.equal(await state(), 'processing');
  assert.deepEqual(sent, numbers.slice(0, 2));

  await db.query(expire);
  await resumeCampaigns(db, transport, () => at.now);
  await runMonthlyWorker(db, transport, () => at.now);
  assert.deepEqual(sent, numbers);
  assert.equal(await state(), 'review');
  stuck.release();
  await first;
  assert.deepEqual(sent, numbers);
  assert.equal(await state(), 'dispatched');
});

test('한 계정의 긴 발송이 끝나지 않아도 다른 계정의 월간 문자를 다음 확인 때 보낸다', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { db, sent, transport, owner, book, holdAt } = await setup(t, 1);
  const other = await book('other@example.invalid', '01000009002');
  await other.customer('01000000009');
  // The worker reads the real clock, so both messages are due this minute.
  const approve = (accountId: string) => db.query(`WITH added AS (
      INSERT INTO monthly_schedules(account_id,name,day,send_time,mode,purpose,created_at)
      SELECT $1,'가상 일정',extract(day FROM kst),date_trunc('minute',kst)::time,'automatic','notice',now()-interval '2 hours'
      FROM (SELECT now() AT TIME ZONE 'Asia/Seoul' AS kst) clock RETURNING id)
    INSERT INTO monthly_occurrences(account_id,schedule_id,month,body,approved_at)
    SELECT $1,id,to_char(now() AT TIME ZONE 'Asia/Seoul','YYYY-MM'),'가상 안내',now()-interval '1 hour' FROM added`, [accountId]);
  await approve(owner.id);
  const stuck = holdAt('01000000001');
  const worker = startMonthlyWorker(db, transport);
  try {
    await stuck.waiting;
    await approve(other.id);
    t.mock.timers.tick(30_000);
    for (let i = 0; i < 100 && sent.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(sent, ['01000000001', '01000000009']);
  } finally {
    stuck.release();
    await worker.stop();
  }
  const { rows } = await db.query('SELECT status FROM monthly_occurrences');
  assert.deepEqual(rows.map(row => row.status), ['dispatched', 'dispatched']);
});

test('보류된 월간 문구를 그대로 다시 승인하면 한 시간 안에는 자동으로 보낸다', async t => {
  const { db, at, sent, transport, owner, numbers } = await setup(t);
  const { rows: [sender] } = await db.query('DELETE FROM messaging_senders RETURNING *');
  const schedule = await owner.api('POST', 'monthly-schedules', { name: '가상', day: 10, time: '11:00', mode: 'automatic', purpose: 'notice' });
  const path = `monthly-schedules/${schedule.id}/${schedule.month}`;
  await owner.api('PUT', path + '/approval', { body: '가상 월간' });
  at.now = new Date('2028-02-10T11:00:30+09:00');
  await runMonthlyWorker(db, transport, () => at.now);
  assert.equal((await owner.api('GET', 'monthly-schedules'))[0].state, 'held');
  await db.query('INSERT INTO messaging_senders VALUES ($1,$2,$3,$4)', [sender.account_id, sender.number, sender.brand, sender.opt_out_number]);
  at.now = new Date('2028-02-10T11:10:00+09:00');
  assert.equal((await owner.api('PUT', path + '/approval', { body: '가상 월간' })).state, 'approved');
  await runMonthlyWorker(db, transport, () => at.now);
  assert.deepEqual(sent, numbers);
});

test('수신거부한 번호는 고객을 지우거나 번호를 바꿔도 새로 동의를 기록하기 전까지 광고에서 제외한다', async t => {
  const { owner, book } = await setup(t, 0);
  const other = await book('other@example.invalid', '01000009002');
  const count = async (who = owner) => (await who.api('POST', 'messaging/preview', { purpose: 'promotion' })).count;
  const remove = async (id: string) => {
    const { version } = await owner.api('GET', `customers/${id}/deletion-preview`);
    await owner.api('DELETE', `customers/${id}?version=${version}`);
  };
  const [first, second, third] = ['01000000001', '01000000002', '01000000003'];

  // Two people share a number. One refuses, then that customer is deleted.
  const refused = await owner.customer(first, 'opted_out');
  await owner.customer(first, 'unknown');
  await remove(refused);
  const again = await owner.customer('010-0000-0001');
  const settings = await owner.api('GET', `customers/${again}/messaging`);
  assert.equal(settings.blocked, true);
  assert.equal(await count(), 0);
  await other.customer(first, 'consented');
  assert.equal(await count(other), 1);
  assert.equal((await other.api('GET', 'customers/' + (await other.api('GET', 'customers'))[0].id + '/messaging')).blocked, false);
  await owner.record(again, 'consented');
  assert.equal(await count(), 1);

  // The refusal stays with the old number when a customer changes phones.
  const sharing = await owner.customer(second, 'consented');
  assert.equal(await count(), 2);
  const moving = await owner.customer(second, 'opted_out');
  assert.equal(await count(), 1);
  const { version } = await owner.api('GET', 'customers/' + moving);
  await owner.api('PUT', `customers/${moving}?version=${version}`, { name: '가상 고객', phone: third });
  assert.equal(await count(), 1);
  assert.equal((await owner.api('GET', `customers/${moving}/messaging`)).blocked, false);

  // Contract notices are not advertising, so the refusal does not stop them.
  assert.equal((await owner.api('POST', 'messaging/preview', { purpose: 'notice' })).count, 3);
  await owner.record(sharing, 'unknown');
  assert.equal(await count(), 1);
  await owner.record(sharing, 'consented');
  assert.equal(await count(), 2);
});

test('같은 방법으로 다시 동의를 기록해도 번호의 수신거부가 풀리고 예전 거부 기록을 지워도 되살아나지 않는다', async t => {
  const { owner } = await setup(t, 0);
  const number = '01000000001';
  const count = async () => (await owner.api('POST', 'messaging/preview', { purpose: 'promotion' })).count;
  const remove = async (id: string) => {
    const { version } = await owner.api('GET', `customers/${id}/deletion-preview`);
    await owner.api('DELETE', `customers/${id}?version=${version}`);
  };
  const consenting = await owner.customer(number, 'consented');
  await remove(await owner.customer(number, 'opted_out'));
  assert.equal(await count(), 0);
  await owner.record(consenting, 'consented');
  assert.equal(await count(), 1);

  const refused = await owner.customer(number, 'opted_out');
  await owner.record(consenting, 'consented');
  // The refusing customer still shares the number.
  assert.equal(await count(), 0);
  const { version } = await owner.api('GET', 'customers/' + refused);
  await owner.api('PUT', `customers/${refused}?version=${version}`, { name: '이름만 변경', phone: number });
  await remove(refused);
  assert.equal(await count(), 1);
});

test('공유 번호에 재동의 후 같은 방법으로 다시 거부하면 거부한 고객을 지워도 광고에서 제외한다', async t => {
  const { owner, book } = await setup(t, 0);
  const other = await book('other@example.invalid', '01000009002');
  const number = '01000000001';
  const refused = await owner.customer(number, 'opted_out');
  const sharing = await owner.customer(number, 'consented');
  await other.customer(number, 'consented');
  const path = `customers/${refused}`;
  const { version } = await owner.api('GET', path + '/messaging');
  await other.api('PUT', path + '/consent?version=' + version, { status: 'opted_out', method: '가상 확인' }, 404);
  await owner.record(refused, 'opted_out');
  const preview = await owner.api('GET', path + '/deletion-preview');
  await owner.api('DELETE', path + '?version=' + preview.version);

  const count = async (who: typeof owner) => (await who.api('POST', 'messaging/preview', { purpose: 'promotion' })).count;
  assert.equal(await count(other), 1);
  assert.equal(await count(owner), 0);
  await owner.record(sharing, 'consented');
  assert.equal(await count(owner), 1);
});

test('합친 고객의 예전 동의 기록은 나중에 남긴 번호의 수신거부를 풀지 않는다', async t => {
  const { db, owner } = await setup(t, 0);
  const number = '01000000001';
  const keep = await owner.customer(number, 'consented');
  const remove = await owner.customer(number, 'consented');
  const refused = await owner.customer(number, 'opted_out');
  const { version } = await owner.api('GET', `customers/${refused}/deletion-preview`);
  await owner.api('DELETE', `customers/${refused}?version=${version}`);
  const { rows } = await db.query('SELECT id, xmin::text AS revision FROM customers');
  const pick = (id: string) => rows.find(row => row.id === id);
  await owner.api('POST', 'customers/merge', { keep: pick(keep), remove: pick(remove) });
  assert.equal((await owner.api('POST', 'messaging/preview', { purpose: 'promotion' })).count, 0);
});
