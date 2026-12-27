import type { FastifyInstance, FastifyReply } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { customerParams, found, newId, page, versionGuard } from './customers.ts';

const timestamp = z.iso.datetime({ offset: true })
  .refine(value => Number.isFinite(Date.parse(value)), '시간대를 확인하세요.')
  .transform(value => new Date(value).toISOString())
  // PostgreSQL rejects year 0, and an offset can move a valid year outside 0001-9999.
  .refine(value => /^(?!0000)\d{4}-/.test(value), '연도를 확인하세요.');
const title = z.string().trim().min(1).max(240);
const notes = z.strictObject({ body: z.string().trim().min(1).max(10000), consulted_at: timestamp });
const tasks = z.strictObject({ title, completed: z.boolean().default(false) });
const events = z.strictObject({ title, starts_at: timestamp, ends_at: timestamp })
  .refine(event => Date.parse(event.ends_at) >= Date.parse(event.starts_at), '종료 시각을 확인하세요.');

// Upcoming events first, nearest at the top, then past events from the most recent.
const nearest = `(ends_at < now()), CASE WHEN ends_at >= now() THEN starts_at END, starts_at DESC`;
const resources = [
  { table: 'notes', schema: notes, fields: ['body', 'consulted_at'], extra: ', created_at', order: 'consulted_at DESC' },
  { table: 'tasks', schema: tasks, fields: ['title', 'completed'], extra: ', created_at', order: 'completed, created_at DESC' },
  { table: 'events', schema: events, fields: ['title', 'starts_at', 'ends_at'], extra: '', order: 'starts_at' }
] as const;
const recordParams = customerParams.extend({ recordId: z.uuid() });

export function recordRoutes(app: FastifyInstance, pool: pg.Pool) {
  for (const { table, schema, fields, extra, order } of resources) {
    // SQL identifiers come exclusively from the fixed resource definitions above.
    const columns = fields.join(', ');
    const projection = 'id, customer_id, version, ' + columns + extra;
    const scope = 'account_id = $1 AND customer_id = $2 AND id = $3';
    const collection = '/customers/:customerId/' + table;
    const item = collection + '/:recordId';
    const placeholders = fields.map((_, i) => '$' + (i + 4)).join(', ');

    // A no-op UPDATE would change xmin and revive a read event notification.
    // If the write skipped a row, distinguish an identical retry from a conflict or missing record.
    async function skippedWrite(reply: FastifyReply, params: unknown[], version?: string, data?: Record<string, unknown>) {
      const same = data ? `(${columns}) = (${placeholders})` : 'false';
      const { unchanged, ...record } = found((await pool.query(
        `SELECT ${projection}, ${same} AS unchanged FROM ${table} WHERE ${scope}`,
        data ? [...params, ...fields.map(field => data[field])] : params)).rows);
      if (unchanged) return record;
      return reply.code(409).send({ error: version
        ? '다른 곳에서 먼저 바꾼 기록이에요. 최신 내용을 확인해 주세요.'
        : '화면이 오래됐어요. 내용을 복사해 두고 새로고침한 뒤 다시 저장해 주세요.' });
    }

    app.get(collection, async req => {
      const { customerId } = customerParams.parse(req.params);
      const { limit, offset } = page.parse(req.query);
      const from = table === 'events' ? z.object({ from: timestamp.optional() }).parse(req.query).from : undefined;
      const owner = [req.accountId, customerId];
      found((await pool.query('SELECT id FROM customers WHERE account_id=$1 AND id=$2', owner)).rows);
      return (await pool.query(`
        SELECT ${projection} FROM ${table} WHERE account_id=$1 AND customer_id=$2
          ${from ? 'AND ends_at >= $5' : ''}
        ORDER BY ${table === 'events' && !from ? nearest : order}, id LIMIT $3 OFFSET $4`, [...owner, limit, offset, ...(from ? [from] : [])])).rows;
    });
    app.post(collection, async (req, reply) => {
      const { customerId } = customerParams.parse(req.params);
      const data: Record<string, unknown> = schema.parse(req.body);
      const { id } = newId.parse(req.query);
      const params = [req.accountId, customerId, id];
      const { rows } = await pool.query(`
        INSERT INTO ${table} (account_id, customer_id, id, version, ${columns})
        SELECT account_id, id, $3, $3, ${placeholders} FROM customers WHERE account_id=$1 AND id=$2
        ON CONFLICT (id) DO UPDATE SET ${fields.map(field => field + '=excluded.' + field).join(', ')}
          WHERE (${table}.account_id, ${table}.customer_id) = (excluded.account_id, excluded.customer_id)
            AND ${table}.version=${table}.id AND (${fields.map(field => table + '.' + field)}) <> (${placeholders})
        RETURNING ${projection}`, [...params, ...fields.map(field => data[field])]);
      reply.code(201);
      return rows[0] ?? skippedWrite(reply, params, id, data);
    });
    app.get(item, async req => {
      const { customerId, recordId } = recordParams.parse(req.params);
      return found((await pool.query(`SELECT ${projection} FROM ${table} WHERE ${scope}`,
        [req.accountId, customerId, recordId])).rows);
    });
    app.put(item, async (req, reply) => {
      const { customerId, recordId } = recordParams.parse(req.params);
      const data: Record<string, unknown> = schema.parse(req.body);
      const { version } = versionGuard.parse(req.query);
      const params = [req.accountId, customerId, recordId];
      const values = fields.map((_, i) => '$' + (i + 5)).join(', ');
      const { rows } = await pool.query(`
        UPDATE ${table} SET (${columns}) = ROW(${values})
        WHERE ${scope} AND version=$4::uuid AND (${columns}) <> (${values}) RETURNING ${projection}`,
        [...params, version, ...fields.map(field => data[field])]);
      return rows[0] ?? skippedWrite(reply, params, version, data);
    });
    app.delete(item, async (req, reply) => {
      const { customerId, recordId } = recordParams.parse(req.params);
      const { version } = versionGuard.parse(req.query);
      const params = [req.accountId, customerId, recordId];
      const { rowCount } = await pool.query(`DELETE FROM ${table} WHERE ${scope} AND version=$4::uuid`, [...params, version]);
      if (!rowCount) return skippedWrite(reply, params, version);
      return reply.code(204).send();
    });
  }

  app.get('/customers/:customerId/timeline', async req => {
    const { customerId } = customerParams.parse(req.params);
    const { limit, offset } = page.parse(req.query);
    const owner = [req.accountId, customerId];
    found((await pool.query('SELECT id FROM customers WHERE account_id=$1 AND id=$2', owner)).rows);
    return (await pool.query(`
      SELECT 'notes' AS kind,id,customer_id,version,consulted_at AS moment,body,consulted_at,
             NULL::text AS title,NULL::boolean AS completed,NULL::timestamptz AS starts_at,NULL::timestamptz AS ends_at
        FROM notes WHERE account_id=$1 AND customer_id=$2
      UNION ALL
      SELECT 'tasks',id,customer_id,version,created_at,NULL,NULL,title,completed,NULL,NULL
        FROM tasks WHERE account_id=$1 AND customer_id=$2
      UNION ALL
      SELECT 'events',id,customer_id,version,starts_at,NULL,NULL,title,NULL,starts_at,ends_at
        FROM events WHERE account_id=$1 AND customer_id=$2
      ORDER BY moment DESC,kind,id LIMIT $3 OFFSET $4`, [...owner, limit, offset])).rows;
  });

  const calendar = page.extend({ from: timestamp.optional(), to: timestamp.optional() })
    .refine(range => !range.from || !range.to || Date.parse(range.from) < Date.parse(range.to));
  app.get('/open-tasks', async req => {
    const { limit, offset } = page.parse(req.query);
    return (await pool.query(`
      SELECT t.id, t.customer_id, c.name AS customer_name, t.title
      FROM tasks t JOIN customers c ON (c.account_id, c.id) = (t.account_id, t.customer_id)
      WHERE t.account_id=$1 AND NOT t.completed
      ORDER BY t.created_at, t.id LIMIT $2 OFFSET $3`, [req.accountId, limit, offset])).rows;
  });
  app.post('/open-tasks/:id/complete', async (req, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    found((await pool.query('UPDATE tasks SET completed=true WHERE account_id=$1 AND id=$2 RETURNING id',
      [req.accountId, id])).rows);
    return reply.code(204).send();
  });

  app.get('/events', async req => {
    const { from, to, limit, offset } = calendar.parse(req.query);
    return (await pool.query(`
      SELECT e.id, e.customer_id, e.version, c.name AS customer_name, e.title, e.starts_at, e.ends_at
      FROM events e JOIN customers c ON (c.account_id, c.id) = (e.account_id, e.customer_id)
      WHERE e.account_id=$1 AND ($2::timestamptz IS NULL OR e.ends_at >= $2)
        AND ($3::timestamptz IS NULL OR e.starts_at < $3)
      ORDER BY ${from ? 'e.starts_at' : nearest}, e.id LIMIT $4 OFFSET $5`, [req.accountId, from, to, limit, offset])).rows;
  });
}
