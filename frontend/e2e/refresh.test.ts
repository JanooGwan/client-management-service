import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { start } from './app.ts';

/** Holds answers for one list until released, so the screen can be checked while a refresh is running. The header's summary is not the list. */
async function hold(page: Page, path: string) {
  let release!: () => void, reached!: () => void;
  const until = new Promise<void>(resolve => { release = resolve; });
  const waiting = new Promise<void>(resolve => { reached = resolve; });
  await page.route(url => url.pathname === path && !url.searchParams.has('summary'),
    async route => { reached(); await until; await route.continue(); });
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

test('검색은 입력이 멈춘 뒤 한 번만 조회하고 지우면 바로 전체를 보여 준다', async t => {
  const { api, open } = await start(t);
  for (const name of ['가상 하나', '가상 둘', '가상 셋']) await api('POST', 'customers', { name });
  const page = await open('customers');
  await page.getByRole('link', { name: '가상 하나' }).waitFor();
  const asked: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/customers') asked.push(url.searchParams.get('q') ?? '');
  });
  const box = page.getByLabel('이름 또는 전화번호 검색');
  await box.pressSequentially('가상 하나', { delay: 30 });
  await page.getByRole('link', { name: '가상 둘' }).waitFor({ state: 'detached' });
  await page.getByRole('link', { name: '가상 하나' }).waitFor();
  assert.deepEqual(asked, ['가상 하나']);
  await page.getByRole('button', { name: '검색어 지우기' }).click();
  await page.getByRole('link', { name: '가상 둘' }).waitFor();
  assert.equal(await box.inputValue(), '');
  // The button below the empty result resets the box from outside.
  await box.fill('없는 고객');
  await page.getByRole('button', { name: '전체 고객 보기' }).click();
  await page.getByRole('link', { name: '가상 둘' }).waitFor();
  assert.equal(await box.inputValue(), '');
});

test('일정 추천은 다른 고객과 겹치는 일정도 알려 준다', async t => {
  const { api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 하나' });
  const { id: other } = await api('POST', 'customers', { name: '가상 둘' });
  const kst = 9 * 3_600_000, day = 86_400_000;
  const tomorrow = new Date(Math.floor((Date.now() + kst) / day) * day + day).toISOString().slice(0, 10);
  const at = (time: string) => tomorrow + 'T' + time + ':00+09:00';
  await api('POST', `customers/${other}/events`, { title: '다른 고객 상담', starts_at: at('15:00'), ends_at: at('15:30') });
  await api('POST', `customers/${id}/notes`, { body: '내일 오후 3시 갱신 상담. 내일 오후 5시 전화 예정.', consulted_at: new Date().toISOString() });
  const page = await open('customer/' + id);
  await page.getByRole('button', { name: '타임라인', exact: true }).click();
  await page.getByRole('button', { name: '상담 요약·일정 추천' }).click();
  await page.getByText('같은 시간에 등록된 일정이 있어요 · 가상 둘 · 다른 고객 상담').waitFor();
  // Each suggestion is looked up on its own.
  await page.getByRole('button', { name: '일정 초안 확인' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '일정 초안 확인' }).count(), 1);
  // Another customer's event is not this customer's next appointment.
  await page.getByText('다가오는 일정이 없어요.').waitFor();
});

test('승인한 뒤 목록이 갱신될 때까지 이전 문구로 수정하거나 발송할 수 없다', async t => {
  const { db, account, api, open } = await start(t);
  await db.query('INSERT INTO messaging_senders(account_id,number) VALUES ($1,$2)', [account, '01000009001']);
  const { id, month } = await api('POST', 'monthly-schedules', { name: '가상 월간', mode: 'reminder', day: 31, time: '23:59', purpose: 'notice' });
  await api('PUT', `monthly-schedules/${id}/${month}/approval`, { body: '이전 문구' });
  const page = await open('monthly');
  const edit = page.getByRole('button', { name: '승인 문구 수정' }), send = page.getByRole('button', { name: '지금 발송' });
  await edit.click();
  await page.getByRole('dialog').getByRole('textbox').fill('새 문구');
  await page.getByRole('button', { name: '문구 확인' }).click();
  assert.equal(await send.isEnabled(), true);
  // The list also refreshes by itself while the approval is still on its way, and still has the old text.
  const approval = await hold(page, `/api/monthly-schedules/${id}/${month}/approval`);
  await page.getByRole('button', { name: '이번 달 문구 승인' }).click();
  await approval.waiting;
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/monthly-schedules');
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
  await (await refreshed).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const { waiting, release } = await hold(page, '/api/monthly-schedules');
  approval.release();
  await waiting;
  await page.getByText('문구를 승인했습니다.').waitFor();
  assert.equal(await edit.isDisabled(), true);
  assert.equal(await send.isDisabled(), true);
  release();
  await edit.click();
  assert.equal(await page.getByRole('dialog').getByRole('textbox').inputValue(), '새 문구');
});

test('승인 전에 요청한 목록이 승인 응답과 거의 동시에 와도 이전 문구를 열 수 없다', async t => {
  const { api, open } = await start(t);
  const { id, month } = await api('POST', 'monthly-schedules', { name: '가상 월간', mode: 'reminder', day: 31, time: '23:59', purpose: 'notice' });
  await api('PUT', `monthly-schedules/${id}/${month}/approval`, { body: '이전 문구' });
  const page = await open('monthly');
  const edit = page.getByRole('button', { name: '승인 문구 수정' });
  await edit.waitFor();
  // Keep the answers in the page, so the old list and the approval can arrive a set number of tasks apart.
  await page.evaluate(() => {
    const send = window.fetch;
    const gate = { on: false, lists: 0, held: {} as Record<string, () => void> };
    Object.assign(window, { gate });
    window.fetch = async (input, init) => {
      const path = String(input);
      const name = !gate.on ? '' : path === '/api/monthly-schedules' ? 'list' + ++gate.lists : path.endsWith('/approval') ? 'approval' : '';
      const response = await send(input, init);
      if (!name) return response;
      const body = await response.json();
      await new Promise<void>(resolve => { gate.held[name] = resolve; });
      return { ok: response.ok, status: response.status, json: async () => body } as Response;
    };
  });
  const arrived = (name: string) => page.waitForFunction(key => key in (window as any).gate.held, name);
  for (const apart of [0, 1, 2, 3, 4]) {
    const text = '새 문구 ' + apart;
    await edit.click();
    await page.getByRole('dialog').getByRole('textbox').fill(text);
    await page.getByRole('button', { name: '문구 확인' }).click();
    await page.getByText('이번 달 예상 수신 번호').waitFor();
    await page.evaluate(() => {
      Object.assign((window as any).gate, { on: true, lists: 0, held: {} });
      window.dispatchEvent(new Event('focus'));
    });
    await arrived('list1');
    await page.getByRole('button', { name: '이번 달 문구 승인' }).click();
    await arrived('approval');
    await page.evaluate(async count => {
      const { held } = (window as any).gate;
      const channel = new MessageChannel();
      held.list1();
      for (let i = 0; i < count; i++)
        await new Promise(resolve => { channel.port1.onmessage = resolve; channel.port2.postMessage(0); });
      held.approval();
    }, apart);
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await arrived('list2');
    assert.equal(await edit.isDisabled(), true, apart + ' tasks apart');
    await page.evaluate(() => { const { gate } = window as any; gate.on = false; gate.held.list2(); });
    await edit.click();
    assert.equal(await page.getByRole('dialog').getByRole('textbox').inputValue(), text);
    await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
  }
});

test('검색어를 넣자마자 연 엑셀 내보내기 창이 닫히지 않고 새 검색어로 저장한다', async t => {
  const { api, open } = await start(t);
  for (const name of ['가상 하나', '가상 둘']) await api('POST', 'customers', { name });
  const page = await open('customers');
  await page.getByRole('link', { name: '가상 둘' }).waitFor();
  // Both steps in one task, so the export always opens before the search is applied.
  await page.getByLabel('이름 또는 전화번호 검색').evaluate((box: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, '가상 하나');
    box.dispatchEvent(new Event('input', { bubbles: true }));
    [...document.querySelectorAll('button')].find(button => button.textContent!.includes('엑셀 내보내기'))!.click();
  });
  await page.getByRole('link', { name: '가상 둘' }).waitFor({ state: 'detached' });
  await page.getByRole('link', { name: '가상 하나' }).waitFor({ state: 'attached' });
  assert.equal(await page.getByRole('dialog').count(), 1);
  const asked = page.waitForRequest(request => new URL(request.url()).pathname === '/api/customers/export');
  await page.getByRole('button', { name: '엑셀 파일 저장' }).click();
  assert.equal(new URL((await asked).url()).searchParams.get('q'), '가상 하나');
  await page.getByText('고객 1명의 엑셀 파일을 만들었어요.').waitFor();
});

test('검색어를 넣고 바로 저장해도 전체 명단이 아니라 검색한 고객만 내보낸다', async t => {
  const { api, open } = await start(t);
  for (const name of ['가상 하나', '가상 둘']) await api('POST', 'customers', { name });
  const page = await open('customers');
  await page.getByRole('link', { name: '가상 둘' }).waitFor();
  const asked = page.waitForRequest(request => new URL(request.url()).pathname === '/api/customers/export');
  await page.getByLabel('이름 또는 전화번호 검색').focus();
  // One task with short turns for React, so everything happens before the typing delay ends.
  await page.evaluate(async () => {
    const turn = () => new Promise(resolve => setTimeout(resolve));
    const press = (text: string) => [...document.querySelectorAll('button')].find(button => button.textContent!.includes(text))!;
    const box = document.activeElement as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, '가상 하나');
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await turn();
    // A real click moves the focus first.
    press('엑셀 내보내기').focus();
    press('엑셀 내보내기').click();
    await turn();
    press('엑셀 파일 저장').click();
  });
  assert.equal(new URL((await asked).url()).searchParams.get('q'), '가상 하나');
  await page.getByText('고객 1명의 엑셀 파일을 만들었어요.').waitFor();
});

test('검색어를 넣고 바로 누른 고객 카드가 눌리기 전에 사라지지 않는다', async t => {
  const { api, open } = await start(t);
  await api('POST', 'customers', { name: '가상 하나' });
  const page = await open('customers');
  await page.getByRole('link', { name: '가상 하나' }).waitFor();
  await page.getByLabel('이름 또는 전화번호 검색').focus();
  const kept = await page.evaluate(async () => {
    const turn = () => new Promise(resolve => setTimeout(resolve));
    const box = document.activeElement as HTMLInputElement, card = document.querySelector('.contact-card')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, '가상');
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await turn();
    // Pressing the card takes the focus from the box before the click arrives.
    box.blur();
    await turn();
    return card.isConnected;
  });
  assert.equal(kept, true);
});

test('추천한 날짜 사이에 일정이 많아도 뒤쪽 추천의 겹치는 일정을 알려 준다', async t => {
  const { db, account, api, open } = await start(t);
  const { id } = await api('POST', 'customers', { name: '가상 하나' });
  const kst = 9 * 3_600_000, day = 86_400_000;
  const date = (days: number) => new Date(Date.now() + kst + days * day).toISOString().slice(0, 10);
  const [first, last] = [date(2), date(40)];
  await db.query(`INSERT INTO events(account_id,customer_id,title,starts_at,ends_at)
    SELECT $1,$2,'사이 일정',at,at+interval '30 minutes'
    FROM generate_series($3::timestamptz,$3::timestamptz+interval '200 hours',interval '1 hour') at`, [account, id, date(3) + 'T00:00:00+09:00']);
  // Events that end exactly when the suggested time starts do not overlap it.
  await db.query(`INSERT INTO events(account_id,customer_id,title,starts_at,ends_at)
    SELECT $1,$2,'직전 일정',$3::timestamptz-interval '30 minutes',$3 FROM generate_series(1,200)`, [account, id, last + 'T15:00:00+09:00']);
  await api('POST', `customers/${id}/events`, { title: '뒤쪽 상담', starts_at: last + 'T15:00:00+09:00', ends_at: last + 'T15:30:00+09:00' });
  await api('POST', `customers/${id}/notes`, { body: `${first} 오후 3시 전화 예정.\n${last} 오후 3시 갱신 상담 예정.`, consulted_at: new Date().toISOString() });
  const page = await open('customer/' + id);
  await page.getByRole('button', { name: '타임라인', exact: true }).click();
  await page.getByRole('button', { name: '상담 요약·일정 추천' }).click();
  await page.getByText('같은 시간에 등록된 일정이 있어요 · 가상 하나 · 뒤쪽 상담').waitFor();
  await page.getByRole('button', { name: '일정 초안 확인' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '일정 초안 확인' }).count(), 1);
});
