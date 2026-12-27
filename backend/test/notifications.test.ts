import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, {type TestContext} from 'node:test';
import type {HTTPMethods} from 'fastify';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import { existingAccount } from './account.ts';

async function setup(t: TestContext) {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url);
  const schema = 'alerts_' + randomUUID().replaceAll('-', '');
  const admin = connect(url);
  await admin.query('CREATE SCHEMA ' + schema);
  const db = connect(url, '-c search_path=' + schema);
  let at = '2026-12-14T00:00:00+09:00';
  const app = await buildApp(db, null, () => new Date(at));
  t.after(async () => {
    await app.close();
    await db.end();
    try { await admin.query('DROP SCHEMA ' + schema + ' CASCADE'); }
    finally { await admin.end(); }
  });
  await migrate(db);
  async function book(email: string) {
    const credentials = {email, password:'synthetic-example'};
    await existingAccount(db, credentials);
    const login = await app.inject({method:'POST',url:'/auth/login',payload:credentials});
    const headers = { authorization: 'Bearer ' + login.json().token };
    async function request(method: HTTPMethods, path: string, payload?: object, status=200) {
      const r = await app.inject({method,url:'/api/'+path,headers,payload});
      assert.equal(r.statusCode,status,method+' '+path+' '+r.statusCode);
      return r.body ? r.json() : null;
    }
    const customer = await request('POST','customers',{name:'가상 고객',phone:'01000000001'},201);
    return {
      request, path:'customers/'+customer.id,
      inbox: () => request('GET','notifications'),
      mark: (keys:string[], read=true, status=204) => request('PUT','notifications/read',{keys,read},status)
    };
  }
  return {book, setTime: (when:string) => { at = when; }};
}

test('한국 날짜 기준으로 유지 중인 계약만 만료 30일 전부터 표시하고 날짜 변경을 반영한다', async t => {
  const {book,setTime} = await setup(t);
  const a = await book('contract@example.invalid');
  const path = a.path + '/contracts';
  const add = (expiresOn?: string) => a.request('POST',path,{product:'가상 계약',expiresOn},201);
  await add();
  const contract = await add('2027-01-13');
  const stopped = await add('2026-12-15');
  await a.request('PATCH',path+'/'+stopped.id,{status:'cancelled'});
  setTime('2026-12-13T23:59:59+09:00');
  assert.equal((await a.inbox()).items.length,0);
  setTime('2026-12-14T00:00:00+09:00');
  const {items} = await a.inbox();
  assert.equal(items.length,1);
  assert.equal(items[0].kind,'contract');
  assert.equal(items[0].days,30);
  await a.mark([items[0].key]);
  setTime('2027-01-13T12:00:00+09:00');
  assert.equal((await a.inbox()).items[0].days,0);
  setTime('2027-01-14T00:00:00+09:00');
  assert.equal((await a.inbox()).items[0].days,-1);
  assert.equal((await a.request('GET',a.path+'/messaging')).contracts.find((c:{id:string})=>c.id===contract.id).status,'active');
  await a.request('PATCH',path+'/'+contract.id,{expiresOn:'2027-02-01'});
  assert.equal((await a.inbox()).unread,1);
  await a.request('PATCH',path+'/'+contract.id,{expiresOn:null});
  assert.deepEqual((await a.inbox()).items,[]);
});

test('일정과 읽음 상태를 계정별로 격리하고 일정 수정과 삭제, 경과 시간에 따라 갱신한다', async t => {
  const {book,setTime} = await setup(t);
  const a = await book('event@example.invalid');
  const b = await book('other@example.invalid');
  const event = {title:'상담 예정',starts_at:'2026-12-15T00:00:00+09:00',ends_at:'2026-12-15T01:00:00+09:00'};
  const e = await a.request('POST',a.path+'/events',event,201);
  const own = await b.request('POST',b.path+'/events',event,201);
  setTime('2026-12-13T23:59:59+09:00');
  assert.equal((await a.inbox()).unread,0);
  setTime('2026-12-14T00:00:00+09:00');
  const [item] = (await a.inbox()).items;
  const [other] = (await b.inbox()).items;
  assert.equal(item.id,e.id);
  assert.equal(other.id,own.id);
  assert.equal(JSON.stringify(item).includes('01000000001'),false);
  await b.mark([other.key,item.key],true,404);
  assert.equal((await b.inbox()).unread,1);
  await a.mark([item.key]);
  assert.equal((await a.inbox()).items[0].read,true);
  assert.equal((await a.request('GET','notifications?summary=true')).unread,0);
  await a.mark([item.key],false);
  assert.equal((await a.inbox()).unread,1);
  await a.mark([item.key]);
  const path = a.path+'/events/'+e.id;
  const {version} = await a.request('PUT',path+'?version='+e.version,{...event,title:'변경된 상담'});
  assert.equal((await a.inbox()).unread,1);
  await a.mark([item.key],true,404);
  setTime('2026-12-16T00:00:00+09:00');
  assert.equal((await a.inbox()).items[0].state,'past');
  await a.request('DELETE',path+'?version='+version,undefined,204);
  assert.equal((await a.inbox()).unread,0);
  setTime('2026-12-23T00:00:00+09:00');
  assert.equal((await b.inbox()).unread,0);
});

test('읽은 일정과 계약은 같은 내용을 다시 저장해도 읽음으로 남고 실제로 바꾼 항목만 다시 알린다', async t => {
  const {book} = await setup(t);
  const a = await book('retry@example.invalid');
  const b = await book('other@example.invalid');
  const event = {title:'가상 상담',starts_at:'2026-12-14T09:00:00+09:00',ends_at:'2026-12-14T10:00:00+09:00'};
  const contract = {product:'가상 계약',expiresOn:'2026-12-20'};
  const events = '/events?id=' + randomUUID();
  const contracts = '/contracts?id=' + randomUUID();
  const e = await a.request('POST',a.path+events,event,201);
  const c = await a.request('POST',a.path+contracts,contract,201);
  const keys = (await a.inbox()).items.map((item:{key:string}) => item.key);
  assert.equal(keys.length,2);
  await a.mark(keys);
  const read = await a.inbox();
  assert.equal(read.unread,0);

  await b.request('POST',b.path+events,event,404);
  await b.request('POST',b.path+contracts,contract,404);
  await b.mark(keys,false,404);
  assert.deepEqual((await b.inbox()).items,[]);
  assert.deepEqual(await a.request('POST',a.path+events,event,201),e);
  assert.deepEqual(await a.request('POST',a.path+contracts,contract,201),c);
  assert.deepEqual(await a.inbox(),read);

  const editEvent = a.path+'/events/'+e.id+'?version='+e.version;
  const editContract = a.path+'/contracts/'+c.id;
  await a.request('PUT',editEvent,event);
  await a.request('PATCH',editContract,{expiresOn:contract.expiresOn});
  assert.deepEqual(await a.inbox(),read);
  await a.request('PUT',editEvent,{...event,title:'가상 일정 변경'});
  assert.equal((await a.inbox()).unread,1);
  await a.request('PATCH',editContract,{expiresOn:'2026-12-21'});
  assert.equal((await a.inbox()).unread,2);
  assert.deepEqual((await b.inbox()).items,[]);
});

test('월간 승인 대기, 보류와 지난달 확인을 구분하고 읽음 처리가 문자 승인을 대신하지 않는다', async t => {
  const {book,setTime} = await setup(t);
  const a = await book('monthly@example.invalid');
  const create = (name:string) => a.request('POST','monthly-schedules',{
    name,mode:'automatic',day:14,time:'09:00',purpose:'notice'
  },201);
  const one = await create('안내 A');
  const two = await create('안내 B');
  const initial = await a.inbox();
  assert.equal(initial.unread,2);
  assert.equal(initial.items[0].state,'awaiting_approval');
  await a.mark(initial.items.map((item:{key:string})=>item.key));
  assert.equal((await a.inbox()).unread,0);
  assert.equal((await a.request('GET','monthly-schedules'))[0].state,'awaiting_approval');
  await a.request('PUT','monthly-schedules/'+one.id+'/2026-12/approval',{body:'가상 문구'});
  assert.equal((await a.inbox()).items.length,1);
  setTime('2026-12-14T09:00:00+09:00');
  const pending = await a.inbox();
  assert.equal(pending.unread,1);
  assert.equal(pending.items[0].state,'held');
  assert.equal(pending.items[0].id,two.id);
  assert.equal(JSON.stringify(pending).includes('가상 문구'),false);
  await a.request('DELETE','monthly-schedules/'+one.id,undefined,204);
  setTime('2027-01-01T00:00:00+09:00');
  assert.ok((await a.inbox()).items.some((i:{month:string})=>i.month==='2026-12'));
  await a.request('POST','monthly-schedules/'+two.id+'/2026-12/dismiss',{},204);
  assert.ok((await a.inbox()).items.every((i:{month:string})=>i.month==='2027-01'));
});
