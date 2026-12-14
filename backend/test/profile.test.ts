import { runMonthlyWorker } from '../src/monthly.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import { digest } from '../src/remember.ts';
import { existingAccount } from './account.ts';

const password = 'example-pass';
const address = 'profile@example.invalid';
const base = '/api/profile';
async function setup(t: TestContext) {
  assert.ok(process.env.TEST_DATABASE_URL);
  const schema = 'profile_' + randomUUID().replaceAll('-', '');
  const admin = connect(process.env.TEST_DATABASE_URL);
  await admin.query('CREATE SCHEMA ' + schema);
  const db = connect(process.env.TEST_DATABASE_URL, '-c search_path=' + schema);
  const app = await buildApp(db, null, undefined, undefined, null);
  t.after(async () => {
    await app.close();
    await db.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  await migrate(db);
  const {id} = await existingAccount(db,{email:address,password});
  const other = 'other@example.invalid';
  await existingAccount(db,{email:other,password});
  const login = (email = address, overrides = {}) => app.inject({method:'POST',url:'/auth/login',
    payload:{ email,password,...overrides }, headers:{'user-agent':'Android Mobile sample'}});
  const token = (await login()).json().token as string;
  const request = (auth: string, path = '', payload?: object) => app.inject({
    url:base+path,method:payload ? 'POST':'GET',headers:{authorization:'Bearer '+auth},payload
  });
  return {id,db,app,request,login,token,other};
}

test('로그인 유지 갱신은 한 줄로 묶고 해당 로그인과 푸시만 철회한다', async t => {
  const {app,db,id,request,login,token,other} = await setup(t);
  const second = await login(address,{remember:true});
  const refresh = (cookie: {name:string;value:string}) => app.inject({method:'POST',url:'/auth/refresh',
    headers:{cookie:cookie.name+'='+cookie.value,'x-meetly-refresh':second.json().loginId}});
  const updated = await refresh(second.cookies[0]);
  const outsider = (await login(other)).json().token;
  const {rows:[demo]} = await db.query(`INSERT INTO accounts(email,password_hash,demo_owner)
    VALUES('demo:example','disabled',$1) RETURNING id`,[id]);
  assert.equal((await request(token+'.'+demo.id)).statusCode,403);
  const profile = await request(token);
  assert.equal(profile.statusCode,200);
  const {sessions,email} = profile.json();
  assert.equal(email,address);
  assert.equal(sessions.length,2);
  assert.equal(sessions[0].current,true);
  assert.equal(sessions[1].current,false);
  assert.equal(sessions[1].remembered,true);
  assert.match(sessions[1].device,/Android/);
  assert.ok(!profile.body.includes(digest(token)) && !profile.body.includes('Mobile sample'));
  const revoke = {id:sessions[1].id};
  assert.equal((await request(outsider,'/logout',revoke)).statusCode,404);
  await db.query(`INSERT INTO push_devices VALUES ($1,'test','dummy')`,[digest(updated.json().token)]);
  assert.equal((await request(token,'/logout',revoke)).statusCode,204);
  assert.equal((await request(second.json().token)).statusCode,401);
  assert.equal((await request(updated.json().token)).statusCode,401);
  assert.equal((await refresh(updated.cookies[0])).statusCode,401);
  assert.equal((await db.query('SELECT * FROM push_devices')).rowCount,0);
  const ordinary = (await login()).json().token;
  const target = (await request(ordinary)).json().sessions[0].id;
  assert.equal((await request(token,'/logout',{id:target})).statusCode,204);
  assert.equal((await request(ordinary)).statusCode,401);
  assert.equal((await request(token,'/logout',{id:'all'})).statusCode,204);
  assert.equal((await request(token)).statusCode,401);
  assert.equal((await request(outsider)).statusCode,200);
});

test('비밀번호 재확인 후 변경하면 모든 로그인과 기존 인증번호가 만료된다', async t => {
  const {db,id,request,login,token,other} = await setup(t);
  const second = (await login(address,{remember:true})).json().token;
  const outsider = (await login(other)).json().token;
  await db.query("INSERT INTO email_codes(account_id,purpose,code_hash) VALUES ($1,'reset','dummy')",[id]);
  const change = (edit = {}) => request(token,'/password',{currentPassword:password,password:'new-password',
    passwordConfirm:'new-password',...edit});
  assert.equal((await change({currentPassword:'wrong-pass'})).statusCode,400);
  assert.equal((await change({passwordConfirm:'different'})).statusCode,400);
  assert.equal((await change({password:'short',passwordConfirm:'short'})).statusCode,400);
  assert.equal((await change()).statusCode,204);
  assert.equal((await request(token)).statusCode,401);
  assert.equal((await request(second)).statusCode,401);
  assert.equal((await request(outsider)).statusCode,200);
  assert.equal((await db.query('SELECT * FROM email_codes')).rowCount,0);
  assert.equal((await db.query('SELECT * FROM remembered_logins')).rowCount,0);
  assert.equal((await login()).statusCode,401);
  assert.equal((await login(address,{password:'new-password'})).statusCode,200);
});

test('탈퇴 신청은 기존 세션과 예약을 끊고 명시적인 취소만 허용한다', async t => {
  const {db,id,request,login,token,other} = await setup(t);
  const second = (await login(address,{remember:true})).json().token;
  const outsider = (await login(other)).json().token;
  await db.query(`INSERT INTO monthly_schedules(account_id,name,day,send_time,mode,purpose)
    VALUES ($1,'가상 일정',1,'12:00','automatic','notice')`,[id]);
  await db.query("INSERT INTO customers(account_id,name) VALUES ($1,'가상 고객')",[id]);
  assert.equal((await request(token,'/withdraw',{currentPassword:'wrong-pass'})).statusCode,400);
  const result = await request(token,'/withdraw',{currentPassword:password});
  assert.equal(result.statusCode,200);
  const {withdrawalUntil} = result.json();
  assert.ok(Math.abs(Date.parse(withdrawalUntil)-Date.now()-168*3600000)<10000);
  assert.equal((await request(token)).statusCode,401);
  assert.equal((await request(second)).statusCode,401);
  assert.equal((await request(outsider)).statusCode,200);
  assert.equal((await db.query('SELECT * FROM remembered_logins')).rowCount,0);
  assert.equal((await db.query('SELECT enabled FROM monthly_schedules')).rows[0].enabled,false);
  const pending = await login();
  assert.equal(pending.statusCode,409);
  assert.equal(pending.json().withdrawalUntil,withdrawalUntil);
  assert.equal(pending.json().token,undefined);
  assert.equal((await login(address,{password:'invalid-pass',cancelWithdrawal:withdrawalUntil})).statusCode,401);
  const restored = await login(address,{cancelWithdrawal:withdrawalUntil});
  assert.equal(restored.statusCode,200);
  assert.equal((await request(restored.json().token)).statusCode,200);
  assert.equal((await db.query('SELECT enabled FROM monthly_schedules')).rows[0].enabled,false);
  assert.equal((await db.query('SELECT * FROM customers')).rowCount,1);
});

test('유예 만료 시 로그인과 복구를 즉시 거부하고 정리 작업은 해당 계정만 삭제한다', async t => {
  const {db,id,request,login,token,other} = await setup(t);
  const outsider = (await login(other)).json().token;
  await db.query("INSERT INTO accounts(email,password_hash,demo_owner) VALUES('demo:test','disabled',$1)",[id]);
  await db.query("INSERT INTO customers(account_id,name) VALUES ($1,'가상 고객')",[id]);
  assert.equal((await request(token,'/withdraw',{currentPassword:password})).statusCode,200);
  await runMonthlyWorker(db,null);
  assert.equal((await db.query('SELECT * FROM accounts')).rowCount,3);
  const expired = (await db.query('UPDATE accounts SET withdrawal_until=now() WHERE id=$1 RETURNING withdrawal_until',[id]))
    .rows[0].withdrawal_until.toISOString();
  assert.equal((await login(address,{cancelWithdrawal:expired})).statusCode,401);
  await runMonthlyWorker(db,null);
  assert.equal((await db.query('SELECT * FROM accounts')).rowCount,1);
  assert.equal((await db.query('SELECT * FROM customers')).rowCount,0);
  assert.equal((await request(outsider)).statusCode,200);
});

test('월간 발송 중 탈퇴를 신청하고 바로 취소해도 남은 번호에는 보내지 않는다', async t => {
  const {db,id,request,login,token} = await setup(t);
  await db.query("INSERT INTO messaging_senders(account_id,number) VALUES ($1,'01000009999')",[id]);
  await db.query(`WITH added AS (
      INSERT INTO customers(account_id,name,phone) VALUES ($1,'가상 A','01000000001'),($1,'가상 B','01000000002')
      RETURNING id)
    INSERT INTO customer_contracts(account_id,customer_id,product,status) SELECT $1,id,'상품','active' FROM added`,[id]);
  await db.query(`WITH added AS (
      INSERT INTO monthly_schedules(account_id,name,day,send_time,mode,purpose)
      VALUES ($1,'가상 일정',1,'12:00','automatic','notice') RETURNING id)
    INSERT INTO monthly_occurrences(account_id,schedule_id,month,body,approved_at)
    SELECT $1,id,'2028-12','가상 안내','2028-12-01T11:00:00+09:00' FROM added`,[id]);
  let calls = 0;
  let restored: number | undefined;
  await runMonthlyWorker(db, { async send() {
    if (++calls === 1) {
      const result = await request(token,'/withdraw',{currentPassword:password});
      restored = (await login(address,{cancelWithdrawal:result.json().withdrawalUntil})).statusCode;
    }
    return 'accepted';
  }}, () => new Date('2028-12-01T12:01:00+09:00'));
  assert.equal(restored,200);
  assert.equal(calls,1);
});

test('세션 갱신의 계정 참조 잠금과 탈퇴가 서로 기다리지 않는다', async t => {
  const {db,id,request,token} = await setup(t);
  const refresh = await db.connect();
  try {
    await refresh.query('BEGIN');
    // Same row lock as the account foreign key check when inserting a refreshed session.
    await refresh.query('SELECT id FROM accounts WHERE id=$1 FOR KEY SHARE',[id]);
    const result = await Promise.race([
      request(token,'/withdraw',{currentPassword:password}).then(r => r.statusCode),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 2500).unref())
    ]);
    assert.equal(result,200);
  } finally {
    await refresh.query('ROLLBACK');
    refresh.release();
  }
});
