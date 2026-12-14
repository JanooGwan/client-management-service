import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { HTTPMethods } from 'fastify';
import { existingAccount } from './account.ts';
import { sendCampaign } from '../src/dispatch.ts';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';

async function setup(t: TestContext) {
  assert.ok(process.env.TEST_DATABASE_URL);
  const schema = 'contacts_' + randomUUID().replaceAll('-', '');
  const admin = connect(process.env.TEST_DATABASE_URL);
  await admin.query('CREATE SCHEMA ' + schema);
  const db = connect(process.env.TEST_DATABASE_URL,'-c search_path='+schema);
  const sent: string[] = [];
  const app = await buildApp(db,{async send(m){ sent.push(m.to); return 'accepted'; }});
  t.after(async () => {
    await app.close();
    await db.end();
    await admin.query('DROP SCHEMA '+schema+' CASCADE');
    await admin.end();
  });
  await migrate(db);
  async function user(email: string) {
    const credentials = { email,password:'sample-pass' };
    const {id} = await existingAccount(db,credentials);
    const token = (await app.inject({method:'POST',url:'/auth/login',payload:credentials})).json().token;
    async function call(method: HTTPMethods,path: string,payload?:object,status=200) {
      const r = await app.inject({method,url:'/api/'+path,payload,headers:{authorization:'Bearer '+token}});
      assert.equal(r.statusCode,status,method+' '+path+' '+r.statusCode);
      return r.body ? r.json() : null;
    }
    const add = (name:string,phone:string) => call('POST','customers',{name,phone},201);
    return {id,call,add};
  }
  return {db,sent,a:await user('book@example.invalid'),b:await user('other@example.invalid')};
}

test('수첩별 그룹·태그와 일괄 지정, 교차 계정 차단, 필터와 내보내기', async t => {
  const {a,b} = await setup(t);
  const c = await a.add('가상 A','01000000001');
  const d = await a.add('가상 B','01000000002');
  const foreign = await b.add('가상 C','01000000003');
  const group = await a.call('POST','labels',{kind:'group',name:'친구'},201);
  const tag = await a.call('POST','labels',{kind:'tag',name:'갱신'},201);
  await a.call('POST','labels',{kind:'group',name:' 친구 '},409);
  assert.deepEqual(await b.call('GET','labels'),[]);
  const path = 'labels/'+group.id;
  const add = {add:true,ids:[c.id,d.id]};
  await b.call('PUT',path+'/members',{add:true,ids:[foreign.id]},404);
  await a.call('PUT',path+'/members',{add:true,ids:[c.id,foreign.id]},404);
  assert.deepEqual(await a.call('GET','customers?groupId='+group.id),[]);
  await a.call('PUT',path+'/members',add,204);
  await a.call('PUT',path+'/members',add,204);
  await a.call('PUT','labels/'+tag.id+'/members',{add:true,ids:[c.id]},204);
  const query = '?groupId='+group.id+'&tagId='+tag.id;
  assert.deepEqual((await a.call('GET','customers'+query)).map((x:{id:string})=>x.id),[c.id]);
  assert.equal((await a.call('GET','customers/export'+query)).length,1);
  assert.equal((await a.call('GET','customers/'+c.id+'/labels')).length,2);
  await b.call('GET','customers/'+c.id+'/labels',undefined,404);
  await b.call('DELETE',path,undefined,404);
  await a.call('PATCH',path,{name:'가족'},204);
  await a.call('PUT',path+'/members',{...add,add:false},204);
  assert.deepEqual(await a.call('GET','customers'+query),[]);
  await a.call('DELETE',path,undefined,204);
  assert.equal((await a.call('GET','customers')).length,2);
});

test('연락처 미리보기는 기존 번호만 반환하고 새 고객의 이메일과 그룹만 저장한다', async t => {
  const {a,b} = await setup(t);
  await a.add('가상 A','+82 10 0000 0001');
  await b.add('가상 B','01000000002');
  const data = {contacts:[{name:'기존',phone:'01000000001'},{name:'신규',phone:'01000000002',email:'new@example.invalid'}]};
  assert.deepEqual(await a.call('POST','customers/import/check',{phones:data.contacts.map(c=>c.phone)}),['01000000001']);
  const group = await a.call('POST','labels',{kind:'group',name:'가족'},201);
  await b.call('POST','customers/import',{...data,groupId:group.id},404);
  assert.deepEqual(await a.call('POST','customers/import',{...data,groupId:group.id}),{added:1,skipped:1});
  const saved = await a.call('GET','customers?groupId='+group.id);
  assert.equal(saved.length,1);
  assert.equal(saved[0].email,'new@example.invalid');
  assert.equal((await a.call('GET','customers/'+saved[0].id+'/messaging')).consent.status,'unknown');
});

test('중복 병합은 같은 계정의 같은 번호 두 건만 합치며 수신 거부와 업무 기록을 보존한다', async t => {
  const {a,b,db} = await setup(t);
  const first = await a.add('가상 고객','01000000001');
  const second = await a.add('가상 중복','+82 10 0000 0001');
  const other = await a.add('동명이인','01000000002');
  const foreign = await b.add('다른 계정','01000000001');
  const candidates = () => a.call('GET','customers/duplicates');
  assert.deepEqual(await b.call('GET','customers/duplicates'),[]);
  const pair = async () => {
    const [{customers}] = await candidates();
    assert.equal(customers.length,2);
    const pick = (id:string) => ({id,revision:customers.find((c:{id:string})=>c.id===id).revision});
    return {keep:pick(first.id),remove:pick(second.id)};
  };
  const old = await pair();
  await a.call('PUT','customers/'+first.id+'/consent',{status:'consented',method:'가상 확인'});
  await a.call('PUT','customers/'+second.id+'/consent',{status:'opted_out',method:'가상 거부'});
  await a.call('POST','customers/merge',old,409);
  const updated = await pair();
  await a.call('POST','customers/merge',{...updated,remove:{...old.remove,id:foreign.id}},404);
  await a.call('POST','customers/merge',{...updated,remove:{...old.remove,id:other.id}},409);
  await a.call('POST','customers/merge',{...updated,remove:updated.keep},400);
  const ids = [a.id,second.id];
  await db.query("INSERT INTO notes(account_id,customer_id,body,consulted_at) VALUES ($1,$2,'메모',now())",ids);
  await db.query("INSERT INTO tasks(account_id,customer_id,title) VALUES ($1,$2,'할 일')",ids);
  await db.query("INSERT INTO events(account_id,customer_id,title,starts_at,ends_at) VALUES ($1,$2,'일정',now(),now())",ids);
  await db.query("INSERT INTO customer_contracts(account_id,customer_id,product) VALUES ($1,$2,'상품')",ids);
  const tag = await a.call('POST','labels',{kind:'tag',name:'확인'},201);
  await a.call('PUT','labels/'+tag.id+'/members',{ids:[first.id,second.id],add:true},204);
  const campaign = await db.query(`INSERT INTO message_campaigns(account_id,request_id,payload_hash,purpose,source)
    VALUES ($1,$2,'test','notice','monthly') RETURNING id`, [a.id,randomUUID()]);
  const campaignId = campaign.rows[0].id;
  await db.query(`INSERT INTO message_attempts(campaign_id,ordinal,outcome,recipient_ids)
    VALUES ($1,1,'accepted',$2)`,[campaignId,[first.id,second.id]]);
  await a.call('POST','customers/merge',await pair(),204);
  const history = await db.query('SELECT recipient_ids FROM message_attempts WHERE campaign_id=$1',[campaignId]);
  assert.deepEqual(history.rows[0].recipient_ids,[first.id]);
  for (const table of ['notes','tasks','events','customer_contracts','customer_labels']) {
    assert.equal((await db.query('SELECT * FROM '+table+' WHERE account_id=$1 AND customer_id=$2',[a.id,first.id])).rowCount,1);
  }
  assert.deepEqual(await candidates(),[]);
  const {consent} = await a.call('GET','customers/'+first.id+'/messaging');
  assert.equal(consent.status,'opted_out');
  assert.equal(consent.method,'가상 거부');
  await a.call('GET','customers/'+second.id,undefined,404);
  assert.deepEqual(await b.call('GET','customers/'+foreign.id),foreign);
});

test('그룹 연습과 직접 발송은 계약·동의를 확인하고 그룹 밖의 같은 번호 수신 거부도 적용한다', async t => {
  const {a,b,db,sent} = await setup(t);
  const group = await a.call('POST','labels',{kind:'group',name:'이번 달'},201);
  const foreign = await b.call('POST','labels',{kind:'group',name:'이번 달'},201);
  const ids = [];
  for (let i=1;i<=4;i++) {
    const c = await a.add('가상 '+i,'0100000000'+i);
    ids.push(c.id);
    if (i!==3) await a.call('POST','customers/'+c.id+'/contracts',{product:'가상'},201);
    if (i!==2) await a.call('PUT','customers/'+c.id+'/consent',{status:'consented',method:'확인'});
  }
  await a.call('PUT','labels/'+group.id+'/members',{ids:ids.slice(0,3),add:true},204);
  const audience = {purpose:'promotion',groupId:group.id};
  const preview = (args:object) => a.call('POST','messaging/preview',args);
  assert.deepEqual(await preview(audience),{count:1});
  assert.deepEqual(await preview({...audience,groupId:foreign.id}),{count:0});
  const practice = await a.call('POST','messaging/practice',{...audience,source:'book'});
  assert.equal(practice.count,1);
  assert.deepEqual(practice.customers.map((c:{reason:string})=>c.reason),[null,'광고 수신 동의 미확인','유지 중인 계약 없음']);
  const blocked = await a.add('다른 고객','01000000001');
  await a.call('PUT','customers/'+blocked.id+'/consent',{status:'opted_out',method:'거부'});
  assert.deepEqual(await preview(audience),{count:0});
  await db.query("INSERT INTO messaging_senders(account_id,number) VALUES ($1,'01000000009')",[a.id]);
  const message = {purpose:'notice',groupId:group.id,body:'가상 안내',requestId:randomUUID()};
  const send = (body:object,status=200) => a.call('POST','messaging/send',body,status);
  assert.equal((await send(message)).accepted,2);
  await a.call('DELETE','labels/'+group.id,undefined,204);
  assert.equal((await send(message)).groupName,'이번 달');
  assert.equal((await a.call('GET','messaging/history'))[0].groupName,'이번 달');
  await send({...message,groupId:foreign.id},409);
  await send({...message,groupId:foreign.id,requestId:randomUUID()},409);
  assert.deepEqual(sent,['01000000001','01000000002']);
});

test('발송 도중 그룹에서 빠진 번호는 다음 접수 직전에 제외한다', async t => {
  const {a,db} = await setup(t);
  const group = await a.call('POST','labels',{kind:'group',name:'알림'},201);
  const ids:string[] = [];
  for (const phone of ['01000000001','01000000002']) {
    const c = await a.add('가상',phone);
    ids.push(c.id);
    await a.call('POST','customers/'+c.id+'/contracts',{product:'예시'},201);
  }
  const path = 'labels/'+group.id+'/members';
  await a.call('PUT',path,{ids,add:true},204);
  await db.query("INSERT INTO messaging_senders(account_id,number) VALUES ($1,'01000000009')",[a.id]);
  const sent:string[] = [];
  const result = await sendCampaign(db,a.id,{
    purpose:'notice',groupId:group.id,body:'{고객명}님 안내',requestId:randomUUID()
  },'manual',{async send(message) {
    sent.push(message.to);
    await a.call('PUT',path,{ids:[ids[1]],add:false},204);
    return 'accepted';
  }});
  assert.equal(result.skipped,1);
  assert.deepEqual(sent,['01000000001']);
});

for (const operation of ['consent','delete']) {
  test('다른 화면에서 고객을 병합하면 이전 확인 화면으로 변경할 수 없다 · '+operation, async t => {
    const {a,b} = await setup(t);
    const first = await a.add('가상 유지','01000000001');
    const second = await a.add('가상 중복','01000000001');
    const path = 'customers/'+first.id;
    const accepted = {status:'consented',method:'가상 확인',expectedPhone:first.phone};
    await a.call('PUT',path+'/consent',accepted);
    await a.call('PUT','customers/'+second.id+'/consent',{status:'opted_out',method:'가상 거부'});
    await a.call('POST','customers/'+second.id+'/contracts',{product:'가상 계약'},201);
    const [{customers}] = await a.call('GET','customers/duplicates');
    const pick = (id:string) => ({id,revision:customers.find((c:{id:string})=>c.id===id).revision});
    const preview = operation === 'delete' ? '/deletion-preview' : '/messaging';
    const before = await a.call('GET',path+preview);
    await a.call('POST','customers/merge',{keep:pick(first.id),remove:pick(second.id)},204);

    const change = (user:typeof a,version:string|null,status:number) => {
      const query = version ? '?mergeVersion='+version : '';
      return operation === 'delete'
        ? user.call('DELETE',path+query,undefined,status)
        : user.call('PUT',path+'/consent'+query,accepted,status);
    };
    await change(a,before.mergeVersion,409);
    const saved = await a.call('GET',path+'/messaging');
    assert.equal(saved.consent.status,'opted_out');
    assert.equal(saved.contracts.length,1);
    const fresh = await a.call('GET',path+preview);
    assert.ok(fresh.mergeVersion);
    await change(b,fresh.mergeVersion,404);
    await change(a,randomUUID(),409);
    await change(a,fresh.mergeVersion,operation === 'delete' ? 204 : 200);
  });
}
