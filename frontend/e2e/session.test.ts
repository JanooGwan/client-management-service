import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from './app.ts';

test('메모를 쓰다가 세션이 만료돼도 다시 로그인하면 이어서 저장한다', async t => {
  const { api, db, open, credentials } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  const page = await open('customer/' + id);
  await page.getByRole('button', { name: '상담 메모 추가' }).first().click();
  await page.getByLabel('상담 내용').fill('길게 쓴 가상 상담');
  await db.query('DELETE FROM sessions');
  // The background refresh notices the expired session without any click.
  await page.evaluate(() => window.dispatchEvent(new Event('meetly-alerts-updated')));
  const again = page.getByRole('dialog', { name: '다시 로그인' });
  await again.waitFor();
  await again.getByLabel('비밀번호', { exact: true }).fill('wrong-password');
  await again.getByRole('button', { name: '로그인', exact: true }).click();
  await again.getByRole('alert').waitFor();
  await again.getByLabel('비밀번호', { exact: true }).fill(credentials.password);
  await again.getByRole('button', { name: '로그인', exact: true }).click();
  await again.waitFor({ state: 'detached' });
  assert.equal(await page.getByLabel('상담 내용').inputValue(), '길게 쓴 가상 상담');
  await page.getByRole('button', { name: '저장' }).click();
  await page.getByText('저장했습니다.').waitFor();
  assert.equal((await db.query('SELECT body FROM notes')).rows[0].body, '길게 쓴 가상 상담');
});

test('만료된 화면에서 다른 계정을 쓰려면 로그인 화면으로 나간다', async t => {
  const { db, open } = await start(t);
  const page = await open('customers');
  await db.query('DELETE FROM sessions');
  await page.evaluate(() => window.dispatchEvent(new Event('meetly-alerts-updated')));
  await page.getByRole('button', { name: '로그인 화면으로' }).click();
  await page.getByRole('heading', { name: '로그인', exact: true }).waitFor();
  assert.equal(await page.getByRole('navigation', { name: '주 메뉴' }).count(), 0);
});

test('서버에 연결되지 않아도 로그아웃하면 기기에서 고객 화면이 사라진다', async t => {
  const { open } = await start(t);
  const page = await open('customers');
  await page.route('**/auth/logout', route => route.abort());
  await page.getByRole('button', { name: '로그아웃' }).click();
  await page.getByRole('heading', { name: '로그인', exact: true }).waitFor();
  await page.getByText('서버에는 로그인이 남아 있을 수 있어요').waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('folio-session')), null);
});

test('만료된 뒤 열지 못한 화면은 다시 로그인하면 바로 불러온다', async t => {
  const { api, db, open, credentials } = await start(t);
  await api('POST', 'customers', { name: '가상 고객' });
  const page = await open('home');
  await db.query('DELETE FROM sessions');
  await page.evaluate(() => { location.hash = 'customers'; });
  const again = page.getByRole('dialog', { name: '다시 로그인' });
  await again.getByLabel('비밀번호', { exact: true }).fill(credentials.password);
  await again.getByRole('button', { name: '로그인', exact: true }).click();
  await page.getByRole('link', { name: '가상 고객' }).waitFor();
  assert.equal(await page.getByText('로그인이 필요합니다').count(), 0);
});
