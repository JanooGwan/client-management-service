import { existingAccount } from './account.ts';
import assert from 'node:assert/strict';
import { digest } from '../src/remember.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { HTTPMethods } from 'fastify';
import { buildApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';

test('고객별 계약, 수신 동의, 선택 연락처 가져오기', async t => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, '테스트용 PostgreSQL의 TEST_DATABASE_URL이 필요합니다.');
  const schema = 'crm_test_' + randomUUID().replaceAll('-', '');
  const admin = connect(url);
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = connect(url, '-c search_path=' + schema);
  const app = await buildApp(pool);
  t.after(async () => {
    await app.close();
    await pool.end();
    try {
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    } finally {
      await admin.end();
    }
  });

  async function request(method: HTTPMethods, url: string, expected: number, token?: string, payload?: object) {
    const result = await app.inject({
      method, url, headers: token ? { authorization: 'Bearer ' + token } : {}, payload
    });
    assert.equal(result.statusCode, expected, method + ' ' + url + ' ' + result.body);
    return result.body ? result.json() : undefined;
  }
  async function account(email: string): Promise<string> {
    const credentials = { email, password: 'synthetic-test-password' };
    // Seed a version 001 session before the current login schema exists.
    const { id } = await existingAccount(pool, credentials);
    const token = randomBytes(32).toString('hex');
    await pool.query("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES ($1,$2,now()+interval '1 day')",
      [digest(token),id]);
    return token;
  }

  // Upgrade a populated database created by the previous single-migration runner.
  await pool.query(await readFile(new URL('../migrations/001-initial.sql', import.meta.url), 'utf8'));
  await pool.query('CREATE TABLE schema_migrations (version integer PRIMARY KEY)');
  await pool.query('INSERT INTO schema_migrations VALUES (1)');
  const owner = await account('contract-owner@example.invalid');
  const other = await account('contract-other@example.invalid');
  const base = '/api/customers';
  // The API only serves migrated databases, so the older row is written directly.
  const { rows: [existing] } = await pool.query(`INSERT INTO customers(account_id,name,phone)
    SELECT account_id,'가상 기존','+82 10-0000-0000' FROM sessions WHERE token_hash=$1 RETURNING id`, [digest(owner)]);
  await Promise.all([migrate(pool), migrate(pool)]);
  const path = base + '/' + existing.id;
  async function consentUrl(customer: string) {
    const { version } = await request('GET', customer + '/messaging', 200, owner);
    return customer + '/consent?version=' + version;
  }
  const unknown = { status: 'unknown', method: null, confirmed_at: null };

  await t.test('기존 고객의 초기값과 동의·철회·미확인 기록', async () => {
    const { version, ...settings } = await request('GET', path + '/messaging', 200, owner);
    assert.ok(version);
    assert.deepEqual(settings, { blocked: false, contracts: [], consent: unknown });
    const consentPath = () => consentUrl(path);
    const consent = { status: 'consented', method: '가상 신청서' };
    await request('PUT', await consentPath(), 400, owner, { status: 'consented', method: '   ' });
    await request('PUT', await consentPath(), 400, owner, { ...consent, confirmed_at: '2000-01-01' });
    await request('PUT', await consentPath(), 400, owner, { status: 'opted_out' });
    const saved = await request('PUT', await consentPath(), 200, owner, consent);
    assert.equal(saved.status, consent.status);
    assert.equal(saved.method, consent.method);
    assert.ok(Number.isFinite(Date.parse(saved.confirmed_at)));
    assert.deepEqual(await request('PUT', await consentPath(), 200, owner, consent), saved);
    assert.deepEqual((await request('GET', path + '/messaging', 200, owner)).consent, saved);
    const optOut = await request('PUT', await consentPath(), 200, owner, { status: 'opted_out', method: '가상 철회 확인' });
    assert.equal(optOut.status, 'opted_out');
    assert.deepEqual(await request('PUT', await consentPath(), 200, owner, { status: 'unknown' }), unknown);
  });

  await t.test('번호 변경에 따른 동의 초기화 및 이전 번호에서 열린 화면의 저장 차단', async () => {
    const name = '가상 번호 변경';
    const customer = await request('POST', base, 201, owner, { name });
    const detail = base + '/' + customer.id;
    const consentPath = () => consentUrl(detail);
    const consent = { status: 'consented', method: '가상 확인' };
    const mobile = '010-0000-0091';
    const formatted = '+82 10 0000 0091';
    const changePhone = async (phone: string | null) => {
      const { version } = await request('GET', detail, 200, owner);
      return request('PUT', detail + '?version=' + version, 200, owner, { name, phone });
    };
    const currentConsent = async () => (await request('GET', detail + '/messaging', 200, owner)).consent;

    await request('PUT', await consentPath(), 200, owner, { ...consent, expectedPhone: null });
    await changePhone(mobile);
    assert.deepEqual(await currentConsent(), unknown);
    await request('PUT', await consentPath(), 409, owner, { ...consent, expectedPhone: null });
    const saved = await request('PUT', await consentPath(), 200, owner, { ...consent, expectedPhone: mobile });
    await changePhone(formatted);
    assert.deepEqual(await currentConsent(), saved);
    assert.deepEqual(await request('PUT', await consentPath(), 200, owner, { ...consent, expectedPhone: mobile }), saved);

    const stale = app.inject({
      method: 'PUT', url: await consentPath(), headers: { authorization: 'Bearer ' + owner },
      payload: { ...consent, expectedPhone: formatted }
    });
    const [staleResponse] = await Promise.all([stale, changePhone('010-0000-0092')]);
    assert.ok([200, 409].includes(staleResponse.statusCode));
    assert.deepEqual(await currentConsent(), unknown);
    await request('PUT', await consentPath(), 409, owner, { ...consent, expectedPhone: mobile });
    await request('PUT', await consentPath(), 404, other, { ...consent, expectedPhone: mobile });

    await changePhone('02-000-0091');
    await request('PUT', await consentPath(), 200, owner, { ...consent, expectedPhone: '020000091' });
    await changePhone(mobile);
    assert.deepEqual(await currentConsent(), unknown);
    await request('PUT', await consentPath(), 200, owner, { ...consent, expectedPhone: mobile });
    await changePhone(null);
    assert.deepEqual(await currentConsent(), unknown);
  });

  await t.test('여러 계약의 상태 및 계정·고객 소유권 확인', async () => {
    const contracts = path + '/contracts';
    const first = await request('POST', contracts, 201, owner, { product: ' 가상 상품 A ' });
    const second = await request('POST', contracts, 201, owner, { product: '가상 상품 B' });
    assert.equal(first.product, '가상 상품 A');
    assert.equal(first.status, 'active');
    const cancelled = await request('PATCH', contracts + '/' + first.id, 200, owner, { status: 'cancelled' });
    assert.deepEqual(cancelled, { ...first, status: 'cancelled' });
    const state = await request('GET', path + '/messaging', 200, owner);
    assert.deepEqual(state.contracts, [cancelled, second]);

    const foreign = await request('POST', base, 201, other, { name: '가상 별도 고객' });
    await request('GET', path + '/messaging', 401);
    await request('GET', path + '/messaging', 404, other);
    await request('PUT', path + '/consent', 404, other, { status: 'opted_out', method: '가상 확인' });
    await request('POST', contracts, 404, other, { product: '가상 상품 C' });
    await request('PATCH', contracts + '/' + first.id, 404, other, { status: 'active' });
    await request('PATCH', base + '/' + foreign.id + '/contracts/' + first.id, 404, other, { status: 'active' });
    await request('PATCH', contracts + '/' + first.id, 400, owner, { status: 'unknown' });
    await request('POST', contracts, 400, owner, { product: '   ' });
    assert.deepEqual(await request('GET', path + '/messaging', 200, owner), state);
  });

  await t.test('계약 만료일은 선택 입력이며 상태 변경과 독립적으로 수정하고 지울 수 있다', async () => {
    const contracts = path + '/contracts';
    const product = '만료일 확인용';
    await request('POST', contracts, 400, owner, { product, expiresOn: '2027-02-29' });
    const created = await request('POST', contracts, 201, owner, { product, expiresOn: '2028-02-29' });
    assert.equal(created.expiresOn, '2028-02-29');
    const target = contracts + '/' + created.id;
    await request('PATCH', target, 404, other, { expiresOn: null });
    await request('PATCH', target, 400, owner, {});
    assert.equal((await request('PATCH', target, 200, owner, { status: 'cancelled' })).expiresOn, '2028-02-29');
    const edited = await request('PATCH', target, 200, owner, { expiresOn: '2027-01-01' });
    assert.equal(edited.status, 'cancelled');
    assert.equal(edited.expiresOn, '2027-01-01');
    assert.equal((await request('PATCH', target, 200, owner, { expiresOn: null })).expiresOn, null);
  });

  await t.test('번호 정규화, 중복 제외, 기존 고객 보존, 계정별 가져오기', async () => {
    const beforeImport = await request('GET', path, 200, owner);
    const importPath = base + '/import';
    const selected = { contacts: [
      { name: '가상 동명이인', phone: '010-0000-0000' },
      { name: '가상 선택', phone: '(010) 0000.0001' },
      { name: '가상 반복', phone: '0082 10 0000 0001' },
      { name: '가상 유선', phone: '02-000-0000' }
    ] };
    await request('POST', importPath, 401, undefined, selected);
    assert.deepEqual(await request('POST', importPath, 200, owner, selected), { added: 1, skipped: 3 });
    assert.deepEqual(await request('POST', importPath, 200, owner, selected), { added: 0, skipped: 4 });
    assert.deepEqual(await request('POST', importPath, 200, other, selected), { added: 2, skipped: 2 });
    assert.deepEqual(await request('GET', path, 200, owner), beforeImport);
    const imported = await request('GET', base + '?q=01000000001', 200, owner);
    assert.equal(imported.length, 1);
    assert.equal(imported[0].name, '가상 선택');
    assert.equal(imported[0].phone, '01000000001');
    assert.deepEqual((await request('GET', base + '/' + imported[0].id + '/messaging', 200, owner)).consent, unknown);

    const batch = { contacts: [{ name: '가상 동시', phone: '+82 (0)10 0000 0002' }] };
    const results = await Promise.all([
      request('POST', importPath, 200, owner, batch),
      request('POST', importPath, 200, owner, batch)
    ]);
    assert.deepEqual(results.sort((a, b) => a.added - b.added), [{ added: 0, skipped: 1 }, { added: 1, skipped: 0 }]);
    const invalid = { contacts: [{ name: '가상 검증', phone: '01000000003' }, { name: '', phone: '01000000004' }] };
    await request('POST', importPath, 400, owner, invalid);
    assert.deepEqual(await request('GET', base + '?q=01000000003', 200, owner), []);
    await request('POST', importPath, 400, owner, { ...batch, account_id: randomUUID() });
  });

  await t.test('긴 한글 이름이 있는 연락처 200개 가져오기', async () => {
    const contacts = Array.from({ length: 200 }, (_, i) => ({
      name: '가'.repeat(110), phone: '0100001' + String(i).padStart(4, '0')
    }));
    assert.ok(Buffer.byteLength(JSON.stringify({ contacts })) > 65536);
    assert.deepEqual(await request('POST', base + '/import', 200, owner, { contacts }), { added: 200, skipped: 0 });
  });

  await t.test('계약 명단 대조와 선택 반영, 중복·다른 계정·오래된 미리보기 차단', async () => {
    const endpoint = base + '/reconcile';
    const row = { name: '가상 대조', phone: '010-0000-7791', product: '상품 가', status: 'active' };
    const rows = [row, { ...row, product: '상품 나' }, { ...row, phone: '02-000-0000' },
      { ...row, phone: '01000007792', name: '가상 선택 해제' }];
    const compare = (rows: object[], token = owner) => request('POST', endpoint, 200, token, { rows });
    await request('POST', endpoint, 401, undefined, { rows });
    await request('POST', endpoint, 400, owner, { rows, accountId: 'other' });
    const first = await compare(rows);
    assert.deepEqual(first.results.map((r: {action:string}) => r.action), ['new','new','blocked','new']);
    const apply = { rows, revision: first.revision, selected: [0,1] };
    await request('POST', endpoint, 400, owner, { ...apply, selected:[0,2] });
    await request('POST', endpoint, 409, other, apply);
    const lookup = async (token = owner) => request('GET', base + '?q=0100000779', 200, token);
    assert.deepEqual(await lookup(), []);
    assert.deepEqual(await request('POST', endpoint, 200, owner, apply), { added: 1, contracts: 2, updated: 0 });
    await request('POST', endpoint, 409, owner, apply);
    assert.deepEqual(await lookup(other), []);
    const customers = await lookup();
    assert.equal(customers.length, 1);
    const customerPath = base + '/' + customers[0].id;
    const info = () => request('GET', customerPath + '/messaging', 200, owner);
    assert.deepEqual((await info()).consent, unknown);
    assert.equal((await compare([row])).results[0].action, 'same');
    assert.equal((await compare([{ ...row, name: '다른 이름' }])).results[0].action, 'blocked');
    assert.equal((await compare([row, { ...row, phone: '+82 10 0000 7791' }])).results[0].action, 'blocked');
    const changed = [{ ...row, status: 'cancelled' }];
    const diff = await compare(changed);
    assert.equal(diff.results[0].action, 'change');
    await request('POST', endpoint, 200, owner, { rows: changed, revision: diff.revision, selected: [0] });
    assert.deepEqual((await info()).contracts.map((c: {status:string}) => c.status), ['cancelled','active']);
    await request('POST', customerPath + '/contracts', 201, owner, { product: row.product });
    assert.equal((await compare([row])).results[0].action, 'blocked');
  });

  const preview = await request('GET', path + '/deletion-preview', 200, owner);
  await request('DELETE', path + '?version=' + preview.version, 204, owner);
  assert.equal((await pool.query('SELECT id FROM customer_contracts WHERE customer_id=$1', [existing.id])).rowCount, 0);
});
