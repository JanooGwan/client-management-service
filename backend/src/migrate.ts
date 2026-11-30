import { connect, migrate } from './db.ts';

const pool = connect();
try {
  await migrate(pool);
  console.log('DB 마이그레이션 완료');
} finally {
  await pool.end();
}
