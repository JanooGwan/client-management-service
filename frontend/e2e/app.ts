import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { TestContext } from 'node:test';
import { chromium, type Page } from 'playwright-core';
import { buildApp } from '../../backend/src/app.ts';
import { connect, migrate } from '../../backend/src/db.ts';
import { existingAccount } from '../../backend/test/account.ts';

const backend = createRequire(new URL('../../backend/package.json', import.meta.url));
const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('테스트용 PostgreSQL의 TEST_DATABASE_URL이 필요합니다.');

// Real API, database and production bundle. Messages stay in memory and every record is made up.
export async function start(t: TestContext) {
  const schema = 'e2e_' + randomUUID().replaceAll('-', '');
  const admin = connect(url);
  await admin.query('CREATE SCHEMA ' + schema);
  const db = connect(url, '-c search_path=' + schema);
  await migrate(db);
  const sent: string[] = [];
  const app = await buildApp(db, { async send(message) { sent.push(message.to); return 'accepted'; } }, undefined, undefined, null);
  await app.register(backend('@fastify/static'), { root: fileURLToPath(new URL('../dist/', import.meta.url)) });
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const browser = await chromium.launch({ channel: process.env.E2E_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chrome') });
  t.after(async () => {
    await browser.close();
    await app.close();
    await db.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  const credentials = { email: 'e2e@example.invalid', password: 'synthetic-test-password' };
  const { id: account } = await existingAccount(db, credentials);
  const { token } = (await app.inject({ method: 'POST', url: '/auth/login', payload: credentials })).json();

  async function api(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object) {
    const response = await app.inject({ method, url: '/api/' + path, payload, headers: { authorization: 'Bearer ' + token } });
    if (response.statusCode >= 400) throw new Error(method + ' ' + path + ' ' + response.statusCode);
    return response.body ? response.json() : undefined;
  }
  async function open(hash = 'home', viewport = { width: 1280, height: 900 }): Promise<Page> {
    const context = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    // localhost is a secure context, so the production cookies and crypto APIs work unchanged.
    await page.goto(address.replace('127.0.0.1', 'localhost') + '/#' + hash);
    await login(page);
    return page;
  }
  async function login(page: Page, who = credentials) {
    await page.getByLabel('이메일', { exact: true }).fill(who.email);
    await page.getByLabel('비밀번호', { exact: true }).fill(who.password);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await page.getByRole('navigation', { name: '주 메뉴' }).waitFor();
  }
  return { db, api, open, login, sent, account, credentials };
}
