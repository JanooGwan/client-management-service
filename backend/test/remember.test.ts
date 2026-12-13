import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';

test('기기별 로그인 유지, 갱신 경합과 만료, 로그아웃', async t => {
  assert.ok(process.env.TEST_DATABASE_URL);
  const schema = 'remember_' + randomUUID().replaceAll('-', '');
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
  const credentials = { email: 'test@example.invalid', password: 'synthetic-only' };
  await app.inject({method:'POST',url:'/auth/register',payload:credentials});
  const login = (remember: boolean) => app.inject({method:'POST',url:'/auth/login',payload:{...credentials,remember}});
  const renew = (cookie: string, id = 'restore') => app.inject({method:'POST',url:'/auth/refresh',
    headers:{cookie,'x-meetly-refresh':id}});
  const read = (token: string) => app.inject({url:'/api/customers', headers:{authorization:'Bearer '+token}});
  assert.equal((await login(false)).cookies[0].value, '');
  const first = await login(true);
  const initial = first.cookies[0];
  assert.ok(initial.httpOnly && initial.secure && initial.sameSite === 'Strict');
  const cookie = initial.name + '=' + initial.value;
  assert.equal((await app.inject({method:'POST',url:'/auth/refresh',headers:{cookie}})).statusCode,401);
  assert.equal((await renew(cookie,randomUUID())).statusCode,401);
  const results = await Promise.all([renew(cookie),renew(cookie,first.json().loginId)]);
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200,401]);
  const next = results.find(r => r.statusCode === 200)!;
  assert.notEqual(next.cookies[0].value,initial.value);
  assert.equal((await renew(cookie)).statusCode,401);
  assert.equal((await read(next.json().token)).statusCode,200);
  const updated = initial.name + '=' + next.cookies[0].value;
  const second = await login(true);
  const logout = await app.inject({method:'POST',url:'/auth/logout',headers:{cookie:updated,authorization:'Bearer '+first.json().token}});
  assert.equal(logout.statusCode,204);
  assert.equal((await renew(updated)).statusCode,401);
  assert.equal((await read(next.json().token)).statusCode,401);
  assert.equal((await read(second.json().token)).statusCode,200);
  await db.query("UPDATE remembered_logins SET expires_at=now()-interval '1 second'");
  assert.equal((await renew(initial.name+'='+second.cookies[0].value)).statusCode,401);
});
