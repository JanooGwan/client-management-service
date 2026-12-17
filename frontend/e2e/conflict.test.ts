import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from './app.ts';

test('오래된 화면에서 고객을 수정하거나 삭제하면 저장하지 않고 최신 정보를 다시 보여 준다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객', phone: '01000000001' });
  const page = await open('customer/' + id);
  await page.getByText('더보기').click();
  await page.getByRole('button', { name: '정보 수정' }).click();
  const { version } = await api('GET', 'customers/' + id);
  await api('PUT', `customers/${id}?version=${version}`, { name: '다른 화면', phone: '01000000002' });
  await page.getByLabel('고객 이름').fill('오래된 화면');
  await page.getByRole('button', { name: '저장' }).click();
  await page.getByRole('alert').waitFor();
  assert.equal((await api('GET', 'customers/' + id)).name, '다른 화면');
  await page.getByRole('button', { name: '최신 정보 보기' }).click();
  await page.getByRole('heading', { name: '다른 화면' }).waitFor();

  await page.getByText('더보기').click();
  await page.getByRole('button', { name: '고객 삭제' }).click();
  await page.getByText('상담 메모 0개').waitFor();
  await api('POST', `customers/${id}/notes`, { body: '가상 메모', consulted_at: '2026-12-01T00:00:00Z' });
  await page.getByRole('button', { name: '삭제', exact: true }).click();
  await page.getByRole('alert').waitFor();
  assert.equal((await api('GET', `customers/${id}/notes`)).length, 1);
});
