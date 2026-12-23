import MessageField, { MessageExample } from "./MessageField";
import { useEffect, useState } from "react";
import { Bell, CalendarDays, Plus } from "lucide-react";
import { api, inDemo, useRead } from "./data";
import { useAlertRefresh } from "./Notifications";
import { Empty, Modal, Status, useAction } from "./ui";
import "./monthly-messages.css";

const schedulesPath = "/api/monthly-schedules";
export const stateLabels = {
  awaiting_approval: "문구 승인 대기",
  next_month: "다음 달부터 시작",
  approved: "문구 승인됨",
  reminder: "발송 알림 도착",
  held: "발송 보류",
  processing: "발송 처리 중",
  dispatched: "발송 업체 접수 완료",
  review: "발송 결과 확인 필요",
};

type Mode = "reminder" | "automatic";
type Purpose = "notice" | "promotion";
export type Schedule = {
  id: string;
  name: string;
  day: number;
  time: string;
  mode: Mode;
  purpose: Purpose;
  product: string | null;
  month: string;
  due_at: string;
  state: keyof typeof stateLabels;
  body: string | null;
  batch_id: string | null;
  attention: boolean;
  hold_reason: string | null;
};
type AudienceCustomer = { id: string; name: string; reason: string | null };
type MonthlyPreview = {
  customers?: AudienceCustomer[];
  count: number;
  excluded: { id: string; name: string; reason: string }[] | null;
};
type Sender = {
  number: string | null;
  brand: string | null;
  optOutNumber: string | null;
  promotionReady: boolean;
};
type DialogChoice = { kind: "approval" | "send" | "stop"; schedule: Schedule };
type DialogProps = { close: () => void; done: (message: string) => void };
export const dueFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
function monthLabel(ym: string) {
  const [year, month] = ym.split("-");
  return `${year}년 ${Number(month)}월`;
}
function audienceLabel(s: Schedule) {
  const scope = s.product ? `${s.product} 계약 유지 고객` : "계약 유지 고객";
  return s.purpose === "promotion" ? `${scope} 중 광고 수신 동의 고객` : scope;
}

function CreateSchedule({ close, done }: DialogProps) {
  const [mode, setMode] = useState<Mode>("reminder");
  const [purpose, setPurpose] = useState<Purpose>("notice");
  const [newId] = useState(() => crypto.randomUUID());
  const action = useAction();
  return (
    <Modal
      guard
      title="월간 일정 추가"
      close={() => {
        if (!action.busy) close();
      }}
    >
      <form
        className="monthly-form"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const value = (key: string) => String(fields.get(key) || "").trim();
          void action.run(async () => {
            if (!value("name")) throw new Error("일정 이름을 입력하세요.");
            await api(schedulesPath + "?id=" + newId, "POST", {
              name: value("name"),
              day: Number(value("day")),
              time: value("time"),
              mode,
              purpose,
              product: value("product") || undefined,
            });
            done("월간 일정을 추가했습니다.");
          });
        }}
      >
        <label>
          일정 이름
          <input
            autoFocus
            required
            name="name"
            maxLength={80}
            placeholder="예: 월간 계약 안내"
          />
        </label>
        <div className="monthly-pair">
          <label>
            매월 날짜
            <input
              type="number"
              name="day"
              min="1"
              max="31"
              required
              defaultValue="1"
            />
          </label>
          <label>
            한국 시각
            <input
              type="time"
              name="time"
              min={
                mode === "automatic" && purpose === "promotion"
                  ? "08:00"
                  : undefined
              }
              max={
                mode === "automatic" && purpose === "promotion"
                  ? "20:59"
                  : undefined
              }
              required
              defaultValue="09:00"
            />
          </label>
        </div>
        <p className="monthly-help">
          해당 날짜가 없으면 말일로 예약합니다.
        </p>
        <label>
          메시지 목적
          <select
            value={purpose}
            onChange={(e) => setPurpose(e.target.value as Purpose)}
          >
            <option value="notice">계약 안내</option>
            <option value="promotion">광고 · 홍보</option>
          </select>
        </label>
        <label>
          계약 상품명 (선택)
          <input
            name="product"
            maxLength={160}
            placeholder="비워 두면 모든 계약 상품"
          />
        </label>
        <p className="monthly-help">
          {purpose === "promotion"
            ? "계약을 유지 중이고 광고 수신에 동의한 고객에게만 보낼 수 있습니다. 발송 시간은 한국 시간으로 08:00~20:59입니다."
            : "계약을 유지 중인 고객에게 보냅니다."}
        </p>
        <label>
          발송 방식
          <select
            value={mode}
            onChange={(event) => setMode(event.target.value as Mode)}
          >
            <option value="reminder">알림 후 직접 발송</option>
            <option value="automatic">승인된 문구 자동 발송</option>
          </select>
        </label>
        <p className="monthly-help">
          {mode === "automatic"
            ? "매달 예약 시각 전에 문구를 승인하세요. 승인하지 않으면 그달 발송은 보류합니다."
            : "예약 시각에 앱에서 알려 드립니다. 그달 문구를 승인한 뒤 직접 보내세요."}
        </p>
        {action.error && <p role="alert">{action.error}</p>}
        <div className="actions">
          <button type="button" disabled={action.busy} onClick={close}>
            취소
          </button>
          <button className="primary" disabled={action.busy}>
            {action.busy ? "저장 중…" : "일정 추가"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function CurrentAudience({ customers, purpose, numberCount }: {
  customers: AudienceCustomer[];
  purpose: Purpose;
  numberCount: number;
}) {
  const included = customers.filter(customer => customer.reason === null);
  const excluded = customers.filter(customer => customer.reason !== null);
  const inclusionReason = purpose === "promotion" ? "계약 유지 및 광고 수신 동의" : "계약 유지";
  return (
    <section className="monthly-audience monthly-exclusions" aria-label="이번 달 고객별 발송 대상">
      {included.length > numberCount && <p className="monthly-help">같은 번호에는 한 번만 발송합니다.</p>}
      {[{ label: "포함", rows: included }, { label: "제외", rows: excluded }].map(({ label, rows }) => (
        <details key={label}>
          <summary>{label} {rows.length}명</summary>
          {rows.length === 0 ? <p className="monthly-help">{label}된 고객이 없습니다.</p> : (
            <ul>
              {rows.map(({ id, name, reason }) => (
                <li key={id}><strong>{name}</strong><span>{reason ?? inclusionReason}</span></li>
              ))}
            </ul>
          )}
        </details>
      ))}
    </section>
  );
}

function ScheduleAction({
  choice,
  close,
  done,
  senderReady,
  sender,
}: DialogProps & {
  choice: DialogChoice;
  senderReady: boolean;
  sender?: Sender;
}) {
  const { kind, schedule: s } = choice;
  const month = monthLabel(s.month);
  const [body, setBody] = useState(s.body ?? "");
  const [review, setReview] = useState(false);
  const action = useAction();
  const [preview, setPreview] = useState<
    MonthlyPreview | { error: string }
  >();
  const [attempt, setAttempt] = useState(0);
  const showPreview = kind === "send" || review;
  useEffect(() => {
    if (!showPreview) return;
    let active = true;
    setPreview(undefined);
    api<MonthlyPreview>(`${schedulesPath}/${s.id}/${s.month}/preview${kind === "send" ? "?customers=true" : ""}`)
      .then((result) => {
        if (active) setPreview(result);
      })
      .catch((error) => {
        if (active) setPreview({ error: error.message });
      });
    return () => {
      active = false;
    };
  }, [showPreview, kind, s.id, s.month, attempt]);
  const formattedBody =
    s.purpose === "promotion" && sender?.promotionReady
      ? [
          "(광고) " + sender.brand,
          "문의 " + sender.number,
          body.trim(),
          "무료수신거부 " + sender.optOutNumber,
        ].join("\n")
      : body.trim();
  const count = preview && "count" in preview ? preview.count : undefined;
  const canConfirm =
    (!showPreview || count !== undefined) &&
    (kind !== "approval" || !!body.trim()) &&
    (kind !== "send" || (senderReady && !!count));
  const title =
    kind === "stop"
      ? "월간 일정 중단"
      : `${month} ${kind === "send" ? "발송 확인" : "문구 승인"}`;
  return (
    <Modal
      guard
      title={title}
      close={() => {
        if (!action.busy) close();
      }}
    >
      <form
        className="monthly-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canConfirm) return;
          if (kind === "approval" && !review) {
            setReview(true);
            return;
          }
          const path = `${schedulesPath}/${s.id}`;
          void action.run(async () => {
            if (kind === "stop") {
              await api(path, "DELETE");
              done("월간 일정을 중단했습니다.");
            } else if (kind === "approval") {
              await api(`${path}/${s.month}/approval`, "PUT", {
                body: body.trim(),
              });
              done(`${month} 문구를 승인했습니다.`);
            } else {
              const result = await api<Schedule>(
                `${path}/${s.month}/send`,
                "POST",
                { expectedBody: s.body },
                0,
              );
              done(
                result.hold_reason || `${month} ${stateLabels[result.state]}`,
              );
            }
          });
        }}
      >
        {kind === "stop" ? (
          <p>
            <strong>{s.name}</strong> 일정을 중단할까요? 이 일정의 알림과 자동 발송이 모두 멈춥니다.
          </p>
        ) : (
          <>
            <dl className="monthly-summary">
              <div>
                <dt>일정</dt>
                <dd>{s.name}</dd>
              </div>
              <div>
                <dt>대상</dt>
                <dd>{audienceLabel(s)}</dd>
              </div>
              <div>
                <dt>발신</dt>
                <dd>{sender?.number || "미등록"}</dd>
              </div>
              <div>
                <dt>목적</dt>
                <dd>{s.purpose === "promotion" ? "광고 · 홍보" : "안내"}</dd>
              </div>
              <div>
                <dt>예약</dt>
                <dd>{dueFormat.format(new Date(s.due_at))} (한국 시각)</dd>
              </div>
            </dl>
            {showPreview &&
              (preview && "count" in preview ? (
                <div aria-live="polite">
                  <p>이번 달 예상 수신 번호 <strong>{preview.count}개</strong></p>
                  {kind === "send" && preview.customers && (
                    <CurrentAudience customers={preview.customers} purpose={s.purpose} numberCount={preview.count} />
                  )}
                  {preview.excluded === null ? (
                    <p className="monthly-help">비교할 지난달 발송 명단이 없습니다.</p>
                  ) : preview.excluded.length === 0 ? (
                    <p className="monthly-help">지난달 발송 대상이 모두 이번 달 명단에 포함됐습니다.</p>
                  ) : (
                    <section className="monthly-exclusions">
                      <h3>지난달 명단에서 이번 달에 빠진 고객 {preview.excluded.length}명</h3>
                      <ul>
                        {preview.excluded.map(({ id, name, reason }) => (
                          <li key={id}><strong>{name}</strong><span>{reason}</span></li>
                        ))}
                      </ul>
                    </section>
                  )}
                  <p className="monthly-help">보내기 직전에 계약 상태와 수신 조건을 다시 확인합니다.</p>
                </div>
              ) : (
                <Status
                  error={
                    preview && "error" in preview ? preview.error : undefined
                  }
                  retry={() => setAttempt((n) => n + 1)}
                />
              ))}
            {kind === "approval" && !review ? (
              <MessageField purpose={s.purpose} label={month + " 발송 문구"} value={body} onChange={setBody} autoFocus />
            ) : (
              <div>
                <strong>발송 문구</strong>
                <p className="monthly-body"><MessageExample text={formattedBody} /></p>
              </div>
            )}
            {inDemo() ? (
              <p className="monthly-help">체험 수첩에서는 문구를 승인해도 실제 문자가 발송되지 않아요. ‘이 일정으로 연습’을 눌러 명단을 확인하세요.</p>
            ) : kind === "send" ? (
              <p>지금 조건에 맞는 고객에게 이 문구를 한 번만 보냅니다.</p>
            ) : (
              <p className="monthly-help">
                {s.mode === "automatic" &&
                new Date(s.due_at).getTime() > Date.now()
                  ? "승인하면 이번 달 예약 시각에 발송 조건을 확인합니다. 조건에 맞는 고객에게만 이 문구를 자동으로 보냅니다."
                  : "이번 승인은 이번 달 발송에만 적용됩니다. 직접 보내려면 승인한 뒤 ‘지금 발송’을 누르세요."}
              </p>
            )}
            {!inDemo() && !senderReady && (
              <p className="monthly-help">
                {s.purpose === "promotion"
                  ? "발신번호, 광고 발신자명, 무료 수신거부 번호와 문자 서비스 연결을 확인하세요."
                  : "발신번호와 문자 서비스 연결을 확인하세요."}
              </p>
            )}
            {s.purpose === "promotion" && (
              <p className="monthly-help">
                광고 문자는 한국 시간으로 08:00~20:59에만 보낼 수 있습니다.
              </p>
            )}
          </>
        )}
        {action.error && <p role="alert">{action.error}</p>}
        <div className="actions">
          <button
            type="button"
            disabled={action.busy}
            onClick={
              review
                ? () => {
                    setReview(false);
                    action.clearError();
                  }
                : close
            }
          >
            {review ? "문구 수정" : "취소"}
          </button>
          <button
            className={kind === "stop" ? "primary danger" : "primary"}
            disabled={action.busy || !canConfirm}
          >
            {action.busy
              ? "처리 중…"
              : kind === "stop"
                ? "일정 중단"
                : kind === "send"
                  ? "지금 발송하기"
                  : review
                    ? "이번 달 문구 승인"
                    : "문구 확인"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function focused(s: Schedule) {
  return location.hash === "#monthly/" + s.month + "/" + s.id;
}

function ArchivedAlerts({
  version,
  retry,
  done,
}: {
  version: number;
  retry: () => void;
  done: (message: string) => void;
}) {
  const { data, error } = useRead<(Schedule & { archived: boolean })[]>(
    "/api/monthly-attention",
    version,
    true,
  );
  const action = useAction();
  if (error) return <Status error={error} retry={retry} />;
  const archived = data?.filter((schedule) => schedule.archived);
  if (!archived?.length) return null;
  return (
    <section
      className="monthly-archive"
      aria-labelledby="monthly-archive-heading"
    >
      <h3 id="monthly-archive-heading">지난달 알림</h3>
      {archived.map((s) => (
        <article className="monthly-row" data-highlight={focused(s) || undefined} key={s.id + "/" + s.month}>
          <div className="monthly-details">
            <p className="monthly-when">
              <Bell size={15} /> {monthLabel(s.month)} · {stateLabels[s.state]}
            </p>
            <h4>{s.name}</h4>
            {s.hold_reason && <p className="monthly-help">{s.hold_reason}</p>}
          </div>
          <button
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                await api(
                  `${schedulesPath}/${s.id}/${s.month}/dismiss`,
                  "POST",
                );
                done(`${monthLabel(s.month)} 알림을 확인했습니다.`);
              })
            }
          >
            확인하고 닫기
          </button>
        </article>
      ))}
      {action.error && <p role="alert">{action.error}</p>}
    </section>
  );
}

export default function MonthlyMessages({
  senderReady,
  sender,
  onDispatch,
  onPractice,
}: {
  senderReady: boolean;
  sender?: Sender;
  onDispatch: () => void;
  onPractice: (schedule: Schedule) => void;
}) {
  const { version, refresh } = useAlertRefresh();
  const [choice, setChoice] = useState<DialogChoice | "create" | null>(null);
  const [notice, setNotice] = useState("");
  const { data, error, loading } = useRead<Schedule[]>(schedulesPath, version, true);
  // After a change the list on screen is out of date until the next one arrives. Periodic refreshes lock nothing.
  const [outdated, setOutdated] = useState(false);
  // Checking outdated keeps the effect of an earlier answer from undoing a lock that was set just after it.
  useEffect(() => { if (outdated && !loading) setOutdated(false); }, [outdated, loading]);
  useEffect(() => {
    if (data && !version) document.querySelector(".monthly-row[data-highlight]")?.scrollIntoView({block:"center"});
  }, [data,version]);
  function done(message: string) {
    if (choice && choice !== "create" && choice.kind === "send") onDispatch();
    window.dispatchEvent(new Event("meetly-monthly-updated"));
    setOutdated(true);
    // The event is ignored in a hidden window. This also drops an answer that was asked for before the change.
    refresh();
    setNotice(message);
    setChoice(null);
  }
  return (
    <section className="monthly-messages" aria-labelledby="monthly-heading">
      <div className="section-head">
        <h2 id="monthly-heading">월간 발송 일정</h2>
        <button className="primary" onClick={() => setChoice("create")}>
          <Plus size={16} />
          일정 추가
        </button>
      </div>
      {notice && (
        <p className="notice" role="status">
          {notice}
          <button
            type="button"
            aria-label="알림 닫기"
            onClick={() => setNotice("")}
          >
            ×
          </button>
        </p>
      )}
      <ArchivedAlerts version={version} retry={refresh} done={done} />
      {!data ? (
        <Status error={error} retry={refresh} />
      ) : data.length === 0 ? (
        <Empty>등록한 월간 발송 일정이 없습니다.</Empty>
      ) : (
        data.map((s) => {
          const canSend =
            senderReady && (s.purpose === "notice" || !!sender?.promotionReady);
          const editable =
            s.state !== "processing" &&
            s.state !== "dispatched" &&
            s.state !== "review" &&
            !s.batch_id;
          return (
            <article key={s.id} data-highlight={focused(s) || undefined} className="monthly-row">
              <div className="monthly-details">
                <p className="monthly-when">
                  <CalendarDays size={15} />
                  매월 {s.day}일 · {s.time} (한국 시각)
                </p>
                <h3>{s.name}</h3>
                <p className="monthly-help">
                  {s.mode === "automatic"
                    ? "승인 후 자동 발송"
                    : "알림 후 직접 발송"}{" "}
                  · {audienceLabel(s)}
                </p>
                <div
                  className={
                    s.attention ? "monthly-state attention" : "monthly-state"
                  }
                >
                  {s.attention && <Bell size={15} />}
                  <span>
                    {monthLabel(s.month)} · {stateLabels[s.state]}
                  </span>
                </div>
                {s.hold_reason && (
                  <p className="monthly-help">{s.hold_reason}</p>
                )}
              </div>
              <div className="monthly-controls">
                <button onClick={() => onPractice(s)}>이 일정으로 연습</button>
                {editable && (
                  <button
                    disabled={outdated}
                    onClick={() => setChoice({ kind: "approval", schedule: s })}
                  >
                    {s.body ? "승인 문구 수정" : "이번 달 문구 승인"}
                  </button>
                )}
                {editable && s.body && (
                  <button
                    disabled={!canSend || outdated}
                    className="primary"
                    onClick={() => setChoice({ kind: "send", schedule: s })}
                  >
                    지금 발송
                  </button>
                )}
                <button
                  onClick={() => setChoice({ kind: "stop", schedule: s })}
                >
                  일정 중단
                </button>
                {editable && s.body && !canSend && (
                  <p className="monthly-help">발신자 설정이 필요합니다.</p>
                )}
              </div>
            </article>
          );
        })
      )}
      {choice === "create" && (
        <CreateSchedule close={() => setChoice(null)} done={done} />
      )}
      {choice && choice !== "create" && (
        <ScheduleAction
          choice={choice}
          close={() => setChoice(null)}
          done={done}
          sender={sender}
          senderReady={
            senderReady &&
            (choice.schedule.purpose === "notice" || !!sender?.promotionReady)
          }
        />
      )}
    </section>
  );
}
