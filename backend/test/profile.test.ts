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
