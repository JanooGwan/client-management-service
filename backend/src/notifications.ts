import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { visibleSchedules } from './monthly.ts';

const changes = z.strictObject({
  keys: z.array(z.string().regex(/^[0-9a-f]{64}$/)).min(1).max(200),
  read: z.boolean()
});

type Item = {
  kind: 'event' | 'contract' | 'monthly';
  id: string;
  key: string;
  title: string;
  state: string;
  dueAt: string;
  customerId?: string;
  customerName?: string;
  days?: number;
  month?: string;
};

function key(...parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

async function collect(pool: pg.Pool, account: string, at: Date) {
  const [events, contracts, schedules] = await Promise.all([
    pool.query(`SELECT e.id, e.customer_id, c.name, e.title, e.starts_at, e.ends_at, e.xmin::text AS revision
      FROM events e JOIN customers c ON (c.account_id,c.id)=(e.account_id,e.customer_id)
      WHERE e.account_id=$1 AND e.ends_at >= $2::timestamptz - interval '168 hours'
        AND e.starts_at <= $2::timestamptz + interval '24 hours'`,[account,at]),
    pool.query(`WITH today AS (SELECT ($2::timestamptz AT TIME ZONE 'Asia/Seoul')::date AS day)
      SELECT k.id, k.customer_id, c.name, k.product, k.expires_on::text AS expiry,
        k.expires_on - today.day AS days, k.xmin::text AS revision
      FROM customer_contracts k JOIN customers c ON (c.account_id,c.id)=(k.account_id,k.customer_id)
      CROSS JOIN today
      WHERE k.account_id=$1 AND k.status='active' AND k.expires_on BETWEEN today.day - 30 AND today.day + 30`,[account,at]),
    visibleSchedules(pool,account,at)
  ]);
  const items: Item[] = [];
  for (const e of events.rows) {
    items.push({
      kind:'event', id:e.id, key:key('event',e.id,e.revision),
      customerId:e.customer_id, customerName:e.name, title:e.title,
      state:e.ends_at < at ? 'past' : e.starts_at <= at ? 'ongoing' : 'upcoming',
      dueAt:e.starts_at.toISOString()
    });
  }
  for (const c of contracts.rows) {
    items.push({
      kind:'contract', id:c.id, key:key('contract',c.id,c.revision),
      customerId:c.customer_id, customerName:c.name, title:c.product, days:c.days,
      state:c.days < 0 ? 'expired' : 'expiring', dueAt:c.expiry+'T00:00:00+09:00'
    });
  }
  for (const s of schedules) {
    if (!s.attention && !(s.mode === 'automatic' && s.state === 'awaiting_approval')) continue;
    items.push({
      kind:'monthly', id:s.id, key:key('monthly',s.id,s.month,s.state), title:s.name,
      state:s.state, month:s.month, dueAt:s.due_at
    });
  }
  return items;
}

export function notificationRoutes(app: FastifyInstance, pool: pg.Pool, now = () => new Date()) {
  app.get('/notifications', async req => {
    const {summary} = z.object({summary:z.enum(['true','false']).optional()}).parse(req.query);
    const account = req.accountId;
    const at = now();
    const items = await collect(pool,account,at);
    const reads = await pool.query<{key:string}>(
      'SELECT key FROM notification_reads WHERE account_id=$1 AND key=ANY($2)',[account,items.map(i => i.key)]);
    const seen = new Set(reads.rows.map(row => row.key));
    const unread = items.filter(item => !seen.has(item.key)).length;
    const attention = items.filter(item => item.kind === 'monthly' && item.state !== 'awaiting_approval').length;
    if (summary === 'true') return {unread,attention};
    return {unread,attention,items:items.map(item => ({...item,read:seen.has(item.key)}))};
  });

  app.put('/notifications/read', async (req,reply) => {
    const {keys,read} = changes.parse(req.body);
    const account = req.accountId;
    // Rebuild from owned sources. A stale or foreign item rejects the whole selection.
    const wanted = new Set(keys);
    const items = (await collect(pool,account,now())).filter(item => wanted.has(item.key));
    if (items.length !== wanted.size) return reply.code(404).send({error:'알림이 바뀌었어요. 새로고침해 주세요.'});
    if (read) {
      const ids = (kind:Item['kind']) => items.map(item => item.kind === kind ? item.id : null);
      await pool.query(`INSERT INTO notification_reads(account_id,key,event_id,contract_id,schedule_id)
        SELECT $1, * FROM unnest($2::text[],$3::uuid[],$4::uuid[],$5::uuid[])
        ON CONFLICT DO NOTHING`,[account,items.map(item => item.key),ids('event'),ids('contract'),ids('monthly')]);
    } else {
      await pool.query('DELETE FROM notification_reads WHERE account_id=$1 AND key=ANY($2)',[account,keys]);
    }
    return reply.code(204).send();
  });
}
