import type { FastifyInstance } from 'fastify';
import type pg from 'pg';

// Synthetic people only. The number suffix identifies each scenario within this book.
async function seed(db: pg.PoolClient, id: string) {
  await db.query(`
    WITH people AS (
      INSERT INTO customers (account_id, name, phone, marketing_consent, marketing_consent_method, marketing_consent_confirmed_at)
      SELECT $1, (ARRAY['가온','나래','다온','라온','마루','보람','새봄','아름','이든','하늘'])[1+(n-1)%10]
        || ' ' || lpad(n::text,2,'0'), '0100000' || lpad(n::text,4,'0'),
        CASE WHEN n<=23 THEN 'consented' WHEN n<=26 THEN 'opted_out' ELSE 'unknown' END,
        CASE WHEN n<=26 THEN '체험용 서면 확인' END, CASE WHEN n<=26 THEN now() END
      FROM generate_series(1,30) n RETURNING id, phone
    ), sample AS (
      SELECT id, right(phone,4)::int AS n FROM people
    ), contracts AS (
      INSERT INTO customer_contracts (account_id, customer_id, product, status)
      SELECT $1, id, (ARRAY['실손보험','운전자보험','건강보험'])[1+(n-1)%3],
        CASE WHEN n BETWEEN 21 AND 23 THEN 'cancelled' ELSE 'active' END
      FROM sample WHERE n<=26
    ), todo AS (
      INSERT INTO tasks (account_id,customer_id,title)
      SELECT $1,id,CASE n WHEN 1 THEN '갱신 서류 확인' WHEN 16 THEN '가입 안내문 준비' ELSE '상담 시간 확인' END
      FROM sample WHERE n IN (1,16,27)
    ), agenda AS (
      INSERT INTO events (account_id,customer_id,title,starts_at,ends_at)
      SELECT $1,id,title,start_at,start_at + interval '30 minutes' FROM sample
      JOIN (VALUES (1,'갱신 상담',time '10:00'),(16,'가입 내용 확인',time '14:00'),(27,'첫 상담',time '16:30')) e(num,title,t) ON n=num
      CROSS JOIN LATERAL (SELECT ((now() AT TIME ZONE 'Asia/Seoul')::date + t) AT TIME ZONE 'Asia/Seoul' AS start_at) a
    )
    INSERT INTO notes (account_id,customer_id,body,consulted_at)
    SELECT $1,id,CASE WHEN n<=15 THEN '갱신 시 보장 내용을 다시 확인하기로 함.'
      WHEN n<=20 THEN '이번 달 신규 가입. 안내문 전달 예정.'
      WHEN n<=23 THEN '이번 달 계약 해지 확인.'
      WHEN n<=26 THEN '광고 문자 수신 거부 확인.' ELSE '상담 중. 다음 상담에서 상품 비교 예정.' END,
      CASE WHEN n<=15 THEN now()-n*interval '7 days' ELSE now() END
    FROM sample WHERE n<30`, [id]);
  // Dated to the start of this month, so the sample still asks for this month's message after the 20th.
  await db.query(`INSERT INTO monthly_schedules (account_id,name,day,send_time,mode,purpose,created_at)
    VALUES ($1,'월간 사은품 안내',20,'10:00','reminder','promotion',
      date_trunc('month', now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')`, [id]);
}

export function demoRoutes(app: FastifyInstance, pool: pg.Pool) {
  app.post('/demo', async (req, reply) => {
    if (req.ownerId !== req.accountId) return reply.code(403).send({ error: '이미 체험 중입니다.' });
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE', [req.ownerId]);
      const result = await db.query(`INSERT INTO accounts (demo_owner,email,password_hash)
        VALUES ($1,'demo:' || gen_random_uuid(),'disabled')
        ON CONFLICT (demo_owner) DO NOTHING RETURNING id`, [req.ownerId]);
      const book = result.rows[0] ?? (await db.query('SELECT id FROM accounts WHERE demo_owner=$1', [req.ownerId])).rows[0];
      if (result.rowCount) await seed(db, book.id);
      await db.query('COMMIT');
      return book;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  });

  app.delete('/demo', async (req, reply) => {
    if (req.ownerId === req.accountId) return reply.code(403).send({ error: '체험 수첩에서만 초기화할 수 있습니다.' });
    await pool.query('DELETE FROM accounts WHERE id=$1 AND demo_owner=$2', [req.accountId, req.ownerId]);
    return reply.code(204).send();
  });
}
