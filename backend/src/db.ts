import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { logError } from './log.ts';

export function connect(connectionString = process.env.DATABASE_URL, options?: string) {
  if (!connectionString) throw new Error('DATABASE_URL이 필요합니다.');
  const pool = new pg.Pool({ connectionString, options, max: 5, connectionTimeoutMillis: 5000 });
  // The pool only listens to idle connections. One lost while in use would stop the whole server.
  pool.on('connect', client => { client.on('error', error => logError('DB 연결이 끊겼습니다.', error)); });
  pool.on('error', () => {});
  return pool;
}

export async function migrate(pool: pg.Pool) {
  const directory = new URL('../migrations/', import.meta.url);
  const migrations = (await readdir(directory))
    .filter(name => /^\d+-[\w-]+\.sql$/.test(name))
    .map(name => ({ name, version: Number(name.split('-')[0]) }))
    .sort((a, b) => a.version - b.version);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(194835061)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)');
    const applied = await client.query<{version: number}>('SELECT version FROM schema_migrations');
    const versions = new Set(applied.rows.map(row => row.version));
    for (const { name, version } of migrations) {
      if (versions.has(version)) continue;
      await client.query(await readFile(new URL(name, directory), 'utf8'));
      await client.query('INSERT INTO schema_migrations VALUES ($1)', [version]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
