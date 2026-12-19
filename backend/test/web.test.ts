import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import Fastify from 'fastify';
import { serveWeb } from '../src/web.ts';

test('웹 파일은 압축본으로 보내고 이름에 해시가 있는 파일만 오래 보관하게 한다', async t => {
  const root = await mkdtemp(join(tmpdir(), 'meetly-web-'));
  const app = Fastify();
  t.after(async () => { await app.close(); await rm(root, { recursive: true }); });
  await mkdir(join(root, 'assets'));
  for (const [name, text] of [['index.html', '<p>첫 화면</p>'], ['assets/app-1a2b.js', 'let a = 1;']]) {
    await writeFile(join(root, name), text);
    await writeFile(join(root, name + '.gz'), gzipSync(text));
  }
  // The real app marks every answer no-store first.
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'no-store'); });
  await serveWeb(app, root);

  const get = (url: string, headers = {}) => app.inject({ url, headers: { 'accept-encoding': 'gzip, br', ...headers } });
  const page = await get('/');
  assert.equal(page.headers['content-encoding'], 'gzip');
  assert.match(String(page.headers['content-type']), /text\/html/);
  assert.equal(page.headers['cache-control'], 'public, max-age=0');
  const script = await get('/assets/app-1a2b.js');
  assert.equal(gunzipSync(script.rawPayload).toString(), 'let a = 1;');
  assert.match(String(script.headers['content-type']), /javascript/);
  assert.equal(script.headers['cache-control'], 'public, max-age=31536000, immutable');
  const plain = await get('/assets/app-1a2b.js', { 'accept-encoding': 'identity' });
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.body, 'let a = 1;');
  const missing = await get('/assets/old-9f.js');
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.headers['cache-control'], 'no-store');
});
