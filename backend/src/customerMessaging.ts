import { mergeRoutes } from './merge.ts';
import { labelRoutes } from './labels.ts';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { customerParams, found, matchesStoredPhone, newId, versionGuard } from './customers.ts';

const importBody = z.strictObject({
  groupId: z.uuid().optional(),
  contacts: z.array(z.strictObject({
    name: z.string().trim().min(1).max(160),
    email: z.email().max(254).optional(),
    phone: z.string().max(40)
  })).min(1).max(200)
});
const expiresOn = z.iso.date().refine(value => !value.startsWith('0000')).nullish();
const contractBody = z.strictObject({ product: z.string().trim().min(1).max(160), expiresOn });
const contractUpdate = z.strictObject({ status: z.enum(['active', 'cancelled']).optional(), expiresOn })
  .refine(change => change.status !== undefined || change.expiresOn !== undefined);
const contractParams = customerParams.extend({ contractId: z.uuid() });
const expectedPhone = z.string().max(40).nullish();
const consentBody = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('unknown'), method: z.string().max(120).nullish(), expectedPhone }),
  z.strictObject({
    status: z.enum(['consented', 'opted_out']),
    method: z.string().trim().min(1).max(120),
    expectedPhone
  })
]);

export function customerMessagingRoutes(app: FastifyInstance, pool: pg.Pool) {
  labelRoutes(app, pool);
  mergeRoutes(app, pool);
  app.post('/customers/import/check', async req => {
    const {phones} = z.strictObject({phones:z.array(z.string().max(40)).min(1).max(1000)}).parse(req.body);
    const result = await pool.query(`SELECT DISTINCT normalize_kr_mobile(phone) AS mobile FROM customers
      WHERE account_id=$1 AND normalize_kr_mobile(phone) IN
        (SELECT normalize_kr_mobile(value) FROM unnest($2::text[]) AS value)`,[req.accountId,phones]);
    return result.rows.map(r => r.mobile);
  });
  app.post('/customers/import', { bodyLimit: 256 * 1024 }, async req => {
    const { contacts, groupId } = importBody.parse(req.body);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize imports for this account. The next statement sees the preceding import's commit.
      found((await client.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE', [req.accountId])).rows);
      if (groupId) found((await client.query(
        "SELECT id FROM labels WHERE account_id=$1 AND id=$2 AND kind='group' FOR KEY SHARE",
        [req.accountId,groupId])).rows);
      const result = await client.query(`
        WITH input AS (
          SELECT name, normalize_kr_mobile(phone) AS phone, email, ordinal
          FROM unnest($2::text[], $3::text[], $4::text[]) WITH ORDINALITY AS items(name, phone, email, ordinal)
        ), unique_contacts AS (
          SELECT DISTINCT ON (phone) name, phone, email FROM input
          WHERE phone IS NOT NULL ORDER BY phone, ordinal
        )
        INSERT INTO customers (account_id, name, phone, email)
        SELECT $1, candidate.name, candidate.phone, candidate.email FROM unique_contacts candidate
        WHERE NOT EXISTS (
          SELECT 1 FROM customers c
          WHERE c.account_id=$1 AND normalize_kr_mobile(c.phone)=candidate.phone
        ) RETURNING id`, [req.accountId, contacts.map(c => c.name), contacts.map(c => c.phone), contacts.map(c => c.email ?? null)]);
      if (groupId) await client.query('INSERT INTO customer_labels SELECT $1,$2,unnest($3::uuid[])',
        [req.accountId,groupId,result.rows.map(r => r.id)]);
      await client.query('COMMIT');
      const added = result.rowCount ?? 0;
      return { added, skipped: contacts.length - added };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  const path = '/customers/:customerId';
  app.get(path + '/messaging', async req => {
    const { customerId } = customerParams.parse(req.params);
    return found((await pool.query(`
      SELECT c.consent_version AS version,
             EXISTS (SELECT FROM blocked_numbers b
               WHERE b.account_id=c.account_id AND b.number=normalize_kr_mobile(c.phone)) AS blocked,
             json_build_object('status', c.marketing_consent, 'method', c.marketing_consent_method,
               'confirmed_at', c.marketing_consent_confirmed_at) AS consent,
             COALESCE((
               SELECT json_agg(json_build_object('id', k.id, 'product', k.product, 'status', k.status, 'expiresOn', k.expires_on)
                               ORDER BY k.product, k.id)
               FROM customer_contracts k WHERE k.account_id=c.account_id AND k.customer_id=c.id
             ), '[]'::json) AS contracts
      FROM customers c WHERE c.account_id=$1 AND c.id=$2`, [req.accountId, customerId])).rows);
  });

  app.put(path + '/consent', async (req, reply) => {
    const { customerId } = customerParams.parse(req.params);
    const { version } = versionGuard.parse(req.query);
    const { status, method, expectedPhone } = consentBody.parse(req.body);
    const result = await pool.query(`
      UPDATE customers SET marketing_consent=$3, marketing_consent_method=$4,
             marketing_consent_confirmed_at=CASE
               WHEN $3='unknown' THEN NULL
               -- Another customer sharing this number may have reversed the last decision.
               WHEN marketing_consent=$3 AND marketing_consent_method=$4 AND (
                 normalize_kr_mobile(customers.phone) IS NULL OR ($3='opted_out') = EXISTS (
                   SELECT FROM blocked_numbers b WHERE b.account_id=$1 AND b.number=normalize_kr_mobile(customers.phone)
                 )
               ) THEN marketing_consent_confirmed_at
               ELSE now()
             END
      WHERE account_id=$1 AND id=$2 AND ($5::boolean OR ${matchesStoredPhone('$6')})
        AND consent_version = $7::uuid
      RETURNING json_build_object('status', marketing_consent, 'method', marketing_consent_method,
                                  'confirmed_at', marketing_consent_confirmed_at) AS consent`,
      [req.accountId, customerId, status, status === 'unknown' ? null : method, expectedPhone === undefined, expectedPhone, version]);
    if (result.rowCount) return result.rows[0].consent;
    found((await pool.query('SELECT id FROM customers WHERE account_id=$1 AND id=$2', [req.accountId, customerId])).rows);
    return reply.code(409).send({ error: '고객 정보가 바뀌었어요. 전화번호와 수신 상태를 다시 확인해 주세요.' });
  });

  const contractFields = 'id, product, status, expires_on::text AS "expiresOn"';
  const contractScope = 'account_id=$1 AND customer_id=$2 AND id=$3';
  app.post(path + '/contracts', async (req, reply) => {
    const { customerId } = customerParams.parse(req.params);
    const { product, expiresOn } = contractBody.parse(req.body);
    const { id } = newId.parse(req.query);
    const contract = (await pool.query(`
      INSERT INTO customer_contracts AS k (account_id, customer_id, product, expires_on, id, version)
      SELECT account_id, id, $3, $4, $5, $5 FROM customers WHERE account_id=$1 AND id=$2
      ON CONFLICT (id) DO UPDATE SET product=excluded.product, expires_on=excluded.expires_on
        WHERE (k.account_id, k.customer_id) = (excluded.account_id, excluded.customer_id)
          AND k.version=k.id AND (k.product, k.expires_on) IS DISTINCT FROM (excluded.product, excluded.expires_on)
      RETURNING ${contractFields}`, [req.accountId, customerId, product, expiresOn, id])).rows[0];
    if (!contract) {
      // Return an identical retry without changing xmin, which identifies the expiry notification.
      const saved = found((await pool.query(`SELECT ${contractFields} FROM customer_contracts WHERE ${contractScope}`,
        [req.accountId, customerId, id])).rows);
      if (saved.product === product && saved.expiresOn === (expiresOn ?? null)) return reply.code(201).send(saved);
      return reply.code(409).send({ error: '이미 저장된 계약이에요. 창을 닫고 계약 목록을 확인해 주세요.' });
    }
    return reply.code(201).send(contract);
  });

  app.patch(path + '/contracts/:contractId', async req => {
    const { customerId, contractId } = contractParams.parse(req.params);
    const { status, expiresOn } = contractUpdate.parse(req.body);
    const params = [req.accountId, customerId, contractId];
    const { rows } = await pool.query(`
      UPDATE customer_contracts SET status=coalesce($4,status),
        expires_on=CASE WHEN $5 THEN $6::date ELSE expires_on END
      WHERE ${contractScope} AND (status <> $4 OR ($5 AND expires_on IS DISTINCT FROM $6::date))
      RETURNING ${contractFields}`, [...params, status, expiresOn !== undefined, expiresOn]);
    return rows[0] ?? found((await pool.query(`SELECT ${contractFields} FROM customer_contracts WHERE ${contractScope}`, params)).rows);
  });
}
