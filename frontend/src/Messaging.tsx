import { GroupSelect, type Label } from "./Labels";
import { Info, Phone, UsersRound } from "lucide-react";
import MessageField, { MessageExample } from "./MessageField";
import { useState, useSyncExternalStore } from "react";
import { api, ApiError, current, inDemo, dateTime, LIMIT, paged, useRead } from "./data";
import { Modal, Pages, Status, useAction } from "./ui";
import { useLeaveWarning } from "./unsaved";
import MonthlyMessages from "./MonthlyMessages";
import Practice, { type PracticeSchedule } from "./Practice";
import "./messaging.css";

type Purpose = "notice" | "promotion";
interface Batch {
  id: string;
  source: "manual" | "monthly";
  createdAt: string;
  purpose: Purpose;
  product: string | null;
  groupName: string | null;
  targetCount: number;
  pending: number;
  accepted: number;
  failed: number;
  uncertain: number;
  skipped: number;
}

interface Sender {
  ready: boolean;
  number: string | null;
  promotionReady: boolean;
  brand: string | null;
  optOutNumber: string | null;
}

function Counts({ batch }: { batch: Batch }) {
  return (
    <span>
      대상 {batch.targetCount} · 접수 {batch.accepted} · 실패 {batch.failed} ·
      확인 필요 {batch.uncertain} · 제외 {batch.skipped}
      {batch.pending > 0 && ` · 발송 중 ${batch.pending}`}
    </span>
  );
}

/** Waits for a send that the server is still finishing. It only reads, and stops when the login changes. */
async function follow(first: Batch, requestId: string, show: (batch: Batch) => void) {
  const owner = current()?.email;
  let batch = first;
  for (let failures = 0; batch.pending;) {
    show(batch);
    await new Promise(resolve => setTimeout(resolve, 2000));
    if (current()?.email !== owner) return undefined;
    try {
      batch = await api<Batch>("/api/messaging/send/" + requestId);
      failures = 0;
    } catch (error) {
      // The server may be restarting. It continues the send by itself, so keep looking for a while.
      if (error instanceof ApiError && error.status < 500 && error.status !== 429) throw error;
      if (++failures >= 60) throw new Error("발송 상태를 확인하지 못했어요. 다시 보내지 말고 잠시 후 ‘발송 결과’에서 확인해 주세요.");
    }
  }
  return batch;
}

async function pendingKey(payload: object) {
  const bytes = new TextEncoder().encode(
    JSON.stringify([current()?.email, payload]),
  );
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return (
    "meetly-sms-pending-" +
    Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("")
  );
}

interface Draft {
  owner?: string;
  group?: Label;
  purpose: Purpose;
  product: string;
  bodies: Record<Purpose, string>;
}
const emptyDraft: Draft = { purpose: "notice", product: "", bodies: { notice: "", promotion: "" } };
// Kept in memory only, so moving to another screen does not lose the message.
let draft = emptyDraft;
const draftChanged = new Set<() => void>();
function saveDraft(next: Partial<Draft>) {
  draft = { ...draft, ...next };
  draftChanged.forEach(update => update());
}
if (typeof window !== "undefined") window.addEventListener("folio-session", () => {
  if (draft.owner !== current()?.email) draft = emptyDraft;
});
function useDraft() {
  return useSyncExternalStore(update => {
    draftChanged.add(update);
    return () => { draftChanged.delete(update); };
  }, () => draft);
}

function Compose({ sender, onSent }: { sender: Sender; onSent: () => void }) {
  const { group, purpose, product, bodies } = useDraft();
  const change = (next: Partial<Draft>) => saveDraft({ ...next, owner: current()?.email });
  const body = bodies[purpose];
  const setBody = (value: string) => change({ bodies: { ...draft.bodies, [purpose]: value } });
  useLeaveWarning(!!(bodies.notice.trim() || bodies.promotion.trim()));
  const [count, setCount] = useState<number | null>(null);
  const [last, setLast] = useState<Batch | null>(null);
  const [progress, setProgress] = useState<Batch>();
  const action = useAction();
  const audience = {
    purpose,
    ...(group ? { groupId: group.id } : {}),
    ...(product.trim() ? { product: product.trim() } : {}),
  };
  const canSend =
    sender.ready &&
    (purpose !== "promotion" || sender.promotionReady !== false);
  const preview = () =>
    action.run(async () => {
      const result = await api<{ count: number }>(
        "/api/messaging/preview",
        "POST",
        audience,
      );
      setCount(result.count);
    });
  const send = () =>
    action.run(async () => {
      const owner = current()?.email;
      setProgress(undefined);
      const payload = { ...audience, body: body.trim() };
      const key = await pendingKey(payload);
      const requestId = sessionStorage.getItem(key) ?? crypto.randomUUID();
      sessionStorage.setItem(key, requestId);
      // After a lost response, the same id returns the saved send instead of starting another.
      const sent = await api<Batch>("/api/messaging/send", "POST", { ...payload, requestId }, 0);
      if (current()?.email !== owner) return;
      const result = await follow(sent, requestId, setProgress);
      setProgress(undefined);
      if (!result) return;
      sessionStorage.removeItem(key);
      setLast(result);
      setCount(null);
      // Another message may have been started on return to this tab.
      if (draft.bodies[purpose].trim() === payload.body) setBody("");
      onSent();
    });
  return (
    <section className="message-panel">
      <div className="compose-heading">
        <h2>단체 문자 작성</h2>
        <span><Phone size={15} aria-hidden="true" />발신번호 {sender.number || "미등록"}</span>
      </div>
      {!sender.ready && (
        <p className="message-feedback">
          <Info size={18} aria-hidden="true" />
          지금은 대상만 확인할 수 있어요. 발송하려면 발신번호를 등록하고 문자 서비스를 연결하세요.
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void preview();
        }}
      >
        <div className="message-options">
          <GroupSelect value={group} change={group => change({ group })} disabled={action.busy} />
          <label>
            문자 목적
            <select
              disabled={action.busy}
              value={purpose}
              onChange={(e) => change({ purpose: e.target.value as Purpose })}
            >
              <option value="notice">계약 안내</option>
              <option value="promotion">광고·사은품 안내</option>
            </select>
          </label>
          <label>
            계약 상품 (선택)
            <input
              disabled={action.busy}
              value={product}
              maxLength={160}
              placeholder="비워 두면 모든 계약 상품"
              onChange={(e) => change({ product: e.target.value })}
            />
          </label>
        </div>
        <p className="audience-hint">
          <UsersRound size={17} aria-hidden="true" />
          {purpose === "notice"
            ? "계약을 유지 중인 고객에게 보내요."
            : "계약을 유지 중이고 광고 수신에 동의한 고객에게만 보내요."}
        </p>
        <MessageField purpose={purpose} label="문자 내용" value={body} onChange={setBody} disabled={action.busy} />
        {purpose === "promotion" && sender.promotionReady === false && (
          <p>광고 문자를 보내려면 문자 발송 서비스를 연결하고 광고 발신자명과 무료 수신거부 번호를 등록해야 합니다.</p>
        )}
        <button className="primary" disabled={action.busy || !body.trim()}>
          발송 대상 확인
        </button>
      </form>
      {action.error && count === null && <p role="alert">{action.error}</p>}
      {last && (
        <p role="status" className="message-feedback">
          <Counts batch={last} />
        </p>
      )}
      {count !== null && (
        <Modal
          title="발송 전 확인"
          close={() => {
            if (!action.busy) setCount(null);
          }}
        >
          <div className="message-confirm">
            <strong>
              {group?.name || "전체 고객"} · {product.trim() || "전체 상품"} · 예상 수신 번호 {count}개
            </strong>
            <p>
              {purpose === "promotion" ? "광고·사은품 안내" : "계약 안내"} ·{" "}
              {sender.number || "발신번호 미등록"}
            </p>
            <blockquote>
              <MessageExample text={purpose === "promotion" && sender.promotionReady
                ? [
                    "(광고) " + sender.brand,
                    "문의 " + sender.number,
                    body.trim(),
                    "무료수신거부 " + sender.optOutNumber,
                  ].join("\n")
                : body.trim()} />
            </blockquote>
            <p>보내기 직전에 계약 상태와 수신 조건을 다시 확인합니다.</p>
            {purpose === "promotion" && (
              <p>광고 문자는 한국 시간으로 08:00~20:59에만 보낼 수 있습니다.</p>
            )}
            {progress && <p role="status">{progress.targetCount}건 중 {progress.targetCount - progress.pending}건을 처리했어요. 나머지도 이어서 보내고 있어요.</p>}
            {action.error && <p role="alert">{action.error}</p>}
            <div className="row-actions">
              <button onClick={() => setCount(null)} disabled={action.busy}>
                돌아가기
              </button>
              <button
                className="primary"
                onClick={() => void send()}
                disabled={!canSend || !count || action.busy}
              >
                {action.busy ? "발송 중…" : "지금 발송"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

function History({ version }: { version: number }) {
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState(0);
  const { data, error } = useRead<Batch[]>(
    paged("/api/messaging/history", page),
    retry + version,
  );
  return (
    <section className="message-panel">
      <h2>발송 결과</h2>
      {!data ? (
        <Status error={error} retry={() => setRetry((n) => n + 1)} />
      ) : data.length === 0 ? (
        <p>아직 발송 기록이 없습니다.</p>
      ) : (
        <>
          <p>문자 발송 업체가 요청을 받으면 ‘접수’로 표시합니다. 접수 건수만으로는 고객이 문자를 받았는지 알 수 없습니다.</p>
          <ul className="message-history">
            {data.slice(0, LIMIT).map((batch) => (
              <li key={batch.id}>
                <strong>
                  {dateTime(batch.createdAt)} ·{" "}
                  {batch.source === "monthly" ? "월간" : "직접"} 발송
                </strong>
                <span>
                  {batch.groupName && batch.groupName + " · "}{batch.product || "전체 상품"} ·{" "}
                  {batch.purpose === "notice"
                    ? "계약 안내"
                    : "광고·사은품 안내"}
                </span>
                <Counts batch={batch} />
                {batch.uncertain > 0 && (
                  <small>발송 업체 기록과 대조할 발송 ID · {batch.id}</small>
                )}
              </li>
            ))}
          </ul>
          <Pages page={page} more={data.length > LIMIT} change={setPage} />
        </>
      )}
    </section>
  );
}

export default function Messaging({
  initialMonthly,
}: {
  initialMonthly: boolean;
}) {
  const [tab, setTab] = useState<"direct" | "monthly" | "history" | "practice">(
    initialMonthly ? "monthly" : inDemo() ? "practice" : "direct",
  );
  const [version, setVersion] = useState(0);
  const [practice, setPractice] = useState<PracticeSchedule>();
  const [senderAttempt, setSenderAttempt] = useState(0);
  const refresh = () => setVersion((v) => v + 1);
  const { data: sender, error } = useRead<Sender>(
    "/api/messaging/sender",
    senderAttempt,
  );
  return (
    <main className="workspace messaging">
      <div className="page-heading">
        <h1>고객 문자</h1>
      </div>
      <div className="tabs" aria-label="문자 메뉴">
        {!inDemo() && <button
          aria-pressed={tab === "direct"}
          onClick={() => setTab("direct")}
        >
          직접 발송
        </button>}
        <button
          aria-pressed={tab === "monthly"}
          onClick={() => setTab("monthly")}
        >
          월간 발송
        </button>
        <button
          aria-pressed={tab === "history"}
          onClick={() => setTab("history")}
        >
          발송 결과
        </button>
        <button aria-pressed={tab === "practice"} onClick={() => { setPractice(undefined); setTab("practice"); }}>
          발송 연습
        </button>
      </div>
      {tab === "practice" ? <Practice key={practice?.id} schedule={practice} /> : tab === "history" ? (
        <History version={version} />
      ) : !sender ? (
        <Status error={error} retry={() => setSenderAttempt((n) => n + 1)} />
      ) : tab === "direct" ? (
        <Compose sender={sender} onSent={refresh} />
      ) : (
        <MonthlyMessages
          sender={sender}
          senderReady={sender.ready}
          onDispatch={refresh}
          onPractice={schedule => {
            setPractice(schedule);
            setTab("practice");
          }}
        />
      )}
    </main>
  );
}
