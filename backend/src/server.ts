import { loadPush, startPushWorker } from './push.ts';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import { buildApp } from './app.ts';
import { startMonthlyWorker } from './monthly.ts';
import { connect } from './db.ts';

const pool = connect();
const push = await loadPush();
const app = await buildApp(pool, undefined, undefined, push);
if (process.env.SERVE_WEB === 'true') {
  const webRoot = new URL('../../frontend/dist/', import.meta.url);
  await access(new URL('index.html', webRoot));
  await app.register(fastifyStatic, { root: fileURLToPath(webRoot) });
}
const worker = startMonthlyWorker(pool);
const notifications = push && startPushWorker(pool, push);
// A scheduled send also stops after its current recipient, before open requests are drained.
app.addHook('preClose', async () => { void worker.stop(); });
app.addHook('onClose', async () => {
  await notifications?.stop();
  await worker.stop();
  await pool.end();
});
process.once('SIGTERM', () => app.close());
process.once('SIGINT', () => app.close());
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 3000) });
console.log('CRM API 시작');
