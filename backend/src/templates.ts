import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { campaignAudience, campaignBody } from './dispatch.ts';

const scope = campaignAudience.pick({purpose: true});
const template = scope.extend({ name: z.string().trim().min(1).max(50), body: campaignBody });
const params = z.strictObject({id:z.uuid()});
const missing = { error: '저장한 문구를 찾을 수 없어요.' };

export function templateRoutes(api: FastifyInstance, pool: pg.Pool) {
  const path = '/messaging/templates';
  api.get(path, async req => {
    const { purpose } = scope.parse(req.query);
    return (await pool.query(`SELECT id,name,body FROM message_templates
      WHERE account_id=$1 AND purpose=$2 ORDER BY updated_at DESC,name`, [req.accountId, purpose])).rows;
  });
  api.post(path, async (req, reply) => {
    const { purpose, name, body } = template.parse(req.body);
    const result = await pool.query(`INSERT INTO message_templates(account_id,purpose,name,body)
      VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id,name,body`, [req.accountId,purpose,name,body]);
    if (!result.rowCount) return reply.code(409).send({ error: '이미 사용 중인 이름이에요. 다른 이름으로 저장해 주세요.' });
    return reply.code(201).send(result.rows[0]);
  });
  api.put(path + '/:id', async (req, reply) => {
    const { id } = params.parse(req.params);
    const { purpose, body } = scope.extend({body: campaignBody}).parse(req.body);
    const result = await pool.query(`UPDATE message_templates SET body=$4,updated_at=now()
      WHERE account_id=$1 AND purpose=$2 AND id=$3 RETURNING id,name,body`, [req.accountId,purpose,id,body]);
    if (!result.rowCount) return reply.code(404).send(missing);
    return result.rows[0];
  });
  api.delete(path + '/:id', async (req, reply) => {
    const { id } = params.parse(req.params);
    const result = await pool.query('DELETE FROM message_templates WHERE account_id=$1 AND id=$2', [req.accountId,id]);
    if (!result.rowCount) return reply.code(404).send(missing);
    return reply.code(204).send();
  });
}
