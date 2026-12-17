import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

// Missing versions from older clients cannot match a non-null database version.
export const versionGuard = z.object({ version: z.uuid().optional() });
// The screen sends one id per form, so repeating a save whose response was lost does not add a second row.
// That id is also the first version. If the version differs, someone edited the row after the first save.
export const newId = z.object({ id: z.uuid().default(() => randomUUID()) });
export const customerParams = z.object({ customerId: z.uuid() });
export const page = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().nonnegative().max(2147483647).default(0)
});
const search = page.extend({
  groupId: z.uuid().optional(), tagId: z.uuid().optional(),
  q: z.string().trim().max(200).default(''),
  contract: z.enum(['active', 'cancelled', 'none']).optional(),
  product: z.string().trim().min(1).max(160).optional(),
  consent: z.enum(['consented', 'opted_out', 'unknown']).optional(),
  inactiveDays: z.enum(['30', '60', '90', 'never']).optional(),
  sort: z.enum(['name', 'recent', 'oldest']).default('name')
});
const customer = z.strictObject({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().min(1).max(40).regex(/^\+?[0-9() -]*[0-9][0-9() -]*$/).nullish(),
  email: z.email().max(254).nullish()
});

export function found<T>(rows: T[]): T {
  if (!rows.length) throw Object.assign(new Error('항목을 찾을 수 없습니다.'), { statusCode: 404 });
  return rows[0];
}

// The placeholder is an internal SQL parameter, never input from a request.
export function matchesStoredPhone(parameter: '$4' | '$6') {
  return `(regexp_replace(phone, '[[:space:]().-]', '', 'g') IS NOT DISTINCT FROM
           regexp_replace(${parameter}, '[[:space:]().-]', '', 'g')
           OR normalize_kr_mobile(phone) = normalize_kr_mobile(${parameter}))`;
}

export function customerRoutes(app: FastifyInstance, pool: pg.Pool) {
  app.get('/contract-products', async req => {
    const { rows } = await pool.query('SELECT DISTINCT product FROM customer_contracts WHERE account_id=$1 ORDER BY product', [req.accountId]);
    return rows.map(row => row.product);
  });
  async function directory(accountId: string, query: unknown, exporting = false) {
    const { q, limit, offset, contract, product, consent, inactiveDays, sort, groupId, tagId } = search.parse(query);
    const digits = /^[+0-9() -]+$/.test(q) ? q.replace(/\D/g, '') : '';
    const order = { name: '', recent: 'last_consulted_at DESC NULLS LAST,', oldest: 'last_consulted_at ASC NULLS LAST,' }[sort];
    const result = await pool.query(`
      SELECT c.id, c.name, c.phone, c.email, latest.last_consulted_at FROM customers c
      LEFT JOIN LATERAL (
        SELECT consulted_at AS last_consulted_at FROM notes
        WHERE account_id=c.account_id AND customer_id=c.id ORDER BY consulted_at DESC LIMIT 1
      ) latest ON true
      WHERE c.account_id = $1 AND (
        strpos(lower(c.name), lower($2)) > 0 OR
        ($3 <> '' AND strpos(regexp_replace(c.phone, '[^0-9]', '', 'g'), $3) > 0)
      ) AND ($4::text IS NULL OR c.marketing_consent=$4)
      AND CASE
        WHEN $5::text IS NULL AND $6::text IS NULL THEN true
        WHEN $5='none' THEN $6 IS NULL AND NOT EXISTS (
          SELECT FROM customer_contracts WHERE account_id=c.account_id AND customer_id=c.id
        )
        ELSE EXISTS (
          SELECT FROM customer_contracts WHERE account_id=c.account_id AND customer_id=c.id
            AND ($5 IS NULL OR status=$5) AND ($6 IS NULL OR product=$6)
        )
      END
      AND ($7::int IS NULL OR last_consulted_at <= now() - $7 * interval '24 hours')
      AND (NOT $8::boolean OR last_consulted_at IS NULL)
      AND ($11::uuid IS NULL OR EXISTS (
        SELECT FROM customer_labels m JOIN labels l ON l.id=m.label_id
        WHERE m.account_id=c.account_id AND m.customer_id=c.id AND m.label_id=$11 AND l.kind='group'))
      AND ($12::uuid IS NULL OR EXISTS (
        SELECT FROM customer_labels m JOIN labels l ON l.id=m.label_id
        WHERE m.account_id=c.account_id AND m.customer_id=c.id AND m.label_id=$12 AND l.kind='tag'))
      ORDER BY ${order} c.name, c.id LIMIT $9 OFFSET $10`,
      [accountId, q, digits, consent, contract, product, inactiveDays === 'never' ? null : inactiveDays,
        inactiveDays === 'never', exporting ? 10001 : limit, exporting ? 0 : offset, groupId, tagId]);
    return result.rows;
  }
  app.get('/customers', req => directory(req.accountId, req.query));
  // One snapshot across all pages. Do not silently truncate or return consultation data.
  app.get('/customers/export', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const rows = await directory(req.accountId, req.query, true);
    if (rows.length > 10000) return reply.code(422).send({ error: '필터로 고객을 1만 명 이하로 좁혀 주세요.' });
    return rows.map(({ name, phone, email }) => ({ name, phone, email }));
  });

  app.post('/customers', async (req, reply) => {
    const { name, phone, email } = customer.parse(req.body);
    const { id } = newId.parse(req.query);
    // A recorded consent belongs to the saved phone number, so a repeated save must not replace it.
    const result = await pool.query(`
      INSERT INTO customers (id, account_id, name, phone, email, profile_version) VALUES ($1, $2, $3, $4, $5, $1)
      ON CONFLICT (id) DO UPDATE SET name=excluded.name, phone=excluded.phone, email=excluded.email
        WHERE customers.account_id=excluded.account_id AND (
          (customers.name, customers.phone, customers.email) IS NOT DISTINCT FROM (excluded.name, excluded.phone, excluded.email)
          OR (customers.marketing_consent='unknown' AND customers.profile_version=customers.id))
      RETURNING id, name, phone, email`, [id, req.accountId, name, phone, email]);
    if (!result.rowCount) return reply.code(409).send({ error: '이미 저장된 고객이에요. 고객 수첩에서 확인해 주세요.' });
    return reply.code(201).send(result.rows[0]);
  });

  const path = '/customers/:customerId';
  app.get(path, async req => {
    const { customerId } = customerParams.parse(req.params);
    return found((await pool.query(
      'SELECT id, name, phone, email, profile_version AS version FROM customers WHERE account_id = $1 AND id = $2',
      [req.accountId, customerId]
    )).rows);
  });
  app.put(path, async (req, reply) => {
    const { customerId } = customerParams.parse(req.params);
    const { name, phone, email } = customer.parse(req.body);
    const { version } = versionGuard.parse(req.query);
    const result = await pool.query(`
      UPDATE customers SET name = $3, phone = $4, email = $5,
        (marketing_consent, marketing_consent_method, marketing_consent_confirmed_at) = (
          SELECT CASE WHEN same_phone THEN marketing_consent ELSE 'unknown' END,
                 CASE WHEN same_phone THEN marketing_consent_method END,
                 CASE WHEN same_phone THEN marketing_consent_confirmed_at END
          FROM (SELECT ${matchesStoredPhone('$4')} AS same_phone) AS comparison
        )
      WHERE account_id = $1 AND id = $2 AND profile_version = $6::uuid
      RETURNING id, name, phone, email, profile_version AS version`,
      [req.accountId, customerId, name, phone, email, version]);
    if (result.rowCount) return result.rows[0];
    found((await pool.query('SELECT id FROM customers WHERE account_id=$1 AND id=$2', [req.accountId,customerId])).rows);
    return reply.code(409).send({error:'고객 정보가 변경됐어요. 최신 정보를 확인한 뒤 다시 수정해 주세요.'});
  });
  app.get(path + '/deletion-preview', async req => {
    const { customerId } = customerParams.parse(req.params);
    return found((await pool.query(`
      SELECT c.name, c.deletion_version AS version,
             (SELECT count(*)::int FROM notes WHERE account_id=c.account_id AND customer_id=c.id) AS notes,
             (SELECT count(*)::int FROM tasks WHERE account_id=c.account_id AND customer_id=c.id) AS tasks,
             (SELECT count(*)::int FROM events WHERE account_id=c.account_id AND customer_id=c.id) AS events
      FROM customers c WHERE account_id=$1 AND id=$2`, [req.accountId, customerId])).rows);
  });
  app.delete(path, async (req, reply) => {
    const { customerId } = customerParams.parse(req.params);
    const { version } = versionGuard.parse(req.query);
    const result = await pool.query(`
      DELETE FROM customers WHERE account_id=$1 AND id=$2 AND deletion_version = $3::uuid`,
      [req.accountId, customerId, version]);
    if (!result.rowCount) {
      found((await pool.query('SELECT id FROM customers WHERE account_id=$1 AND id=$2',[req.accountId,customerId])).rows);
      return reply.code(409).send({error:'고객 기록이 바뀌어 삭제하지 않았어요. 최신 기록을 확인해 주세요.'});
    }
    return reply.code(204).send();
  });
}
