import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import { getCampaign, sendCampaign, solapiTransport, type SmsTransport } from '../src/dispatch.ts';

test('공급자 응답을 접수, 실패, 결과 미확인으로 구분한다', async () => {
  const message = { from: '01000000001', to: '01000000002', body: '가상 안내', reference: 'test-attempt' };
  const good = { groupInfo: { count: { total: 1, registeredFailed: 0, registeredSuccess: 1 } },
    failedMessageList: [], messageList: [{messageId: 'test-message-id'}] };
  const send = (response: Response) => solapiTransport('example-key', 'example-secret', async (url, request) => {
    assert.equal(url, 'https://api.solapi.com/messages/v4/send-many/fast');
    assert.equal(request?.redirect, 'error');
    const auth = new Headers(request?.headers).get('authorization')!;
    const [,date,salt,signature] = /^HMAC-SHA256 apiKey=example-key, date=(.+), salt=([0-9a-f]{32}), signature=([0-9a-f]{64})$/.exec(auth)!;
    assert.equal(signature, createHmac('sha256', 'example-secret').update(date + salt).digest('hex'));
    assert.deepEqual(JSON.parse(request!.body as string), { messages: [{ from: message.from, to: message.to, text: message.body, customFields: { meetlyAttempt: 'test-attempt' } }], showMessageList: true });
    return response;
  }).send(message);
  assert.deepEqual(await send(Response.json(good)), { outcome: 'accepted', providerId: 'test-message-id' });
  assert.equal(await send(Response.json({ ...good, groupInfo: { count: { total: 1, registeredFailed: 1, registeredSuccess: 0 } } })), 'failed');
  assert.equal(await send(Response.json({})), 'uncertain');
  assert.equal(await send(new Response(null, { status: 403 })), 'failed');
  assert.equal(await send(new Response(null, { status: 502 })), 'uncertain');
});

test('계정별 수신자와 발신번호, 재시도 및 미확인 결과 처리', async t => {
  assert.ok(process.env.TEST_DATABASE_URL);
  const db = process.env.TEST_DATABASE_URL;
  const admin = connect(db);
  const schema = 'dispatch_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = connect(db, '-c search_path=' + schema);
  const sent: Parameters<SmsTransport['send']>[0][] = [];
  let deliver: SmsTransport['send'] = async () => 'accepted';
  const transport: SmsTransport = { async send(message) { sent.push(message); return deliver(message); } };
  const app = await buildApp(pool, transport);
  t.after(async () => {
    await app.close();
    await pool.end();
    try { await admin.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await admin.end(); }
  });
  await migrate(pool);
  async function account(email: string, token: string) {
    const id = (await pool.query('INSERT INTO accounts(email,password_hash) VALUES ($1,$2) RETURNING id', [email,'synthetic-unused'])).rows[0].id;
    await pool.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '1 hour')", [createHash('sha256').update(token).digest('hex'), id]);
    return id;
  }
  const owner = '1'.repeat(64), other = '2'.repeat(64);
  const a = await account('dispatch@example.invalid', owner);
  const b = await account('other-dispatch@example.invalid', other);
  async function api(method: 'GET'|'POST', path: string, token?: string, body?: object, expected = 200) {
    const res = await app.inject({ method, url: '/api/messaging/' + path, headers: token ? {authorization:'Bearer ' + token} : {}, payload: body });
    assert.equal(res.statusCode, expected, res.body);
    return res.json();
  }
  async function customer(accountId: string, phone: string, consent: string, product: string, status = 'active') {
    const { rows } = await pool.query(`INSERT INTO customers(account_id,name,phone,marketing_consent,marketing_consent_method,marketing_consent_confirmed_at)
      VALUES ($1,'가상 고객',$2,$3,CASE WHEN $3='unknown' THEN NULL ELSE '가상 서면' END,CASE WHEN $3='unknown' THEN NULL ELSE now() END) RETURNING id`,
      [accountId,phone,consent]);
    await pool.query('INSERT INTO customer_contracts(account_id,customer_id,product,status) VALUES ($1,$2,$3,$4)', [accountId,rows[0].id,product,status]);
    return rows[0].id;
  }
  const number = '01000009001';
  await customer(a, number, 'consented','상품 A');
  await customer(a, '+82 10 0000 9001', 'consented','상품 A');
  await customer(a, '01000009002','unknown','상품 B');
  await customer(a, '01000009003','consented','상품 A','cancelled');
  await customer(a, '01000009004','consented','상품 A');
  await customer(a, '010-0000-9004','opted_out','상품 B','cancelled');
  await customer(a, '02-000-0000','consented','상품 A');
  await customer(b, number, 'opted_out','상품 B');
  const day = () => new Date('2026-12-08T00:00:00Z');
  const notice = { purpose: 'notice' as const };
  const promotion = { purpose: 'promotion' as const };
  const manual = { ...notice, requestId: randomUUID(), body: '가상 안내' };
  await api('GET','sender',undefined,undefined,401);
  await api('GET','history',undefined,undefined,401);
  await api('POST','preview',undefined,notice,401);
  await t.test('발송 연습은 예시와 내 명단을 분리하고 발신 설정·접수 기록을 건드리지 않는다', async () => {
    const sample = { ...promotion, source: 'sample' };
    await api('POST', 'practice', undefined, sample, 401);
    await api('POST', 'practice', owner, { ...sample, accountId: b }, 400);
    const demo = await api('POST', 'practice', owner, sample);
    assert.equal(demo.count, 1);
    assert.deepEqual(demo.customers.map((row: {reason:string|null}) => row.reason),
      [null, '유지 중인 계약 없음', '광고 수신 동의 미확인']);
    const own = await api('POST', 'practice', owner, { ...promotion, source: 'book' });
    assert.equal(own.count, 1);
    assert.equal(own.customers.length, 7);
    assert.equal(own.customers.some((row: object) => 'number' in row), false);
    const outside = await api('POST', 'practice', other, { ...promotion, source: 'book' });
    assert.equal(outside.count, 0);
    assert.equal(outside.customers.length, 1);
    assert.deepEqual(await api('GET','history',owner), []);
    assert.equal(sent.length, 0);
  });
  await api('POST','send',undefined,manual,401);
  assert.deepEqual(await api('POST','preview',owner,notice), {count:3});
  assert.deepEqual(await api('POST','preview',owner,promotion), {count:1});
  assert.deepEqual(await api('POST','preview',owner,{...notice,product:'상품 B'}), {count:1});
  assert.deepEqual(await api('POST','preview',other,{...notice,product:'상품 A'}), {count:0});
  await api('POST','preview',owner,{...notice,accountId:b},400);
  await api('POST','send',owner,{...manual,from:'01000001234'},400);
  await api('POST','send',owner,manual,409);
  const sender = '01000008001';
  await pool.query('INSERT INTO messaging_senders(account_id,number) VALUES ($1,$2)', [a,sender]);
  assert.deepEqual(await api('GET','sender',owner), {ready:true,number:sender,brand:null,optOutNumber:null,promotionReady:false});
  assert.equal((await api('GET','sender',other)).ready, false);
  await assert.rejects(sendCampaign(pool,a,manual,'manual',null), {statusCode:409});
  const ad = { ...promotion, requestId:randomUUID(), body:'가상 소식' };
  await assert.rejects(sendCampaign(pool,a,ad,'manual',transport,day), {statusCode:409});
  assert.equal(await getCampaign(pool,a,ad.requestId),null);
  await pool.query("UPDATE messaging_senders SET brand='가상 상점',opt_out_number='0805004233' WHERE account_id=$1", [a]);
  const at = (time: string) => () => new Date('2026-12-08T' + time + 'Z');
  await assert.rejects(sendCampaign(pool,a,ad,'manual',transport,at('12:00:00')), {statusCode:409});
  await assert.rejects(sendCampaign(pool,a,{ ...ad, body:'가'.repeat(1000) },'manual',transport,day), {statusCode:400});
  const advertisement = await sendCampaign(pool,a,ad,'manual',transport,at('11:59:59'));
  assert.equal(advertisement.accepted,1);
  assert.deepEqual(sent.pop(), { from:sender,to:number,reference:advertisement.id+'/1',subject:'(광고) 가상 상점',body:'(광고) 가상 상점\n문의 '+sender+'\n가상 소식\n무료수신거부 0805004233' });

  // Hold the first provider call open while a duplicate request arrives. Revoke
  // the next contract in the interim; the second number must never leave the app.
  let entered!: () => void, release!: () => void;
  const submitting = new Promise<void>(resolve => { entered = resolve; });
  const resume = new Promise<void>(resolve => { release = resolve; });
  deliver = async ({to}) => {
    if (to === number) {
      entered();
      await resume;
      return 'accepted';
    }
    throw new Error('synthetic sensitive provider failure');
  };
  const first = api('POST','send',owner,manual);
  await submitting;
  const replay = await api('POST','send',owner,manual);
  assert.equal(replay.targetCount,3);
  assert.equal(sent.length,1);
  await pool.query("UPDATE customer_contracts SET status='cancelled' WHERE account_id=$1 AND product='상품 B'", [a]);
  release();
  const result = await first;
  assert.equal(result.id,replay.id);
  assert.deepEqual([result.accepted,result.failed,result.uncertain,result.skipped],[1,0,1,1]);
  assert.deepEqual(sent.map(m=>m.to),[number,'01000009004']);
  await api('POST','send',owner,{ ...manual,body:'변경된 안내' },409);
  assert.ok(!JSON.stringify(result).includes('sensitive'));
  assert.deepEqual(await api('GET','history',other),[]);
  assert.equal(await getCampaign(pool,b,manual.requestId),null);
  assert.equal((await api('GET','history',owner))[0].id,result.id);
  await pool.query('DELETE FROM messaging_senders WHERE account_id=$1',[a]);
  assert.deepEqual(await sendCampaign(pool,a,manual,'manual',null),result);
  assert.equal(sent.length,2);

  await pool.query("INSERT INTO messaging_senders VALUES ($1,$2,'가상 상점','0805004233')",[a,sender]);
  const withdrawn = await customer(a,'01000009999','consented','상품 A');
  deliver = async () => {
    await pool.query("UPDATE customers SET marketing_consent='opted_out' WHERE account_id=$1 AND id=$2",[a,withdrawn]);
    return 'failed';
  };
  const latest = await sendCampaign(pool,a,{ ...ad, requestId:randomUUID(), product:'상품 A' },'manual',transport,day);
  assert.deepEqual([latest.targetCount,latest.accepted,latest.failed,latest.skipped],[2,0,1,1]);
  assert.equal(sent.at(-1)?.to,number);

  await t.test('이름 치환, 공동 번호 대체, 월간 광고 표시와 치환 후 길이 검증', async () => {
    sent.length = 0;
    deliver = async () => 'accepted';
    const id = await customer(a,'01000001111','consented','예시');
    await pool.query('UPDATE customers SET name=$1 WHERE id=$2',['가상 $& 이름',id]);
    const personal = { ...notice, product:'예시', body:'{고객명}님, {고객명}님께 안내합니다.', requestId:randomUUID() };
    await sendCampaign(pool,a,personal,'manual',transport,day);
    assert.equal(sent.pop()?.body,'가상 $& 이름님, 가상 $& 이름님께 안내합니다.');
    await assert.rejects(sendCampaign(pool,a,{ ...personal, requestId:randomUUID(), body:'가'.repeat(995)+'{고객명}' },
      'manual',transport,day), {statusCode:400});
    assert.equal(sent.length,0);
    await customer(a,'010-0000-1111','unknown','다른 상품','cancelled');
    await sendCampaign(pool,a,{ ...personal, purpose:'promotion', requestId:randomUUID() },'monthly',transport,day);
    assert.equal(sent.length,1);
    assert.match(sent[0].body,/^\(광고\).*고객님, 고객님께 안내합니다.*무료수신거부/s);
  });
});
