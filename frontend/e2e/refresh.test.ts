import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { start } from './app.ts';

/** Holds answers for one path until released, so the screen can be checked while a refresh is running. */
async function hold(page: Page, path: string) {
  let release!: () => void, reached!: () => void;
  const until = new Promise<void>(resolve => { release = resolve; });
  const waiting = new Promise<void>(resolve => { reached = resolve; });
  await page.route('**' + path + '*', async route => { reached(); await until; await route.continue(); });
  return { waiting, release };
}

test('자동으로 새로고침하는 동안 홈, 월간 일정, 알림 목록이 사라지지 않는다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 고객' });
  await api('POST', `customers/${id}/tasks`, { title: '가상 할 일' });
  const soon = new Date(Date.now() + 3_600_000).toISOString();
  await api('POST', `customers/${id}/events`, { title: '가상 상담', starts_at: soon, ends_at: soon });
  await api('POST', 'monthly-schedules', { name: '가상 월간', mode: 'automatic', day: 31, time: '23:59', purpose: 'notice' });
  for (const [hash, path, text] of [
    ['home', '/api/open-tasks', '가상 할 일'],
    ['monthly', '/api/monthly-schedules', '가상 월간'],
    ['notifications', '/api/notifications', '가상 고객 · 가상 상담'],
  ]) {
    const page = await open(hash);
    const row = page.getByText(text).first();
    await row.waitFor();
    const { waiting, release } = await hold(page, path);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waiting;
    // Let React draw the state that follows the request.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await row.count(), 1, hash);
    release();
    await page.context().close();
  }
});
