import { existingAccount } from './account.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import { runPush, type PushConfig } from '../src/push.ts';

test('월간 문자 알림은 로그인한 기기에만 전송하고 중복·해지·만료를 처리한다', async t => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url);
  const schema = 'crm_test_' + randomUUID().replaceAll('-', '');
  const admin = connect(url);
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = connect(url, '-c search_path=' + schema);
  const sent: string[] = [];
  let attempts = 0;
  const retryToken = randomUUID();
  const config: PushConfig = {
    key: randomBytes(32),
    async send(message) {
      if (message.token === retryToken && ++attempts === 1) throw new Error('temporary');
      if (message.token === invalid) throw Object.assign(new Error(), { code: 'messaging/registration-token-not-registered' });
      sent.push(JSON.stringify(message));
    }
  };
  const token = randomUUID(), invalid = randomUUID();
  const app = await buildApp(pool, null, undefined, config);
  t.after(async () => {
    await app.close();
    await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  await migrate(pool);
  const path = '/api/push/device';
  async function request(method: 'GET'|'POST'|'PUT'|'DELETE', url: string, status: number, key?: string, payload?: object) {
    const result = await app.inject({ method, url, headers: key ? { authorization: 'Bearer ' + key } : {}, payload });
    assert.equal(result.statusCode, status, method + ' ' + url);
    return result.body ? result.json() : null;
  }
  const accounts = [];
  for (const name of ['owner','other']) {
    const data = { email: name + '@example.invalid', password: 'fake-pass-12345' };
    const { id } = await existingAccount(pool, data);
    const login = await request('POST','/auth/login',200,undefined,data);
    accounts.push({ id, key: login.token });
  }
  const [a,b] = accounts;
  const demo = await request('POST','/api/demo',200,a.key);
  await request('PUT',path,401,undefined,{ token });
  await request('PUT',path,403,a.key + '.' + demo.id,{ token });
  await request('PUT',path,400,a.key,{ token, accountId: b.id });
  await request('PUT',path,204,a.key,{ token });
  assert.equal((await request('GET',path,200,b.key)).enabled, false);
  await request('DELETE',path,204,b.key);
  assert.equal((await request('GET',path,200,a.key)).enabled, true);
  const stored = (await pool.query('SELECT * FROM push_devices')).rows[0];
  assert.equal(stored.encrypted_token.includes(token), false);
  const schedule = (id:string, mode:string) => pool.query(`INSERT INTO monthly_schedules
    (account_id,name,day,send_time,mode,purpose,product,created_at)
    VALUES ($1,'가상 일정',15,'10:00',$2,'notice','가상 상품','2026-12-01T00:00:00+09:00')`,[id, mode]);
  await schedule(a.id,'automatic');
  await schedule(a.id,'reminder');
  await schedule(b.id,'reminder');
  const run = (day: number) => runPush(pool, config, new Date('2026-12-' + day + 'T10:00:00+09:00'));
  await run(13);
  assert.equal(sent.length, 0);
  await Promise.all([run(14),run(14)]);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /승인/);
  await run(15);
  await run(15);
  assert.equal(sent.length, 3);
  assert.ok(sent.some(s => s.includes('보류')));
  assert.ok(sent.some(s => s.includes('직접 발송')));
  assert.ok(sent.every(s => JSON.parse(s).token === token && !s.includes('가상')));
  await request('PUT',path,204,b.key,{ token });
  assert.equal((await request('GET',path,200,a.key)).enabled, false);
  await request('PUT',path,204,b.key,{ token: invalid });
  await run(15);
  assert.equal((await request('GET',path,200,b.key)).enabled, false);
  await request('PUT',path,204,b.key,{ token });
  await request('DELETE',path,204,b.key);
  await run(15);
  assert.equal(sent.length, 3);
  await request('PUT',path,204,a.key,{ token });
  await request('POST','/auth/logout',204,a.key);
  assert.equal((await pool.query('SELECT * FROM push_devices')).rowCount, 0);
  await request('PUT',path,204,b.key,{ token });
  await request('PUT',path,204,b.key,{ token: retryToken });
  await run(15);
  await run(15);
  assert.equal(attempts, 1);
  await pool.query('UPDATE push_deliveries SET retry_after=now()');
  await run(15);
  await run(15);
  assert.equal(attempts, 2);
  await request('DELETE',path,204,b.key);
  await request('PUT',path,204,b.key,{ token });
  await pool.query("UPDATE sessions SET expires_at=now()-interval '1 minute'");
  await run(15);
  assert.equal(sent.length, 4);
  assert.equal((await pool.query('SELECT * FROM push_devices')).rowCount, 0);

  await t.test('여러 기기에 알리는 도중 전체 로그아웃하면 남은 기기는 건너뛴다', async () => {
    let key = '';
    for (let i=0; i<2; i++) {
      const login = await request('POST','/auth/login',200,undefined,
        {email:'owner@example.invalid', password:'fake-pass-12345'});
      key = login.token;
      const registration = await app.inject({method:'PUT',url:path,remoteAddress:'192.0.2.'+(i+1),
        headers:{authorization:'Bearer '+key},payload:{token:randomUUID()}});
      assert.equal(registration.statusCode,204);
    }
    let calls = 0;
    await runPush(pool, {key:config.key, async send() {
      if (++calls === 1) await request('POST','/api/profile/logout',204,key,{id:'all'});
    }}, new Date('2026-12-15T10:00:00+09:00'));
    assert.equal((await pool.query('SELECT * FROM push_devices')).rowCount,0);
    assert.equal(calls,1);
  });
});
