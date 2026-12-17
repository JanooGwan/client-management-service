import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { page } from './customers.ts';
import { logError } from './log.ts';

// PostgreSQL cannot keep these characters as JSON, and its error would quote the message.
const storable = (text: string) => !/\0|[\uD800-\uDFFF]/u.test(text);
export const campaignAudience = z.strictObject({
  purpose: z.enum(['notice', 'promotion']),
  product: z.string().trim().min(1).max(160).refine(storable).optional()
});
export const campaignBody = z.string().trim().min(1).max(1000).refine(storable);
const directAudience = campaignAudience.extend({ groupId: z.uuid().optional() });
const campaignInput = directAudience.extend({ body: campaignBody, requestId: z.uuid() });
type Audience = z.infer<typeof directAudience>;
type Campaign = z.infer<typeof campaignInput>;
type Source = 'manual' | 'monthly';
type Outcome = 'accepted' | 'failed' | 'uncertain';
/** True once the server is shutting down. The current recipient is finished and the rest is left to the next server. */
export type Stopped = () => boolean;
type Submission = { from: string; to: string; body: string; subject?: string; reference?: string };
export type SmsTransport = {
  send(message: Submission): Promise<Outcome | { outcome: Outcome; providerId?: string }>;
};

export class DispatchError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 409) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function configuredTransport(): SmsTransport | null {
  const key = process.env.SOLAPI_API_KEY;
  const secret = process.env.SOLAPI_API_SECRET;
  return key && secret ? solapiTransport(key, secret) : null;
}

// The provider reports registration separately from final carrier delivery.
export function solapiTransport(key: string, secret: string, submit = fetch): SmsTransport {
  return {
    async send({ from, to, body, subject, reference }) {
      const date = new Date().toISOString();
      const salt = randomBytes(16).toString('hex');
      const signature = createHmac('sha256', secret).update(date + salt).digest('hex');
      const response = await submit('https://api.solapi.com/messages/v4/send-many/fast', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `HMAC-SHA256 apiKey=${key}, date=${date}, salt=${salt}, signature=${signature}`
        },
        body: JSON.stringify({
          messages: [{ from, to, text: body, subject, customFields: reference ? { meetlyAttempt: reference } : undefined }],
          showMessageList: true
        })
      });
      if (!response.ok) {
        // The provider's message can quote the recipient, so keep only its error name.
        const problem = await response.json().catch(() => null) as { errorCode?: unknown } | null;
        logError('문자 발송 업체 오류', { code: problem?.errorCode }, { status: response.status });
        return [400, 401, 403, 404, 413, 422, 429].includes(response.status) ? 'failed' : 'uncertain';
      }
      const result = z.object({
        failedMessageList: z.array(z.unknown()),
        groupInfo: z.object({ count: z.object({ total: z.number(), registeredSuccess: z.number(), registeredFailed: z.number() }) }),
        messageList: z.array(z.object({ messageId: z.string().min(1) })).optional()
      }).safeParse(await response.json());
      if (!result.success) return 'uncertain';
      const { groupInfo: { count }, failedMessageList, messageList } = result.data;
      if (count.total === 1 && count.registeredFailed === 1 && !count.registeredSuccess) return 'failed';
      if (count.total === 1 && count.registeredSuccess === 1 && !count.registeredFailed && !failedMessageList.length) {
        return { outcome: 'accepted', providerId: messageList?.[0]?.messageId };
      }
      return 'uncertain';
    }
  };
}

type Db = pg.Pool | pg.PoolClient;
type Sender = { number: string; brand: string | null; optOutNumber: string | null };
async function readSender(db: Db, accountId: string, scheduleId?: string): Promise<Sender | undefined> {
  return (await db.query<Sender>(`
    SELECT number, brand, opt_out_number AS "optOutNumber" FROM messaging_senders WHERE account_id=$1
      AND EXISTS (SELECT FROM accounts WHERE id=$1 AND demo_owner IS NULL AND withdrawal_until IS NULL)
      AND ($2::uuid IS NULL OR EXISTS (
        SELECT FROM monthly_schedules WHERE account_id=$1 AND id=$2 AND enabled
      ))`, [accountId, scheduleId])).rows[0];
}

export async function senderStatus(db: Db, accountId: string, transport = configuredTransport()) {
  const sender = await readSender(db, accountId);
  return { ready: !!(sender && transport), number: sender?.number ?? null, brand: sender?.brand ?? null,
    optOutNumber: sender?.optOutNumber ?? null, promotionReady: !!(transport && sender?.brand && sender.optOutNumber) };
}

// One eligibility rule drives dispatch, recipient counts and monthly exclusion reasons.
const audienceCustomers = `
  SELECT c.id, c.name, normalize_kr_mobile(c.phone) AS number, CASE
    WHEN $5::uuid IS NOT NULL AND NOT EXISTS (
      SELECT FROM customer_labels m JOIN labels l ON l.id=m.label_id AND l.account_id=m.account_id
      WHERE m.account_id=c.account_id AND m.customer_id=c.id AND m.label_id=$5 AND l.kind='group'
    ) THEN '그룹 외 고객'
    WHEN NOT EXISTS (SELECT FROM customer_contracts k
      WHERE k.account_id=c.account_id AND k.customer_id=c.id AND k.status='active'
        AND ($3::text IS NULL OR k.product=$3))
      THEN CASE WHEN $3::text IS NULL THEN '유지 중인 계약 없음' ELSE '해당 상품의 유지 중인 계약 없음' END
    WHEN normalize_kr_mobile(c.phone) IS NULL THEN '유효한 휴대전화 번호 없음'
    WHEN $2='promotion' AND EXISTS (SELECT FROM customers blocked WHERE blocked.account_id=c.account_id
      AND blocked.marketing_consent='opted_out' AND normalize_kr_mobile(blocked.phone)=normalize_kr_mobile(c.phone)
      UNION ALL SELECT FROM blocked_numbers b WHERE b.account_id=c.account_id AND b.number=normalize_kr_mobile(c.phone))
      THEN '해당 번호 광고 수신 거부'
    WHEN $2='promotion' AND c.marketing_consent <> 'consented' THEN '광고 수신 동의 미확인'
    END AS reason
  FROM customers c WHERE c.account_id=$1 AND ($4::text IS NULL OR normalize_kr_mobile(c.phone)=$4)`;

const eligibleCustomers = `SELECT id, number FROM (${audienceCustomers}) audience WHERE reason IS NULL`;
const eligibleNumbers = `SELECT DISTINCT number FROM (${eligibleCustomers}) eligible`;

export async function monthlyPreview(db: Db, accountId: string, scheduleId: string, previousMonth: string, audience: Audience, includeCustomers: boolean) {
  const customerColumn = includeCustomers ? `,
      (SELECT COALESCE(json_agg(json_build_object('id', id, 'name', name, 'reason', reason)
        ORDER BY name, id), '[]'::json) FROM current_audience) AS customers` : '';
  const { rows } = await db.query(`
    WITH current_audience AS (${audienceCustomers}), previous_attempts AS (
      SELECT a.recipient_ids FROM monthly_occurrences o
      JOIN message_campaigns c ON c.id=o.batch_id AND c.account_id=o.account_id
      JOIN message_attempts a ON a.campaign_id=c.id AND a.outcome='accepted'
      WHERE o.account_id=$1 AND o.schedule_id=$6 AND o.month=$7
    ), previous_customers AS (
      SELECT DISTINCT unnest(recipient_ids) AS id FROM previous_attempts
    ), excluded AS (
      SELECT p.id, COALESCE(c.name,'삭제된 고객') AS name, COALESCE(c.reason,'고객 정보 삭제') AS reason
      FROM previous_customers p LEFT JOIN current_audience c USING (id)
      WHERE c.id IS NULL OR c.reason IS NOT NULL
    )
    SELECT (SELECT count(DISTINCT number)::int FROM current_audience WHERE reason IS NULL) AS count,
      CASE WHEN (SELECT bool_and(recipient_ids IS NOT NULL) FROM previous_attempts)
        THEN COALESCE((SELECT json_agg(excluded ORDER BY name,id) FROM excluded),'[]'::json)
      END AS excluded${customerColumn}`, [...eligibleParams(accountId, audience), scheduleId, previousMonth]);
  return rows[0];
}

function eligibleParams(accountId: string, audience: Audience, phone: string | null = null) {
  return [accountId, audience.purpose, audience.product ?? null, phone, audience.groupId ?? null];
}

function promotionHours(date: Date) {
  const hour = (date.getUTCHours() + 9) % 24;
  return hour >= 8 && hour < 21;
}

function carrierBytes(text: string) {
  return Array.from(text).reduce((sum, char) => sum + (char.charCodeAt(0) < 128 ? 1 : 2), 0);
}

// Consider every contact sharing this number, even when only one is eligible.
// Never guess a name for a shared phone. Only names from this account are visible.
const personalizedNumbers = `
  SELECT number, CASE WHEN count(DISTINCT name)=1 THEN min(name) END AS name
  FROM (${audienceCustomers}) audience
  WHERE number IS NOT NULL GROUP BY number HAVING bool_or(reason IS NULL) ORDER BY number`;
const checkedRecipients = `
  SELECT id, name, reason FROM (${audienceCustomers}) audience`;

function personalized(input: Campaign, name?: string | null): Campaign {
  const safe = name && !/[{}\r\n]/.test(name) ? name.trim() : '';
  const body = input.body.replaceAll('{고객명}', () => safe || '고객');
  if (body.length > 1000) throw new DispatchError('고객 이름을 넣으면 1,000자를 넘는 문자가 있어요. 문구를 줄여 주세요.', 400);
  return { ...input, body };
}

function messageContent(sender: Sender, input: Campaign, now: Date) {
  if (input.purpose === 'notice') return { body: input.body };
  if (!sender.brand || !sender.optOutNumber) throw new DispatchError('광고 발신자명과 무료 수신거부 번호를 먼저 연결하세요.');
  if (!promotionHours(now)) throw new DispatchError('광고 문자는 한국 시간 08:00부터 21:00 전까지 발송할 수 있습니다.');
  const subject = '(광고) ' + sender.brand;
  const body = `${subject}\n문의 ${sender.number}\n${input.body}\n무료수신거부 ${sender.optOutNumber}`;
  if (carrierBytes(body) > 2000) throw new DispatchError('광고 표시를 포함한 본문이 2,000바이트를 넘습니다.', 400);
  return { subject, body };
}

export type DispatchResult = {
  id: string; requestId: string; groupName: string | null; purpose: Audience['purpose']; product: string | null; source: Source;
  createdAt: string; targetCount: number; pending: number; accepted: number; failed: number; uncertain: number; skipped: number;
};

const campaignResults = `
  SELECT c.id, c.request_id AS "requestId", c.purpose, c.product, c.group_name AS "groupName", c.source, c.created_at AS "createdAt",
    count(*)::int AS "targetCount",
    count(*) FILTER (WHERE a.outcome IN ('pending','sending'))::int AS pending,
    count(*) FILTER (WHERE a.outcome='accepted')::int AS accepted,
    count(*) FILTER (WHERE a.outcome='failed')::int AS failed,
    count(*) FILTER (WHERE a.outcome='uncertain')::int AS uncertain,
    count(*) FILTER (WHERE a.outcome='skipped')::int AS skipped
  FROM message_campaigns c JOIN message_attempts a ON a.campaign_id=c.id`;

function serialize(row: Omit<DispatchResult, 'createdAt'> & { createdAt: Date }): DispatchResult {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

export async function getCampaign(db: Db, accountId: string, requestId: string): Promise<DispatchResult | null> {
  const { rows } = await db.query(campaignResults + ' WHERE c.account_id=$1 AND c.request_id=$2 GROUP BY c.id', [accountId, requestId]);
  return rows.length ? serialize(rows[0]) : null;
}

type Job = { input: Campaign; sender: Sender; scheduleId?: string };
type Claim = { id: string; lease: string; accountId: string; source: Source; resumed?: boolean };
// Longer than one recipient can take: two queries and a provider call limited to 10 seconds.
const leaseTime = "interval '60 seconds'";

// Commit the unique request and all attempts before contacting a provider. After an
// interruption, replay reads the saved results and never resubmits unknown attempts.
async function claimCampaign(pool: pg.Pool, accountId: string, input: Campaign, source: Source, transport: SmsTransport | null, now: () => Date,
  scheduleId?: string): Promise<Claim | null> {
  const hash = createHash('sha256').update(JSON.stringify([source, input.purpose, input.product ?? null, input.body, ...(input.groupId ? [input.groupId] : [])])).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query<{ id: string }>(`INSERT INTO message_campaigns
      (account_id,request_id,payload_hash,purpose,product,source,group_name) VALUES ($1,$2,$3,$4,$5,$6,
       (SELECT name FROM labels WHERE account_id=$1 AND id=$7 AND kind='group'))
      ON CONFLICT (account_id,request_id) DO NOTHING RETURNING id`,
    [accountId, input.requestId, hash, input.purpose, input.product ?? null, source, input.groupId ?? null]);
    if (!inserted.rowCount) {
      const saved = await client.query('SELECT payload_hash FROM message_campaigns WHERE account_id=$1 AND request_id=$2', [accountId, input.requestId]);
      if (saved.rows[0]?.payload_hash !== hash) throw new DispatchError('이전 발송 요청과 내용이 다릅니다.');
      await client.query('COMMIT');
      return null;
    }
    const sender = await readSender(client, accountId);
    if (!sender || !transport) throw new DispatchError('인증된 발신번호를 등록하고 문자 발송 서비스를 연결하세요.');
    const hasName = input.body.includes('{고객명}');
    const targets = await client.query<{number: string; name?: string | null}>(
      hasName ? personalizedNumbers : eligibleNumbers + ' ORDER BY number', eligibleParams(accountId, input));
    // Validate every expanded body before contacting the first recipient.
    const at = now();
    if (!hasName || !targets.rows.length) messageContent(sender, input, at);
    if (!targets.rows.length) throw new DispatchError('발송 대상이 없습니다.');
    if (hasName) {
      for (const row of targets.rows) messageContent(sender, personalized(input, row.name), at);
    }
    const id = inserted.rows[0].id;
    const lease = randomUUID();
    const job: Job = { input, sender, scheduleId };
    await client.query(`UPDATE message_campaigns SET job=$2, lease=$3, leased_until=now()+${leaseTime} WHERE id=$1`, [id, job, lease]);
    await client.query(`INSERT INTO message_attempts (campaign_id, ordinal, number, outcome)
      SELECT $1, ordinal, number, 'pending' FROM unnest($2::text[]) WITH ORDINALITY AS target(number, ordinal)`,
      [id, targets.rows.map(row => row.number)]);
    await client.query('COMMIT');
    return { id, lease, accountId, source };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

type Attempt = { ordinal: number; number: string };
/** Moves a waiting recipient on and returns its state, but only while this server still holds the campaign. */
async function advance(pool: pg.Pool, claim: Claim, ordinal: number, outcome: 'sending' | 'skipped') {
  const { rows } = await pool.query<{ outcome: string }>(`
    WITH held AS (
      UPDATE message_campaigns SET leased_until=now()+${leaseTime} WHERE id=$1 AND lease=$2 AND job IS NOT NULL
      RETURNING id, CASE WHEN $5 AND created_at <= now() - interval '1 hour' THEN 'skipped' ELSE $4 END AS next
    )
    UPDATE message_attempts a SET outcome=held.next, number=CASE WHEN held.next='sending' THEN number END
    FROM held WHERE a.campaign_id=held.id AND a.ordinal=$3 AND a.outcome='pending' RETURNING a.outcome`,
    [claim.id, claim.lease, ordinal, outcome, !!claim.resumed]);
  return rows[0]?.outcome;
}

async function deliver(pool: pg.Pool, claim: Claim, transport: SmsTransport, now: () => Date, stopped: Stopped) {
  const { id, lease, accountId, source } = claim;
  const { rows: [held] } = await pool.query<{ job: Job }>('SELECT job FROM message_campaigns WHERE id=$1 AND lease=$2 AND job IS NOT NULL', [id, lease]);
  if (!held) return;
  const { input, sender: approved, scheduleId } = held.job;
  const isPromotion = input.purpose === 'promotion';
  const waiting = await pool.query<Attempt>(
    "SELECT ordinal, number FROM message_attempts WHERE campaign_id=$1 AND outcome='pending' ORDER BY ordinal", [id]);
  for (const { ordinal, number } of waiting.rows) {
    if (stopped()) {
      // Let the next server continue at once instead of waiting for the lease to run out.
      await pool.query('UPDATE message_campaigns SET leased_until=now() WHERE id=$1 AND lease=$2', [id, lease]);
      return;
    }
    const { rows } = await pool.query<{id: string; name: string; reason: string | null}>(
      checkedRecipients, eligibleParams(accountId, input, number));
    // Cancellation of withdrawal must not restart a disabled batch.
    const sender = await readSender(pool, accountId, scheduleId);
    const eligible = rows.filter(row => !row.reason);
    const name = rows.every(row => row.name === rows[0].name) ? rows[0]?.name : null;
    const at = now();
    let content: ReturnType<typeof messageContent> | undefined;
    if (eligible.length && sender?.number === approved.number &&
        (!isPromotion || (sender.brand === approved.brand && sender.optOutNumber === approved.optOutNumber && promotionHours(at)))) {
      try {
        content = messageContent(sender, personalized(input, name), at);
      } catch (error) {
        // A name change after preflight can make the message too long.
        if (!(error instanceof DispatchError)) throw error;
      }
    }
    const state = await advance(pool, claim, ordinal, content ? 'sending' : 'skipped');
    if (!state) return;
    if (!content || state === 'skipped') continue;

    let outcome: Outcome = 'uncertain';
    let providerId: string | undefined;
    try {
      const result = await transport.send({ from: approved.number, to: number, ...content, reference: id + '/' + ordinal });
      outcome = typeof result === 'string' ? result : result.outcome;
      if (typeof result === 'object') providerId = result.providerId;
    } catch (error) {
      logError('문자 발송 결과를 확인하지 못했습니다.', error, { campaign: id });
    }
    const recipients = source === 'monthly' && outcome === 'accepted' ? eligible.map(row => row.id) : null;
    // Another server may have marked this recipient uncertain meanwhile. The provider's answer is more exact.
    await pool.query(`UPDATE message_attempts SET outcome=$3, provider_id=$4, recipient_ids=$5, number=NULL
      WHERE campaign_id=$1 AND ordinal=$2 AND outcome IN ('sending','uncertain')`,
      [id, ordinal, outcome, providerId ?? null, recipients]);
  }
  await pool.query('UPDATE message_campaigns SET job=NULL, lease=NULL, leased_until=NULL WHERE id=$1 AND lease=$2', [id, lease]);
}

export async function sendCampaign(pool: pg.Pool, accountId: string, input: Campaign, source: Source = 'manual',
  transport: SmsTransport | null = configuredTransport(), now = () => new Date(),
  scheduleId?: string, stopped: Stopped = () => false): Promise<DispatchResult> {
  const campaign = campaignInput.parse(input);
  const claim = await claimCampaign(pool, accountId, campaign, source, transport, now, scheduleId);
  if (claim && transport) await deliver(pool, claim, transport, now, stopped);
  const result = await getCampaign(pool, accountId, campaign.requestId);
  if (!result) throw new Error('발송 기록을 조회할 수 없습니다.');
  return result;
}

// Continue campaigns whose server stopped. A recipient that was being sent stays uncertain, because
// the provider may already have accepted it. After an hour the rest is dropped instead of arriving late.
export async function resumeCampaigns(pool: pg.Pool, transport: SmsTransport | null = configuredTransport(),
  now = () => new Date(), stopped: Stopped = () => false) {
  const expired = "created_at <= now() - interval '1 hour'";
  const abandoned = await pool.query<{ id: string }>(`
    SELECT id FROM message_campaigns
    WHERE job IS NOT NULL AND leased_until <= now() AND ($1 OR ${expired}) ORDER BY created_at, id`, [!!transport]);
  for (const { id } of abandoned.rows) {
    if (stopped()) return;
    try {
      const lease = randomUUID();
      const { rows: [taken] } = await pool.query<{ accountId: string; source: Source; expired: boolean }>(`
        UPDATE message_campaigns SET lease=$2, leased_until=now()+${leaseTime}
        WHERE id=$1 AND job IS NOT NULL AND leased_until <= now() RETURNING account_id AS "accountId", source, ${expired} AS expired`, [id, lease]);
      if (!taken) continue;
      await pool.query(`UPDATE message_attempts SET number=NULL, outcome=CASE outcome WHEN 'sending' THEN 'uncertain' ELSE 'skipped' END
        WHERE campaign_id=$1 AND (outcome='sending' OR ($2 AND outcome='pending'))`, [id, taken.expired]);
      // With nothing left to send, this only closes the campaign.
      await deliver(pool, { id, lease, accountId: taken.accountId, source: taken.source, resumed: true }, transport ?? { send: async () => 'failed' }, now, stopped);
    } catch (error) {
      logError('중단된 문자 발송을 이어서 처리하지 못했습니다.', error, { campaign: id });
    }
  }
}

// These CTEs shadow the live tables only for this read. Sample rows never enter the contact book.
const sampleAudience = `
  customers(account_id,id,name,phone,marketing_consent) AS (VALUES
    ($1::uuid,'00000000-0000-4000-8000-000000000001'::uuid,'가상 A · 신규','01000000001','consented'),
    ($1::uuid,'00000000-0000-4000-8000-000000000002'::uuid,'가상 B · 당월 해지','01000000002','consented'),
    ($1::uuid,'00000000-0000-4000-8000-000000000003'::uuid,'가상 C · 유지','01000000003','unknown')
  ), blocked_numbers(account_id,number) AS (SELECT $1::uuid,'' WHERE false
  ), customer_contracts AS (
    SELECT account_id,id AS customer_id,'예시 상품' AS product,
           CASE WHEN id='00000000-0000-4000-8000-000000000002'::uuid THEN 'cancelled' ELSE 'active' END AS status FROM customers
  ),`;

export function dispatchRoutes(app: FastifyInstance, pool: pg.Pool, transport = configuredTransport(), stopped?: Stopped) {
  app.get('/messaging/sender', req => senderStatus(pool, req.accountId, transport));
  app.post('/messaging/preview', async req => {
    const audience = directAudience.parse(req.body);
    return (await pool.query(`SELECT count(*)::int AS count FROM (${eligibleNumbers}) n`, eligibleParams(req.accountId, audience))).rows[0];
  });
  app.post('/messaging/practice', async req => {
    const input = directAudience.extend({ source: z.enum(['sample', 'book']) }).parse(req.body);
    const sample = input.source === 'sample';
    if (sample && input.groupId) throw new DispatchError('내 고객 수첩에서 그룹을 선택하세요.', 400);
    return (await pool.query(`
      WITH ${sample ? sampleAudience : ''} audience AS (${audienceCustomers})
      SELECT count(DISTINCT number) FILTER (WHERE reason IS NULL)::int AS count,
        COALESCE(json_agg(json_build_object('id', id::text, 'name', name, 'reason', reason)
          ORDER BY name, id), '[]'::json) AS customers FROM audience WHERE reason IS DISTINCT FROM '그룹 외 고객'`,
      eligibleParams(req.accountId, input))).rows[0];
  });
  app.post('/messaging/send', req => sendCampaign(pool, req.accountId, campaignInput.parse(req.body), 'manual', transport,
    undefined, undefined, stopped));
  // Reading progress must never be able to start a campaign.
  app.get('/messaging/send/:requestId', async (req, reply) => {
    const { requestId } = z.object({ requestId: z.uuid() }).parse(req.params);
    return await getCampaign(pool, req.accountId, requestId) ?? reply.code(404).send({ error: '발송 기록이 없습니다.' });
  });
  app.get('/messaging/history', async req => {
    const { limit, offset } = page.parse(req.query);
    const { rows } = await pool.query(campaignResults + ' WHERE c.account_id=$1 GROUP BY c.id ORDER BY c.created_at DESC, c.id LIMIT $2 OFFSET $3',
      [req.accountId, limit, offset]);
    return rows.map(serialize);
  });
}
