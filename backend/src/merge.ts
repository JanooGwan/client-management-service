import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { page } from './customers.ts';

const version = z.strictObject({id:z.uuid(),revision:z.string().regex(/^\d{1,10}$/)});
const selection = z.strictObject({keep:version,remove:version}).refine(pair=>pair.keep.id !== pair.remove.id);
const priority = ['opted_out','unknown','consented'];

export function mergeRoutes(app: FastifyInstance, pool: pg.Pool) {
  app.get('/customers/duplicates', async req => {
    const {limit,offset} = page.parse(req.query);
    return (await pool.query(`
      WITH duplicates AS (
        SELECT normalize_kr_mobile(phone) AS mobile FROM customers
        WHERE account_id=$1 AND normalize_kr_mobile(phone) IS NOT NULL
        GROUP BY 1 HAVING count(*)>1 ORDER BY 1 LIMIT $2 OFFSET $3
      )
      SELECT d.mobile, json_agg(json_build_object(
        'id',c.id,'name',c.name,'email',c.email,'consent',c.marketing_consent,
        'revision',c.xmin::text,
        'contracts',(SELECT count(*) FROM customer_contracts WHERE account_id=$1 AND customer_id=c.id),
        'notes',(SELECT count(*) FROM notes WHERE account_id=$1 AND customer_id=c.id)
      ) ORDER BY c.name,c.id) AS customers
      FROM duplicates d JOIN customers c ON c.account_id=$1 AND normalize_kr_mobile(c.phone)=d.mobile
      GROUP BY d.mobile ORDER BY d.mobile`,[req.accountId,limit,offset])).rows;
  });

  app.post('/customers/merge', async (req,reply) => {
    const {keep,remove} = selection.parse(req.body);
    const account = req.accountId;
    const args = [account,keep.id,remove.id];
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const {rows} = await db.query(`SELECT id,normalize_kr_mobile(phone) AS mobile, xmin::text AS revision,
        marketing_consent AS consent FROM customers
        WHERE account_id=$1 AND id IN ($2,$3) ORDER BY id FOR UPDATE`,args);
      const target = rows.find(r=>r.id===keep.id);
      const source = rows.find(r=>r.id===remove.id);
      if (!target || !source) throw Object.assign(new Error(),{statusCode:404});
      if (!target.mobile || target.mobile !== source.mobile ||
          target.revision !== keep.revision || source.revision !== remove.revision) {
        await db.query('ROLLBACK');
        return reply.code(409).send({error:'고객 정보가 달라졌어요. 다시 확인해 주세요.'});
      }

      // Never elevate consent. Copy the whole evidence tuple from the more restrictive record.
      const evidence = priority.indexOf(source.consent) < priority.indexOf(target.consent) ? remove.id : keep.id;
      await db.query(`UPDATE customers c SET merge_version=gen_random_uuid(), email=coalesce(c.email,source.email),
        marketing_consent=e.marketing_consent, marketing_consent_method=e.marketing_consent_method,
        marketing_consent_confirmed_at=e.marketing_consent_confirmed_at
        FROM customers source, customers e
        WHERE c.account_id=$1 AND c.id=$2 AND source.account_id=$1 AND source.id=$3 AND e.account_id=$1 AND e.id=$4`,
        [...args,evidence]);
      for (const table of ['notes','tasks','events','customer_contracts']) {
        await db.query('UPDATE '+table+' SET customer_id=$2 WHERE account_id=$1 AND customer_id=$3',args);
      }
      await db.query(`INSERT INTO customer_labels(account_id,label_id,customer_id)
        SELECT account_id,label_id,$2 FROM customer_labels WHERE account_id=$1 AND customer_id=$3
        ON CONFLICT DO NOTHING`,args);
      // Keep the previous-month comparison linked without changing recipient or outcome counts.
      await db.query(`UPDATE message_attempts a SET recipient_ids=ARRAY(
        SELECT DISTINCT CASE WHEN id=$3 THEN $2::uuid ELSE id END FROM unnest(a.recipient_ids) id)
        FROM message_campaigns c WHERE c.account_id=$1 AND c.id=a.campaign_id AND $3=ANY(a.recipient_ids)`,args);
      await db.query('DELETE FROM customers WHERE account_id=$1 AND id=$2',[account,remove.id]);
      await db.query('COMMIT');
      return reply.code(204).send();
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally { db.release(); }
  });
}
