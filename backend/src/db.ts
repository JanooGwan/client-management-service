import { readFile } from 'node:fs/promises';
import pg from 'pg';

export function connect(connectionString = process.env.DATABASE_URL, options?: string) {
  if (!connectionString) throw new Error('DATABASE_URL이 필요합니다.');
  const pool = new pg.Pool({ connectionString, options, max: 5, connectionTimeoutMillis: 5000 });
  pool.on('error', () => console.error('유휴 DB 연결이 종료되었습니다.'));
  return pool;
}

export async function migrate(pool: pg.Pool) {
  const sql = await readFile(new URL('../migrations/001-initial.sql', import.meta.url), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(194835061)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)');
    const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = 1');
    if (!applied.rowCount) {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations VALUES (1)');
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
