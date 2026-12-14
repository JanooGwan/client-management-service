import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { customerParams, found } from './customers.ts';

const params = z.object({id:z.uuid()});
const rename = z.strictObject({name:z.string().trim().min(1).max(40)});
const create = rename.extend({kind:z.enum(['group','tag'])});
const change = z.strictObject({ids:z.array(z.uuid()).min(1).max(200), add:z.boolean()});

export function labelRoutes(app: FastifyInstance, pool: pg.Pool) {
  app.get('/labels', async req => (await pool.query(`
    SELECT l.id,l.kind,l.name,count(m.customer_id)::int AS count
    FROM labels l LEFT JOIN customer_labels m ON m.account_id=l.account_id AND m.label_id=l.id
    WHERE l.account_id=$1 GROUP BY l.id ORDER BY l.kind,l.name`,[req.accountId])).rows);

  app.get('/customers/:customerId/labels', async req => {
    const {customerId} = customerParams.parse(req.params);
    return found((await pool.query(`
      SELECT ARRAY(SELECT label_id FROM customer_labels WHERE account_id=$1 AND customer_id=$2) AS ids
      FROM customers WHERE account_id=$1 AND id=$2`,[req.accountId,customerId])).rows).ids;
  });

  app.post('/labels', async (req,reply) => {
    const {name,kind} = create.parse(req.body);
    const result = await pool.query(`INSERT INTO labels(account_id,kind,name) VALUES ($1,$2,$3)
      ON CONFLICT DO NOTHING RETURNING id,kind,name`,[req.accountId,kind,name]);
    if (!result.rowCount) return reply.code(409).send({error:'이미 사용 중인 이름이에요.'});
    return reply.code(201).send(result.rows[0]);
  });

  app.patch('/labels/:id', async (req,reply) => {
    const {id} = params.parse(req.params);
    const {name} = rename.parse(req.body);
    try {
      found((await pool.query('UPDATE labels SET name=$3 WHERE account_id=$1 AND id=$2 RETURNING id',
        [req.accountId,id,name])).rows);
    } catch (error) {
      if ((error as {code?:string}).code === '23505') return reply.code(409).send({error:'이미 사용 중인 이름이에요.'});
      throw error;
    }
    return reply.code(204).send();
  });

  app.delete('/labels/:id', async (req,reply) => {
    const {id} = params.parse(req.params);
    found((await pool.query('DELETE FROM labels WHERE account_id=$1 AND id=$2 RETURNING id',[req.accountId,id])).rows);
    return reply.code(204).send();
  });

  app.put('/labels/:id/members', async (req,reply) => {
    const {id} = params.parse(req.params);
    const {ids,add} = change.parse(req.body);
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      found((await db.query('SELECT id FROM labels WHERE account_id=$1 AND id=$2 FOR KEY SHARE',[req.accountId,id])).rows);
      const members = await db.query('SELECT id FROM customers WHERE account_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE',
        [req.accountId,ids]);
      if (members.rowCount !== new Set(ids).size) throw Object.assign(new Error(),{statusCode:404});
      await db.query(add
        ? 'INSERT INTO customer_labels SELECT $1,$2,unnest($3::uuid[]) ON CONFLICT DO NOTHING'
        : 'DELETE FROM customer_labels WHERE account_id=$1 AND label_id=$2 AND customer_id=ANY($3)',
        [req.accountId,id,ids]);
      await db.query('COMMIT');
      return reply.code(204).send();
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally { db.release(); }
  });
}
