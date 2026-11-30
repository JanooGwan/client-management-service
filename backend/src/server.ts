import { buildApp } from './app.ts';
import { connect } from './db.ts';

const pool = connect();
const app = await buildApp(pool);
app.addHook('onClose', async () => pool.end());
process.once('SIGTERM', () => app.close());
process.once('SIGINT', () => app.close());
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 3000) });
console.log('CRM API 시작');
