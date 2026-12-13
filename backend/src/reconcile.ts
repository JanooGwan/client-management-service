import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { found } from './customers.ts';

const text = z.string().trim().min(1).max(160);
const rows = z.array(z.strictObject({
  name: text, phone: z.string().trim().max(40), product: text, status: z.enum(['active', 'cancelled'])
})).min(1).max(200);
const input = z.union([
  z.strictObject({ rows }),
  z.strictObject({ rows, revision: z.string().length(64), selected: z.array(z.int().min(0)).min(1).max(200) })
]);
type Row = z.infer<typeof rows>[number];
type Match = {
  mobile: string | null; duplicate: boolean; customers: number; customer_id: string | null;
  stored_name: string | null; contracts: number; contract_id: string | null; previous: Row['status'] | null;
};

function classify(row: Row, m: Match) {
  if (!m.mobile) return { action: 'blocked', reason: '휴대전화 번호를 확인하세요.' };
  if (m.duplicate) return { action: 'blocked', reason: '명단에서 같은 번호에 이름이 다르게 적혀 있거나 같은 상품이 두 번 이상 나옵니다.' };
  if (m.customers > 1 || (m.customers && m.stored_name !== row.name))
    return { action: 'blocked', reason: '수첩에 이 번호로 등록한 고객이 여러 명이거나 명단과 이름이 다릅니다.' };
  if (m.contracts > 1) return { action: 'blocked', reason: '같은 상품 계약이 여러 건입니다.' };
  if (!m.contracts && row.status === 'cancelled')
    return { action: 'blocked', reason: '해지할 계약을 찾을 수 없습니다.' };
  if (!m.customers) return { action: 'new' };
  if (!m.contracts) return { action: 'add' };
  return { action: row.status === m.previous ? 'same' : 'change', previous: m.previous };
}

async function compare(client: pg.PoolClient, account: string, rows: Row[]) {
  const { rows: matches } = await client.query<Match>(`
    WITH incoming AS (
      SELECT ordinal, normalize_kr_mobile(phone) AS mobile, name, product
      FROM unnest($2::text[], $3::text[], $4::text[]) WITH ORDINALITY AS r(phone,name,product,ordinal)
    ), checked AS (
      SELECT *, count(*) OVER (PARTITION BY mobile,product)>1 OR
        min(name) OVER (PARTITION BY mobile)<>max(name) OVER (PARTITION BY mobile) AS duplicate
      FROM incoming
    )
    SELECT r.mobile,r.duplicate,count(DISTINCT c.id)::int AS customers,min(c.id::text) AS customer_id,
      min(c.name) AS stored_name,count(k.id)::int AS contracts,min(k.id::text) AS contract_id,min(k.status) AS previous
    FROM checked r
    LEFT JOIN customers c ON c.account_id=$1 AND normalize_kr_mobile(c.phone)=r.mobile
    LEFT JOIN customer_contracts k ON k.customer_id=c.id AND k.account_id=c.account_id AND k.product=r.product
    GROUP BY r.ordinal,r.mobile,r.duplicate ORDER BY r.ordinal`,
    [account, rows.map(r => r.phone), rows.map(r => r.name), rows.map(r => r.product)]);
  const revision = createHash('sha256').update(JSON.stringify([account, rows, matches])).digest('hex');
  return { revision, matches, results: rows.map((row, i) => classify(row, matches[i])) };
}

const stale = { error: '명단이 바뀌었습니다. 다시 대조해 주세요.' };
export function reconcileRoutes(app: FastifyInstance, pool: pg.Pool) {
  app.post('/customers/reconcile', { bodyLimit: 384 * 1024 }, async (req, reply) => {
    const data = input.parse(req.body);
    const account = req.accountId;
    const client = await pool.connect();
    try {
      if (!('selected' in data)) {
        const { revision, results } = await compare(client, account, data.rows);
        return { revision, results };
      }
      await client.query('BEGIN');
      // Serialize imports, then lock matching rows before recomputing the preview.
      found((await client.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE', [account])).rows);
      const customers = await client.query(`
        SELECT id FROM customers WHERE account_id=$1 AND normalize_kr_mobile(phone) IN
          (SELECT normalize_kr_mobile(n) FROM unnest($2::text[]) AS n) ORDER BY id FOR UPDATE`,
        [account, data.rows.map(row => row.phone)]);
      await client.query(`SELECT id FROM customer_contracts WHERE account_id=$1
        AND customer_id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`, [account, customers.rows.map(c => c.id)]);
      const { revision, matches, results } = await compare(client, account, data.rows);
      if (revision !== data.revision) {
        await client.query('ROLLBACK');
        return reply.code(409).send(stale);
      }
      const selected = new Set(data.selected);
      if (selected.size !== data.selected.length || data.selected.some(i => !['new','add','change'].includes(results[i]?.action))) {
        await client.query('ROLLBACK');
        return reply.code(400).send({ error: '반영할 항목을 다시 확인하세요.' });
      }
      const created = new Map<string,string>();
      let contracts = 0, updated = 0;
      for (const i of selected) {
        const row = data.rows[i], match = matches[i], phone = match.mobile!;
        let customer = match.customer_id ?? created.get(phone);
        if (!customer) {
          customer = (await client.query<{ id: string }>(
            'INSERT INTO customers(account_id,name,phone) VALUES ($1,$2,$3) RETURNING id',
            [account,row.name,phone])).rows[0].id;
          created.set(phone, customer);
        }
        if (match.contract_id) {
          await client.query('UPDATE customer_contracts SET status=$4 WHERE account_id=$1 AND customer_id=$2 AND id=$3',
            [account, customer, match.contract_id, row.status]);
          updated++;
        } else {
          await client.query('INSERT INTO customer_contracts(account_id,customer_id,product) VALUES ($1,$2,$3)',
            [account, customer, row.product]);
          contracts++;
        }
      }
      await client.query('COMMIT');
      return { added: created.size, contracts, updated };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}
