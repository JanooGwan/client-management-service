import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { start } from './app.ts';

/** The server saves the first matching request, but its response never reaches the screen. */
async function loseFirstResponse(page: Page, path: RegExp) {
  let lost = false;
  await page.route(path, async route => {
    if (lost || route.request().method() !== 'POST') return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort('connectionreset');
  });
}

test('응답이 끊겨 저장을 다시 눌러도 고객, 메모, 계약, 월간 일정은 하나씩만 생긴다', async t => {
  const { api, open } = await start(t);
  const page = await open('customers');
  const save = page.getByRole('button', { name: '저장', exact: true });
  const failed = page.getByText('연결할 수 없습니다. 네트워크를 확인하세요.');
  async function saveTwice(path: RegExp, button = save) {
    await loseFirstResponse(page, path);
    await button.click();
    await failed.waitFor();
    await button.click();
    await failed.waitFor({ state: 'detached' });
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  }

  await page.getByRole('button', { name: '첫 고객 추가' }).click();
  await page.getByLabel('고객 이름').fill('가상 고객');
  await saveTwice(/\/api\/customers(\?|$)/);
  const customers = await api('GET', 'customers');
  assert.equal(customers.length, 1);

  await page.getByRole('link', { name: '가상 고객' }).click();
  await page.getByRole('button', { name: '상담 메모 추가' }).first().click();
  await page.getByLabel('상담 내용').fill('가상 메모');
  await saveTwice(/\/notes(\?|$)/);
  assert.equal((await api('GET', `customers/${customers[0].id}/notes`)).length, 1);

  await page.getByRole('button', { name: '계약·수신 동의' }).click();
  await page.getByRole('button', { name: '계약 추가' }).click();
  await page.getByLabel('계약 상품명').fill('가상 상품');
  await saveTwice(/\/contracts(\?|$)/);
  assert.equal((await api('GET', `customers/${customers[0].id}/messaging`)).contracts.length, 1);

  await page.evaluate(() => { location.hash = 'monthly'; });
  await page.getByRole('button', { name: /일정 추가/ }).first().click();
  await page.getByLabel('일정 이름').fill('가상 안내');
  await saveTwice(/\/monthly-schedules(\?|$)/, page.getByRole('dialog').getByRole('button', { name: '일정 추가' }));
  assert.equal((await api('GET', 'monthly-schedules')).length, 1);
});

test('서버가 응답하지 않으면 기다리기를 멈추고 다시 저장할 수 있다', async t => {
  const { api, open } = await start(t);
  const page = await open('customers');
  await page.getByRole('button', { name: '첫 고객 추가' }).click();
  await page.getByLabel('고객 이름').fill('가상 고객');
  let stalled = false;
  await page.route(/\/api\/customers(\?|$)/, route => {
    if (stalled || route.request().method() !== 'POST') return route.fallback();
    stalled = true;
  });
  await page.clock.install();
  const save = page.getByRole('button', { name: '저장', exact: true });
  await save.click();
  await page.getByText('처리 중…').waitFor();
  await page.clock.fastForward(21000);
  await page.getByText('서버 응답이 늦어지고 있어요. 잠시 후 다시 시도해 주세요.').waitFor();
  await save.click();
  await page.getByText('저장했습니다.').waitFor();
  assert.equal((await api('GET', 'customers')).length, 1);
});

test('응답이 끊긴 메모를 다른 곳에서 고쳤다면 다시 저장할 때 최신 내용을 먼저 보여 준다', async t => {
  const { api, db, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  const page = await open('customer/' + id);
  const save = page.getByRole('button', { name: '저장', exact: true });
  await page.getByRole('button', { name: '상담 메모 추가' }).first().click();
  await page.getByLabel('상담 내용').fill('처음 쓴 메모');
  await loseFirstResponse(page, /\/notes(\?|$)/);
  await save.click();
  await page.getByText('연결할 수 없습니다. 네트워크를 확인하세요.').waitFor();
  const [note] = await api('GET', `customers/${id}/notes`);
  await api('PUT', `customers/${id}/notes/${note.id}?version=${note.version}`, { body: '휴대폰에서 덧붙인 메모', consulted_at: note.consulted_at });
  await save.click();
  await page.getByRole('heading', { name: '지금 저장된 내용' }).waitFor();
  await page.getByText('휴대폰에서 덧붙인 메모').waitFor();
  assert.equal((await db.query('SELECT body FROM notes')).rows[0].body, '휴대폰에서 덧붙인 메모');
  await page.getByRole('button', { name: '내 내용으로 저장' }).click();
  await page.getByText('저장했습니다.').waitFor();
  assert.deepEqual((await db.query('SELECT body FROM notes')).rows, [{ body: '처음 쓴 메모' }]);
});
