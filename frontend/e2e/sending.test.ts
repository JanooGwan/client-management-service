import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existingAccount } from '../../backend/test/account.ts';
import { start } from './app.ts';

test('발송 응답이 끊겨도 같은 발송의 진행 상황을 이어서 보여 주고 다시 보내지 않는다', async t => {
  const { db, api, open, sent, account } = await start(t);
  await db.query('INSERT INTO messaging_senders(account_id,number) VALUES ($1,$2)', [account, '01000009001']);
  for (const phone of ['01000000001', '01000000002']) {
    const { id } = await api('POST', 'customers', { name: '가상 고객', phone });
    await api('POST', `customers/${id}/contracts`, { product: '가상 상품' });
  }
  const page = await open('messages');
  let posts = 0, looks = 0;
  const requests = new Set<string>();
  await page.route('**/api/messaging/send', async route => {
    posts++;
    requests.add(route.request().postDataJSON().requestId);
    const response = await route.fetch();
    if (posts === 1) return route.abort('connectionreset');
    // The server is shutting down with the second recipient still waiting.
    return route.fulfill({ json: { ...await response.json(), accepted: 1, pending: 1 } });
  });
  await page.route('**/api/messaging/send/*', route => {
    looks++;
    if (looks === 1) return route.abort('connectionrefused');
    if (looks === 2) return route.fulfill({ status: 502, body: 'Bad Gateway' });
    return route.fallback();
  });
  await page.getByRole('textbox', { name: '문자 내용' }).fill('가상 안내');
  await page.getByRole('button', { name: '발송 대상 확인' }).click();
  const send = page.getByRole('button', { name: '지금 발송' });
  await send.click();
  await page.getByText('연결할 수 없습니다. 네트워크를 확인하세요.').waitFor();
  await send.click();
  await page.getByText('2건 중 1건을 처리했어요.').waitFor();
  await page.getByText('대상 2 · 접수 2').waitFor();
  assert.equal(requests.size, 1);
  assert.deepEqual([posts, looks], [2, 3]);
  assert.deepEqual(sent.toSorted(), ['01000000001', '01000000002']);
  assert.equal(await page.getByRole('textbox', { name: '문자 내용' }).inputValue(), '');
});

test('발송을 기다리다 다른 계정으로 로그인하면 그 계정으로 아무것도 보내지 않는다', async t => {
  const { db, api, open, login, sent, account, credentials } = await start(t);
  await db.query('INSERT INTO messaging_senders(account_id,number) VALUES ($1,$2)', [account, '01000009001']);
  const { id } = await api('POST', 'customers', { name: '가상 고객', phone: '01000000001' });
  await api('POST', `customers/${id}/contracts`, { product: '가상 상품' });
  const other = { ...credentials, email: 'other@example.invalid' };
  await existingAccount(db, other);
  const page = await open('messages');
  let answer!: () => void;
  const answered = new Promise<void>(resolve => { answer = resolve; });
  await page.route('**/api/messaging/send', async route => {
    const response = await route.fetch();
    await answered;
    return route.fulfill({ json: { ...await response.json(), accepted: 0, pending: 1 } });
  });
  await page.getByRole('textbox', { name: '문자 내용' }).fill('가상 안내');
  await page.getByRole('button', { name: '발송 대상 확인' }).click();
  await page.getByRole('button', { name: '지금 발송' }).click();
  await page.getByText('발송 중…').waitFor();
  // The message screen goes away while its request is still open.
  await page.evaluate(() => { location.hash = 'home'; });
  await page.getByRole('button', { name: '로그아웃' }).click();
  await login(page, other);
  const asked: string[] = [];
  page.on('request', request => { if (request.url().includes('/messaging/send')) asked.push(request.method()); });
  answer();
  await page.waitForTimeout(3000);
  assert.deepEqual(asked, []);
  assert.equal(sent.length, 1);
});

test('전에 수신거부한 번호를 다시 등록하면 동의 화면에서 알려 준다', async t => {
  const { api, open } = await start(t);
  const phone = '01000000001';
  const first = await api('POST', 'customers', { name: '가상 고객', phone });
  const { version } = await api('GET', `customers/${first.id}/messaging`);
  await api('PUT', `customers/${first.id}/consent?version=${version}`, { status: 'opted_out', method: '가상 전화' });
  const preview = await api('GET', `customers/${first.id}/deletion-preview`);
  await api('DELETE', `customers/${first.id}?version=${preview.version}`);
  const { id } = await api('POST', 'customers', { name: '가상 고객', phone });
  const page = await open('customer/' + id);
  await page.getByRole('button', { name: '계약·수신 동의' }).click();
  const warning = page.getByText('광고 수신을 거부한 기록이 있는 번호예요.');
  await warning.waitFor();
  await page.getByRole('button', { name: '동의 기록' }).click();
  await page.getByLabel('광고성 문자 수신 상태').selectOption('consented');
  await page.getByLabel('확인 방법').fill('가상 서면');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await page.getByText('수신 상태를 저장했습니다.').waitFor();
  await warning.waitFor({ state: 'detached' });
});
