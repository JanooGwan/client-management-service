import { existingAccount } from './account.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';

test('인증번호 범위와 만료, 재설정 후 전체 로그인 폐기', async t => {
  assert.ok(process.env.TEST_DATABASE_URL);
  const schema = 'email_' + randomUUID().replaceAll('-', '');
  const admin = connect(process.env.TEST_DATABASE_URL);
  await admin.query('CREATE SCHEMA ' + schema);
  const db = connect(process.env.TEST_DATABASE_URL, '-c search_path=' + schema);
  const inbox: string[] = [];
  const app = await buildApp(db, null, undefined, undefined, {
    key: randomBytes(32), async send(_to, _purpose, code) { inbox.push(code); }
  });
  t.after(async () => {
    await app.close();
    await db.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  await migrate(db);
  const auth = (token?: string) => token ? { authorization: 'Bearer ' + token } : {};
  const post = async (url: string, status: number, payload: object = {}, token?: string) => {
    const response = await app.inject({method:'POST',url,headers:auth(token),payload});
    assert.equal(response.statusCode,status,url);
    return response;
  };
  const email = 'one@example.invalid', second = 'two@example.invalid', password = 'fake-old-pass';
  const login = (email: string) => post('/auth/login',200,{email,password,remember:true});
  for (const value of [email,second]) await existingAccount(db, {email:value,password});
  const a = await login(email), b = await login(second), c = await login(email);
  const verify = '/api/email/request', check = '/api/email/confirm';
  const request = '/auth/reset/request', reset = '/auth/reset/confirm';
  const unknown = await post(request,202,{email:'unknown@example.invalid'});
  assert.equal((await post(request,202,{email})).body,unknown.body);
  assert.equal(inbox.length,0);
  const demo = (await post('/api/demo',200,{},a.json().token)).json();
  await post(verify,403,{},a.json().token+'.'+demo.id);
  await post(verify,202,{},a.json().token);
  await post(verify,202,{},a.json().token);
  assert.equal(inbox.length,1);
  await post(check,400,{code:inbox[0]},b.json().token);
  await post(reset,400,{email,password,code:inbox[0]});
  await db.query("UPDATE email_codes SET issued_at=now()-interval '11 minutes'");
  await post(check,400,{code:inbox[0]},a.json().token);
  await post(verify,202,{},a.json().token);
  await post(check,204,{code:inbox[1]},a.json().token);
  await post(check,400,{code:inbox[1]},a.json().token);
  assert.equal((await post(request,202,{email})).body,unknown.body);
  const wrong = inbox[2] === '00000000' ? '11111111' : '00000000';
  for (let i=0; i<5; i++) await post(reset,400,{email,password,code:wrong});
  await post(reset,400,{email,password,code:inbox[2]});
  await db.query("UPDATE email_codes SET issued_at=now()-interval '2 minutes'");
  await post(request,202,{email});
  const updated = {email,password:'fake-new-pass'};
  const data = {...updated,code:inbox[3]};
  await post(reset,204,data);
  await post(reset,400,data);
  await post('/auth/login',401,{email,password});
  await post('/auth/login',200,updated);
  for (const res of [a,b,c]) {
    const me = await app.inject({url:'/api/email',headers:auth(res.json().token)});
    assert.equal(me.statusCode,res===b?200:401);
    const cookie = res.cookies[0];
    const refresh = await app.inject({method:'POST',url:'/auth/refresh',
      headers:{cookie:cookie.name+'='+cookie.value,'x-meetly-refresh':res.json().loginId}});
    assert.equal(refresh.statusCode,res===b?200:401);
  }
  // Unknown addresses have the same limit, so it does not reveal who has an account.
  for (const address of [second,'nobody@example.invalid']) {
    const ask = (i: number, email: string) => app.inject({method:'POST',url:request,remoteAddress:'192.0.2.'+i,payload:{email}});
    for (let i=0; i<5; i++) assert.equal((await ask(i,address)).statusCode,202);
    const limited = await ask(9,address.toUpperCase());
    assert.equal(limited.statusCode,429);
    assert.ok(Number(limited.headers['retry-after'])>0);
  }
});
