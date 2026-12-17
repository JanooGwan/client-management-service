import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from './app.ts';

const hash = () => location.hash;

test('작성 중인 메모는 Esc, 닫기 버튼, 뒤로 가기로 바로 사라지지 않는다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  const page = await open('customers');
  await page.getByRole('link', { name: '가상 고객' }).click();
  await page.getByRole('button', { name: '상담 메모 추가' }).first().click();
  const body = page.getByLabel('상담 내용');
  const leave = page.getByText('저장하지 않은 내용이 있어요');
  await body.fill('작성 중인 메모');

  await page.getByRole('button', { name: '닫기', exact: true }).click();
  await leave.waitFor();
  await page.getByRole('button', { name: '계속 작성' }).click();
  await leave.waitFor({ state: 'detached' });
  // Chrome closes a dialog by itself when Esc is pressed repeatedly.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
  await leave.waitFor();
  await page.getByRole('button', { name: '계속 작성' }).click();
  await leave.waitFor({ state: 'detached' });
  assert.equal(await body.inputValue(), '작성 중인 메모');

  await page.goBack();
  await leave.waitFor();
  assert.equal(await page.evaluate(hash), '#customer/' + id);
  await page.getByRole('button', { name: '계속 작성' }).click();
  // The guard must work again after the first attempt.
  await page.goBack();
  await leave.waitFor();
  assert.equal(await body.inputValue(), '작성 중인 메모');

  await page.getByRole('button', { name: '저장하지 않고 닫기' }).click();
  await body.waitFor({ state: 'detached' });
  // The dialog's own history entry is removed just after it closes.
  await page.waitForFunction(() => !history.state);
  assert.equal(await page.evaluate(hash), '#customer/' + id);
  await page.goBack();
  await page.waitForFunction(() => location.hash === '#customers');
});

test('입력하지 않은 창은 뒤로 가기로 창만 닫고, 저장한 뒤에는 이전 화면으로 돌아간다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  const page = await open('customers');
  await page.getByRole('link', { name: '가상 고객' }).click();
  const add = page.getByRole('button', { name: '상담 메모 추가' }).first();
  await add.click();
  const body = page.getByLabel('상담 내용');
  await body.waitFor();
  await page.goBack();
  await body.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(hash), '#customer/' + id);

  await add.click();
  await body.fill('저장할 메모');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await page.getByText('저장했습니다.').waitFor();
  await page.waitForFunction(() => !history.state);
  await page.goBack();
  await page.waitForFunction(() => location.hash === '#customers');
  assert.equal((await api('GET', `customers/${id}/notes`)).length, 1);
});

test('고객을 삭제한 뒤 고객 목록으로 이동한다', async t => {
  const { api, open } = await start(t);
  await api('POST', 'customers', { name: '가상 고객' });
  const page = await open('customers');
  await page.getByRole('link', { name: '가상 고객' }).click();
  await page.getByText('더보기').click();
  await page.getByRole('button', { name: '고객 삭제' }).click();
  await page.getByRole('button', { name: '삭제', exact: true }).click();
  await page.getByText('삭제했습니다.').waitFor();
  // Give a misplaced history step time to move the page away.
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(hash), '#customers');
});

test('직접 발송 문구는 다른 화면을 보고 돌아와도 남고 로그아웃하면 지워진다', async t => {
  const { open, login } = await start(t);
  const page = await open('messages');
  await page.getByLabel('계약 상품 (선택)').fill('가상 상품');
  await page.getByRole('textbox', { name: '문자 내용' }).fill('작성 중인 문구');
  await page.getByRole('button', { name: '발송 결과' }).click();
  await page.getByRole('heading', { name: '발송 결과' }).waitFor();
  await page.getByRole('button', { name: '직접 발송' }).click();
  assert.equal(await page.getByRole('textbox', { name: '문자 내용' }).inputValue(), '작성 중인 문구');
  assert.equal(await page.getByLabel('계약 상품 (선택)').inputValue(), '가상 상품');

  const menu = page.getByRole('navigation', { name: '주 메뉴' });
  await menu.getByRole('link', { name: '일정' }).click();
  await page.waitForFunction(() => location.hash === '#events');
  await menu.getByRole('link', { name: '문자' }).click();
  assert.equal(await page.getByRole('textbox', { name: '문자 내용' }).inputValue(), '작성 중인 문구');

  await page.getByRole('button', { name: '로그아웃' }).click();
  await login(page);
  await menu.getByRole('link', { name: '문자' }).click();
  assert.equal(await page.getByRole('textbox', { name: '문자 내용' }).inputValue(), '');
});

test('붙여 넣은 계약 명단은 창을 닫기 전에 한 번 묻는다', async t => {
  const { api, open } = await start(t);
  await api('POST', 'customers', { name: '가상 고객' });
  const page = await open('customers');
  await page.getByRole('button', { name: '계약 명단 대조' }).click();
  await page.getByLabel('이름, 전화번호, 상품, 상태').fill('가상 A,01000001111,예시 상품,유지');
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  await page.getByText('저장하지 않은 내용이 있어요').waitFor();
});
