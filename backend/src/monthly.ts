import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { newId } from './customers.ts';
import { logError } from './log.ts';
import { campaignAudience, campaignBody, DispatchError, type DispatchResult, getCampaign, monthlyPreview, resumeCampaigns, sendCampaign, type SmsTransport, type Stopped } from './dispatch.ts';

const scheduleInput = campaignAudience.extend({
  name: z.string().trim().min(1).max(80),
  day: z.number().int().min(1).max(31),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  mode: z.enum(['reminder', 'automatic'])
});
const scheduleId = z.strictObject({ id: z.uuid() });
const previewQuery = z.object({ customers: z.enum(['true', 'false']).optional() });
const monthParams = scheduleId.extend({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const approval = z.strictObject({ body: campaignBody });
const confirmation = z.strictObject({ expectedBody: campaignBody.optional() });
const hour = 3_600_000;
const recoveryWindow = hour;
const claimTimeout = 5 * 60_000;
const clock = () => new Date();

function kstMonth(now: Date) {
  return new Date(now.getTime() + 9 * hour).toISOString().slice(0, 7);
}

function previousMonth(at: Date) {
  const first = new Date(kstMonth(at) + '-01T00:00:00+09:00');
  return kstMonth(new Date(first.getTime() - 1));
}

export function monthlyDueAt(month: string, day: number, time: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const date = String(Math.min(day, lastDay)).padStart(2, '0');
  return new Date(month + '-' + date + 'T' + time + ':00+09:00');
}

type Row = {
  id: string; account_id: string; name: string; day: number; time: string; created_at: Date; dismissed_month: string | null;
  mode: 'reminder' | 'automatic'; purpose: 'notice' | 'promotion'; product: string | null;
  body: string | null; approved_at: Date | null; status: 'approved' | 'processing' | 'held' | 'review' | 'dispatched' | null;
  hold_reason: string | null; request_id: string | null; batch_id: string | null;
};

const selection = `SELECT s.id,s.account_id,s.name,s.day,to_char(s.send_time,'HH24:MI') AS time,
  s.created_at,s.dismissed_month,s.mode,s.purpose,s.product,o.body,o.approved_at,o.status,o.hold_reason,o.request_id,o.batch_id
  FROM monthly_schedules s LEFT JOIN monthly_occurrences o
  ON (o.account_id,o.schedule_id,o.month)=(s.account_id,s.id,$1)
  WHERE s.enabled AND s.account_id=$2`;

function scheduleView(row: Row, month: string, now: Date) {
  const due = monthlyDueAt(month, row.day, row.time);
  const elapsed = now.getTime() - due.getTime();
  const archived = month !== kstMonth(now);
  let state: string = row.status ?? 'awaiting_approval';
  let hold_reason: string | null = null;
  if (row.status === 'held' || row.status === 'review') {
    hold_reason = row.hold_reason;
  } else if (row.status !== 'processing' && row.status !== 'dispatched' && elapsed >= 0) {
    // Added after this month's time, so nothing was missed. The advisor can still approve and send by hand.
    // An approved automatic one must not become 'approved' here, or the worker would send it within the hour.
    if (row.created_at > due && (!row.status || row.mode === 'automatic')) state = 'next_month';
    else if (row.mode === 'reminder') state = 'reminder';
    else if (!row.approved_at || row.approved_at > due) {
      state = 'held';
      hold_reason = '예약 시각까지 이번 달 문구를 승인하지 않아 자동 발송을 보류했습니다.';
    } else if (archived) {
      state = 'held';
      hold_reason = '예약한 달이 지나 자동 발송을 보류했습니다.';
    } else if (elapsed >= recoveryWindow) {
      state = 'held';
      hold_reason = '예약 시각이 1시간 이상 지나 자동 발송을 보류했습니다.';
    }
  }
  if (archived && state === 'held') hold_reason = '지난달에는 발송을 보류했습니다.';
  if (archived && state === 'reminder') hold_reason = '지난달에는 이 문자를 직접 발송하지 않았습니다.';
  return { archived, id: row.id, name: row.name, day: row.day, time: row.time, mode: row.mode,
    purpose: row.purpose, product: row.product, month, due_at: due.toISOString(), state, body: row.body,
    batch_id: row.batch_id, attention: state === 'held' || state === 'reminder' || state === 'review', hold_reason };
}

export class MonthlyError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
  }
}

// Lock each schedule while approving, disabling or claiming it. Release the connection before dispatch.
async function locked<T>(pool: pg.Pool, accountId: string, id: string, month: string,
  operation: (client: pg.PoolClient, row: Row) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owner = await client.query('SELECT id FROM monthly_schedules WHERE account_id=$1 AND id=$2 AND enabled FOR UPDATE', [accountId, id]);
    if (!owner.rowCount) throw new MonthlyError('예약을 찾을 수 없습니다.', 404);
    const { rows } = await client.query<Row>(selection + ' AND s.id=$3', [month, accountId, id]);
    const result = await operation(client, rows[0]);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function campaignOutcome(batch: DispatchResult) {
  if (batch.accepted === batch.targetCount) return { status: 'dispatched', reason: null };
  return { status: 'review', reason: '일부 번호가 발송 대상에서 빠졌거나 접수를 확인하지 못했습니다. ‘발송 결과’에서 확인하세요.' };
}

type Claim = Row & { request_id: string; body: string };
async function dispatchOccurrence(pool: pg.Pool, accountId: string, id: string, month: string,
  automatic: boolean, now: () => Date, transport?: SmsTransport | null, expectedBody?: string, stopped?: Stopped) {
  const claim = await locked(pool, accountId, id, month, async (client, row): Promise<Claim | null> => {
    const at = now();
    if (month !== kstMonth(at)) throw new MonthlyError('이번 달 예약만 발송할 수 있습니다.', 409);
    const view = scheduleView(row, month, at);
    if (automatic && (row.mode !== 'automatic' || view.state !== 'approved' || at < new Date(view.due_at))) return null;
    if (expectedBody !== undefined && expectedBody !== row.body) throw new MonthlyError('승인한 문구가 바뀌었습니다. 문구를 다시 확인하세요.', 409);
    if (row.batch_id || row.status === 'processing') return null;
    if (!row.body || !row.request_id) throw new MonthlyError('이번 달 문구를 먼저 승인해 주세요.', 409);
    await client.query(`UPDATE monthly_occurrences SET status='processing',attempted_at=$4,hold_reason=NULL
      WHERE account_id=$1 AND schedule_id=$2 AND month=$3`, [accountId, id, month, at]);
    return { ...row, request_id: row.request_id, body: row.body };
  });
  if (!claim) return;
  try {
    const batch = await sendCampaign(pool, accountId,
      { requestId: claim.request_id, purpose: claim.purpose, product: claim.product ?? undefined, body: claim.body },
      'monthly', transport, now, id, stopped);
    // Another server continues the rest, and the worker then records the outcome.
    if (batch.pending) return;
    const outcome = campaignOutcome(batch);
    await pool.query(`UPDATE monthly_occurrences SET status=$4,batch_id=$5,hold_reason=$6
      WHERE account_id=$1 AND schedule_id=$2 AND month=$3`, [accountId, id, month, outcome.status, batch.id, outcome.reason]);
  } catch (error) {
    // Unexpected failures may follow a committed send. The worker reconciles the durable request ID.
    if (!(error instanceof DispatchError) || ![400, 409].includes(error.statusCode)) throw error;
    await pool.query(`UPDATE monthly_occurrences SET status='held',hold_reason=$4
      WHERE account_id=$1 AND schedule_id=$2 AND month=$3 AND status='processing'`, [accountId, id, month, error.message]);
  }
}

export async function currentSchedules(pool: pg.Pool, accountId: string, at: Date) {
  const month = kstMonth(at);
  const current = await pool.query<Row>(selection + ' ORDER BY s.day,s.send_time,s.name,s.id', [month, accountId]);
  return current.rows.map(row => scheduleView(row, month, at));
}

// Both the notification center and the monthly tab use the same dismissal and rollover rules.
export async function visibleSchedules(pool: pg.Pool, accountId: string, at: Date) {
  const previous = previousMonth(at);
  const [current, prior] = await Promise.all([
    currentSchedules(pool, accountId, at),
    pool.query<Row>(selection + ' ORDER BY s.day,s.send_time,s.name,s.id', [previous, accountId])
  ]);
  const archived = prior.rows
    .filter(row => row.dismissed_month !== previous && row.created_at <= monthlyDueAt(previous, row.day, row.time))
    .map(row => scheduleView(row, previous, at))
    .filter(schedule => schedule.attention);
  return [...current, ...archived];
}

export function monthlyRoutes(app: FastifyInstance, pool: pg.Pool, transport?: SmsTransport | null, now = clock, stopped?: Stopped) {
  const base = '/monthly-schedules';
  async function read(accountId: string, id: string, month: string) {
    const { rows } = await pool.query<Row>(selection + ' AND s.id=$3', [month, accountId, id]);
    if (!rows.length) throw new MonthlyError('예약을 찾을 수 없습니다.', 404);
    return scheduleView(rows[0], month, now());
  }
  app.get(base, req => currentSchedules(pool, req.accountId, now()));
  app.get('/monthly-attention', async req => (await visibleSchedules(pool, req.accountId, now())).filter(s => s.attention));
  app.post(base, async (req, reply) => {
    const { name, day, time, mode, purpose, product } = scheduleInput.parse(req.body);
    if (mode === 'automatic' && purpose === 'promotion' && (time < '08:00' || time >= '21:00')) {
      throw new MonthlyError('광고 문자의 자동 발송 시각은 한국 시간 08:00부터 21:00 전까지 지정해 주세요.', 400);
    }
    const { id } = newId.parse(req.query);
    // Once a month has its own message, a repeated request must not change what was approved.
    const { rows } = await pool.query(`INSERT INTO monthly_schedules AS s (account_id,name,day,send_time,mode,purpose,product,created_at,id)
      SELECT id,$2,$3,$4,$5,$6,$7,$8,$9 FROM accounts
      WHERE id=$1 AND withdrawal_until IS NULL FOR SHARE
      ON CONFLICT (id) DO UPDATE SET name=excluded.name, day=excluded.day, send_time=excluded.send_time,
        mode=excluded.mode, purpose=excluded.purpose, product=excluded.product
        WHERE s.account_id=excluded.account_id AND s.enabled
          AND NOT EXISTS (SELECT FROM monthly_occurrences WHERE schedule_id=s.id)
      RETURNING id`,
      [req.accountId, name, day, time, mode, purpose, product, now(), id]);
    if (!rows.length) {
      if ((await pool.query('SELECT FROM monthly_schedules WHERE id=$1', [id])).rowCount)
        throw new MonthlyError('이미 추가한 일정이에요. 월간 발송 목록에서 확인해 주세요.', 409);
      throw new MonthlyError('로그인이 필요합니다.', 401);
    }
    return reply.code(201).send(await read(req.accountId, rows[0].id, kstMonth(now())));
  });
  app.delete(base + '/:id', async (req, reply) => {
    const { id } = scheduleId.parse(req.params);
    const result = await pool.query('UPDATE monthly_schedules SET enabled=false WHERE account_id=$1 AND id=$2 AND enabled', [req.accountId, id]);
    if (!result.rowCount) throw new MonthlyError('예약을 찾을 수 없습니다.', 404);
    return reply.code(204).send();
  });
  app.post(base + '/:id/:month/dismiss', async (req, reply) => {
    const { id, month } = monthParams.parse(req.params);
    await locked(pool, req.accountId, id, month, async (client, row) => {
      const at = now();
      const view = scheduleView(row, month, at);
      if (month !== previousMonth(at) || !view.attention || row.created_at > new Date(view.due_at)) {
        throw new MonthlyError('확인을 기다리는 지난달 알림만 닫을 수 있습니다.', 409);
      }
      await client.query('UPDATE monthly_schedules SET dismissed_month=$3 WHERE account_id=$1 AND id=$2', [req.accountId, id, month]);
    });
    return reply.code(204).send();
  });
  app.get(base + '/:id/:month/preview', async req => {
    const { id, month } = monthParams.parse(req.params);
    const at = now();
    const schedule = await read(req.accountId, id, month);
    if (month !== kstMonth(at)) throw new MonthlyError('이번 달 발송 대상만 확인할 수 있습니다.', 409);
    const { customers } = previewQuery.parse(req.query);
    return monthlyPreview(pool, req.accountId, id, previousMonth(at),
      { purpose: schedule.purpose, product: schedule.product ?? undefined }, customers === 'true');
  });
  app.put(base + '/:id/:month/approval', async req => {
    const { id, month } = monthParams.parse(req.params);
    const { body } = approval.parse(req.body);
    await locked(pool, req.accountId, id, month, async (client, row) => {
      const at = now();
      if (month !== kstMonth(at)) throw new MonthlyError('이번 달 문구만 승인할 수 있습니다.', 409);
      if (row.status === 'processing' || row.batch_id) throw new MonthlyError('이미 발송 처리한 문구입니다.', 409);
      await client.query(`INSERT INTO monthly_occurrences (account_id,schedule_id,month,body,approved_at) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (account_id,schedule_id,month) DO UPDATE SET body=excluded.body,status='approved',hold_reason=NULL,
          approved_at=CASE WHEN monthly_occurrences.body=excluded.body THEN monthly_occurrences.approved_at ELSE excluded.approved_at END
        WHERE monthly_occurrences.body IS DISTINCT FROM excluded.body OR monthly_occurrences.status='held'`,
      [req.accountId, id, month, body, at]);
    });
    return read(req.accountId, id, month);
  });
  app.post(base + '/:id/:month/send', async req => {
    const { id, month } = monthParams.parse(req.params);
    const { expectedBody } = confirmation.parse(req.body ?? {});
    await dispatchOccurrence(pool, req.accountId, id, month, false, now, transport, expectedBody, stopped);
    return read(req.accountId, id, month);
  });
}

// Missed or unapproved occurrences stay visible in the advisor's inbox. Never backfill previous months.
export async function runMonthlyWorker(pool: pg.Pool, transport?: SmsTransport | null, now = clock, stopped: Stopped = () => false) {
  const at = now();
  const month = kstMonth(at);
  // Use the database clock for irreversible expiry, never a simulated schedule clock.
  await pool.query('DELETE FROM accounts WHERE withdrawal_until <= now() AND demo_owner IS NULL');
  const staleBefore = new Date(at.getTime() - claimTimeout);
  const stale = await pool.query(`SELECT o.account_id,o.schedule_id,o.month,o.request_id,o.approved_at,s.day,to_char(s.send_time,'HH24:MI') AS time,s.mode
    FROM monthly_occurrences o JOIN monthly_schedules s ON (s.account_id,s.id)=(o.account_id,o.schedule_id)
    WHERE o.status='processing' AND (o.attempted_at <= $1 OR EXISTS (SELECT FROM message_campaigns c
      WHERE c.account_id=o.account_id AND c.request_id=o.request_id AND c.job IS NULL))`, [staleBefore]);
  for (const item of stale.rows) {
    const batch = await getCampaign(pool, item.account_id, item.request_id);
    if (batch?.pending) continue;
    const dueAt = monthlyDueAt(item.month, item.day, item.time);
    const canResume = item.mode === 'automatic' && item.month === month && item.approved_at <= dueAt &&
      at.getTime() < dueAt.getTime() + recoveryWindow;
    const outcome = batch ? campaignOutcome(batch) : canResume ? { status: 'approved', reason: null }
      : { status: 'held', reason: '발송이 중단됐고 요청 기록이 없어 보류했습니다. 내역을 확인한 뒤 직접 보내세요.' };
    await pool.query(`UPDATE monthly_occurrences SET status=$4,batch_id=$5,hold_reason=$7
      WHERE account_id=$1 AND schedule_id=$2 AND month=$3 AND status='processing' AND ($5::uuid IS NOT NULL OR attempted_at <= $6)`,
    [item.account_id, item.schedule_id, item.month, outcome.status, batch?.id ?? null, staleBefore, outcome.reason]);
  }
  const due = await pool.query(`SELECT s.account_id,s.id,s.day,to_char(s.send_time,'HH24:MI') AS time
    FROM monthly_schedules s JOIN monthly_occurrences o ON (s.account_id,s.id)=(o.account_id,o.schedule_id)
    WHERE s.enabled AND s.mode='automatic' AND o.month=$1 AND o.status='approved'`, [month]);
  for (const row of due.rows) {
    const elapsed = now().getTime() - monthlyDueAt(month, row.day, row.time).getTime();
    if (stopped()) return;
    if (elapsed < 0 || elapsed >= recoveryWindow) continue;
    try {
      await dispatchOccurrence(pool, row.account_id, row.id, month, true, now, transport, undefined, stopped);
    } catch (error) {
      if (![404, 409].includes((error as { statusCode?: number }).statusCode ?? 0)) {
        // Isolate failures per schedule. Never log message content or contact details.
        logError('월간 문자 예약 처리가 지연되었습니다.', error, { schedule: row.id, month });
      }
    }
  }
}

export function startMonthlyWorker(pool: pg.Pool, transport?: SmsTransport | null) {
  const running = new Set<Promise<void>>();
  let stopping = false;
  const track = (work: Promise<void>, message: string) => {
    const done: Promise<void> = work.catch(error => logError(message, error)).finally(() => { running.delete(done); });
    running.add(done);
  };
  const tick = () => {
    // Runs may overlap, so one long send never holds back other accounts. Claims and leases prevent duplicates.
    track(resumeCampaigns(pool, transport, clock, () => stopping), '중단된 문자 발송을 확인할 수 없습니다.');
    track(runMonthlyWorker(pool, transport, clock, () => stopping), '월간 문자 예약을 확인할 수 없습니다.');
  };
  const timer = setInterval(tick, 30_000);
  timer.unref();
  tick();
  return { async stop() { stopping = true; clearInterval(timer); await Promise.all(running); } };
}
