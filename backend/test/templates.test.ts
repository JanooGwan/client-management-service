import { existingAccount } from './account.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';

test('문자 템플릿을 수첩과 문자 목적별로 분리한다', async t => {
  assert.ok(process.env.TEST_DATABASE_URL);
  const schema = 'templates_' + randomUUID().replaceAll('-', '');
  const admin = connect(process.env.TEST_DATABASE_URL);
  await admin.query('CREATE SCHEMA ' + schema);
  const db = connect(process.env.TEST_DATABASE_URL, '-c search_path=' + schema);
  const app = await buildApp(db, null);
  t.after(async () => {
    await app.close();
    await db.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  await migrate(db);
  async function login(email: string) {
    const payload = {email,password:'fake-pass-only'};
    await existingAccount(db, payload);
    return (await app.inject({method:'POST',url:'/auth/login',payload})).json().token;
  }
  const a = await login('a@example.invalid'), b = await login('b@example.invalid');
  const demo = (await app.inject({method:'POST',url:'/api/demo',headers:{authorization:'Bearer '+a}})).json();
  const call = (method: 'GET'|'POST'|'PUT'|'DELETE', token: string, suffix: string, payload?:object) =>
    app.inject({method,url:'/api/messaging/templates'+suffix,headers:{authorization:'Bearer '+token},payload});
  const item = {name:'갱신',purpose:'notice',body:'{고객명}님 안녕하세요.'};
  const created = await call('POST',a,'',item);
  assert.equal(created.statusCode,201);
  const url = '/'+created.json().id;
  assert.equal((await call('POST',a,'',item)).statusCode,409);
  assert.equal((await call('POST',a,'',{...item,body:' '})).statusCode,400);
  assert.equal((await call('POST',a,'',{...item,accountId:randomUUID()})).statusCode,400);
  assert.deepEqual((await call('GET',a,'?purpose=promotion')).json(),[]);
  const edit = {purpose:'notice',body:'새 문구'};
  for (const other of [b,a+'.'+demo.id]) {
    assert.deepEqual((await call('GET',other,'?purpose=notice')).json(),[]);
    assert.equal((await call('PUT',other,url,edit)).statusCode,404);
    assert.equal((await call('DELETE',other,url)).statusCode,404);
  }
  assert.equal((await call('PUT',a,url,{...edit,purpose:'promotion'})).statusCode,404);
  assert.equal((await call('PUT',a,url,edit)).statusCode,200);
  assert.equal((await call('GET',a,'?purpose=notice')).json()[0].body,edit.body);
  assert.equal((await call('DELETE',a,url)).statusCode,204);
  assert.deepEqual((await call('GET',a,'?purpose=notice')).json(),[]);
});
