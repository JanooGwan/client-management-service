import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from './app.ts';

const at = '2026-12-10T04:00:00.000Z';

test('다른 곳에서 먼저 고친 메모는 최신 내용과 내 내용을 함께 보여 주고 직접 고르게 한다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  const notes = `customers/${id}/notes`;
  const note = await api('POST', notes, { body: '처음 내용', consulted_at: at });
  const page = await open('customer/' + id);
  await page.getByRole('button', { name: '상담 메모', exact: true }).click();
  await page.getByRole('button', { name: '상담 메모 수정' }).click();
  const body = page.getByLabel('상담 내용');
  await body.fill('내가 고친 내용');
  await api('PUT', `${notes}/${note.id}?version=${note.version}`, { body: '휴대폰에서 고친 내용', consulted_at: at });

  await page.getByRole('button', { name: '저장', exact: true }).click();
  const latest = page.getByRole('region', { name: '지금 저장된 내용' });
  await latest.getByText('휴대폰에서 고친 내용').waitFor();
  assert.equal(await body.inputValue(), '내가 고친 내용');
  assert.equal((await api('GET', notes))[0].body, '휴대폰에서 고친 내용');
  await page.getByRole('button', { name: '내 내용으로 저장' }).click();
  await page.getByText('저장했습니다.').waitFor();
  assert.equal((await api('GET', notes))[0].body, '내가 고친 내용');
});

test('다른 곳에서 고친 메모는 최신 내용을 확인한 뒤에만 삭제한다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  const notes = `customers/${id}/notes`;
  const note = await api('POST', notes, { body: '처음 내용', consulted_at: at });
  const page = await open('customer/' + id);
  await page.getByRole('button', { name: '상담 메모', exact: true }).click();
  await page.getByRole('button', { name: '상담 메모 삭제' }).click();
  await api('PUT', `${notes}/${note.id}?version=${note.version}`, { body: '중요한 추가 내용', consulted_at: at });
  const remove = page.getByRole('button', { name: '삭제', exact: true });
  await remove.click();
  await page.getByRole('region', { name: '지금 저장된 내용' }).getByText('중요한 추가 내용').waitFor();
  assert.equal((await api('GET', notes)).length, 1);
  await remove.click();
  await page.getByText('삭제했습니다.').waitFor();
  assert.equal((await api('GET', notes)).length, 0);
});

test('오래된 목록에서 할 일을 체크하면 최신 상태를 다시 불러온다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  const tasks = `customers/${id}/tasks`;
  const task = await api('POST', tasks, { title: '가상 할 일' });
  const page = await open('customer/' + id);
  const tick = page.getByRole('button', { name: '가상 할 일 완료로 변경' });
  await tick.waitFor();
  await api('PUT', `${tasks}/${task.id}?version=${task.version}`, { title: '이름을 바꾼 할 일', completed: false });
  await tick.click();
  await page.getByText('다른 곳에서 먼저 바꾼 기록이에요. 최신 내용을 확인해 주세요.').waitFor();
  await page.getByRole('button', { name: '이름을 바꾼 할 일 완료로 변경' }).click();
  await page.getByRole('button', { name: '이름을 바꾼 할 일 미완료로 변경' }).waitFor();
  const [saved] = await api('GET', tasks);
  assert.deepEqual([saved.title, saved.completed], ['이름을 바꾼 할 일', true]);
});

test('둘째 쪽에서 할 일을 체크해도 보던 쪽에 머문다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  for (let i = 1; i <= 25; i++) await api('POST', `customers/${id}/tasks`, { title: '할 일 ' + i });
  const page = await open('customer/' + id);
  await page.getByRole('button', { name: '다음 페이지' }).click();
  await page.getByText('2쪽').waitFor();
  await page.getByRole('button', { name: '할 일 3 완료로 변경' }).click();
  await page.getByRole('button', { name: '할 일 3 미완료로 변경' }).waitFor();
  assert.equal(await page.getByText('2쪽').isVisible(), true);
});

test('일정은 다가올 일정부터 보여 주고 지난 일정을 구분한다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  const hour = 3600000;
  for (const [title, from] of [['작년 상담', -9000], ['내일 상담', 24], ['다음 주 상담', 170]] as const) {
    const starts = new Date(Date.now() + from * hour).toISOString();
    await api('POST', `customers/${id}/events`, { title, starts_at: starts, ends_at: starts });
  }
  const page = await open('events');
  await page.getByText('작년 상담').waitFor();
  assert.deepEqual(await page.locator('.record p, .past-heading').allTextContents(),
    ['내일 상담', '다음 주 상담', '지난 일정', '작년 상담']);
});

test('날짜 칸에 여섯 자리 연도를 입력해도 화면이 사라지지 않는다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  await api('POST', `customers/${id}/events`, { title: '가상 일정', starts_at: at, ends_at: at });
  const page = await open('events');
  await page.getByText('가상 일정').waitFor();
  for (const label of ['시작 날짜', '종료 날짜']) {
    await page.getByLabel(label).evaluate((input: HTMLInputElement) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '202612-12-17');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(200);
    assert.equal(await page.getByRole('heading', { name: '전체 일정' }).isVisible(), true);
    assert.equal(await page.getByLabel(label).getAttribute('max') !== null, true);
  }
});
