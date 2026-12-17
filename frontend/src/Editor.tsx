import { displayPhone } from "./phone";
import { useState } from "react";
import {
  api,
  ApiError,
  dateTime,
  labels,
  localInput,
  paged,
  useRead,
  LIMIT,
  type Kind,
  type Customer,
  type CustomerDetail,
  type RecordItem,
} from "./data";
import PhoneField from "./PhoneField";
import { Modal, Pages, SearchBox, Status, useAction } from "./ui";

export type Edit = {
  item?: RecordItem;
  draft?: { title: string; starts_at: string; ends_at: string };
  remove?: boolean;
} & (
  | { kind: "customer"; customer?: CustomerDetail }
  | { kind: Kind; customer?: Customer }
);
type Props = {
  edit: Edit;
  close: () => void;
  refreshCustomer: () => void;
  done: (removedCustomer?: boolean) => void;
};

function preserveTime(input: string, original?: string) {
  return original && localInput(original) === input
    ? original
    : new Date(input).toISOString();
}
function Picker({
  chosen,
  choose,
}: {
  chosen: string;
  choose: (id: string) => void;
}) {
  const [q, setQ] = useState(""),
    [p, page] = useState(0),
    [v, refresh] = useState(0);
  const { data, error } = useRead<Customer[]>(
    paged("/api/customers?q=" + encodeURIComponent(q), p),
    v,
  );
  return (
    <div className="picker">
      <b>고객 선택</b>
      <SearchBox
        value={q}
        change={(v) => {
          setQ(v);
          page(0);
        }}
      />
      {data ? (
        <>
          <div className="choices">
            {data.slice(0, LIMIT).map((c) => (
              <label key={c.id}>
                <input
                  type="radio"
                  name="customer"
                  required
                  checked={chosen === c.id}
                  onChange={() => choose(c.id)}
                />
                {c.name} <small>{c.phone && displayPhone(c.phone)}</small>
              </label>
            ))}
            {!data.length && (
              <p>먼저 고객 수첩에서 고객을 추가하세요.</p>
            )}
          </div>
          <Pages page={p} more={data.length > LIMIT} change={page} />
        </>
      ) : (
        <Status error={error} retry={() => refresh(v + 1)} />
      )}
    </div>
  );
}
export default function Editor({ edit, close, done, refreshCustomer }: Props) {
  const { kind, customer, item, remove } = edit;
  const isCustomer = kind === "customer",
    existing = isCustomer ? customer : item;
  const [selected, setSelected] = useState(
    customer?.id || item?.customer_id || "",
  );
  const [start, setStart] = useState(() => localInput(item?.starts_at ?? edit.draft?.starts_at)),
    [end, setEnd] = useState(() =>
      localInput(item?.ends_at ?? edit.draft?.ends_at ?? new Date(Date.now() + 3600000).toISOString()),
    );
  // Saving again after a lost response must not add a second record.
  const [newId] = useState(() => crypto.randomUUID());
  const [attempt, retry] = useState(0);
  const [conflict, setConflict] = useState(false);
  // Set when someone changed this record first. Saving again then replaces that version on purpose.
  const [latest, setLatest] = useState<RecordItem>();
  const [outdated, setOutdated] = useState("");
  const preview = useRead<Record<Kind, number> & { name: string; version: string }>(
    remove && isCustomer && customer
      ? "/api/customers/" + customer.id + "/deletion-preview"
      : null,
    attempt,
  );
  const action = useAction();
  function dismiss() {
    if (action.busy) return;
    close();
    if (conflict || latest) refreshCustomer();
  }
  async function saveRecord(path: string, body?: object) {
    const stored = latest ?? item;
    try {
      if (stored) await api(path + "?version=" + stored.version, remove ? "DELETE" : "PUT", body);
      else await api(path.slice(0, path.lastIndexOf("/")) + "?id=" + newId, "POST", body);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) throw error;
      setOutdated(error.message);
      setLatest(await api<RecordItem>(path));
      return;
    }
    done();
  }
  async function saveCustomer(path: string, version: string, body?: object) {
    try {
      await api(path + "?version=" + version, remove ? "DELETE" : "PUT", body);
      done(remove);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setConflict(true);
      throw error;
    }
  }
  const name = isCustomer ? "고객" : labels[kind];
  const title = name + " " + (remove ? "삭제" : existing ? "수정" : "추가");
  return (
    <Modal title={title} close={dismiss} guard={!remove}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (conflict) return;
          const fields = new FormData(e.currentTarget);
          const str = (k: string) => String(fields.get(k) ?? "").trim();
          void action.run(async () => {
            const base = "/api/customers";
            const path = isCustomer
              ? customer
                ? base + "/" + customer.id
                : base
              : base +
                "/" +
                selected +
                "/" +
                kind +
                "/" + (item?.id ?? newId);
            if (remove) {
              if (isCustomer) {
                if (preview.data) await saveCustomer(path, preview.data.version);
                return;
              }
              return saveRecord(path);
            }
            let body: object;
            if (isCustomer)
              body = {
                name: str("name"),
                email: str("email") || null,
                phone: str("phone") || null,
              };
            else if (kind === "notes")
              body = {
                body: str("body"),
                consulted_at: preserveTime(
                  str("consulted_at"),
                  item?.consulted_at,
                ),
              };
            else if (kind === "tasks")
              body = {
                title: str("title"),
                completed: (latest ?? item)?.completed ?? false,
              };
            else {
              if (!selected) throw new Error("고객을 선택하세요.");
              body = {
                title: str("title"),
                starts_at: preserveTime(start, item?.starts_at),
                ends_at: preserveTime(end, item?.ends_at),
              };
            }
            if (isCustomer && customer) return saveCustomer(path, customer.version, body);
            if (!isCustomer) return saveRecord(path, body);
            await api(path + "?id=" + newId, "POST", body);
            done();
          });
        }}
      >
        {latest && (
          <section className="latest-record" aria-labelledby="latest-record">
            <p role="alert">{outdated}</p>
            <h3 id="latest-record">지금 저장된 내용</h3>
            {latest.consulted_at && <small>{dateTime(latest.consulted_at)}</small>}
            {latest.starts_at && <small>{dateTime(latest.starts_at)} – {dateTime(latest.ends_at!)}</small>}
            {kind === "tasks" && <small>{latest.completed ? "완료" : "미완료"}</small>}
            <p className="latest-text">{latest.body ?? latest.title}</p>
          </section>
        )}
        {remove ? (
          !conflict && <>
            <p>
              <strong>
                {customer && isCustomer ? preview.data?.name ?? customer.name : (latest ?? item)?.title || name}
              </strong>{" "}
              삭제할까요? 삭제하면 되돌릴 수 없습니다.
            </p>
            {isCustomer &&
              customer &&
              (preview.data ? (
                <p>
                  이 고객의 상담 메모 {preview.data.notes}개, 할 일{" "}
                  {preview.data.tasks}개, 일정 {preview.data.events}개와 계약,
                  문자 수신 동의 기록도 함께 삭제됩니다.
                </p>
              ) : (
                <Status
                  error={preview.error}
                  retry={() => retry(attempt + 1)}
                />
              ))}
          </>
        ) : isCustomer ? (
          <>
            <label>
              고객 이름
              <input
                name="name"
                maxLength={160}
                required
                defaultValue={customer?.name}
                autoFocus
              />
            </label>
            <PhoneField initial={customer?.phone ?? ""} />
            <label>
              이메일
              <input
                name="email"
                type="email"
                maxLength={254}
                defaultValue={customer?.email || ""}
              />
            </label>
          </>
        ) : (
          <>
            {!customer && !item ? (
              <Picker chosen={selected} choose={setSelected} />
            ) : null}
            {kind === "notes" ? (
              <>
                {customer && (
                  <p className="note-owner">{customer.name} {customer.phone && displayPhone(customer.phone)}</p>
                )}
                <label>
                  상담 일시
                  <input
                    type="datetime-local"
                    name="consulted_at"
                    max="9999-12-31T23:59"
                    required
                    defaultValue={localInput(item?.consulted_at)}
                  />
                </label>
                <label>
                  상담 내용
                  <textarea
                    aria-label="상담 내용"
                    name="body"
                    required
                    rows={6}
                    maxLength={10000}
                    defaultValue={item?.body}
                  />
                </label>
              </>
            ) : (
              <label>
                {name} 제목
                <input
                  name="title"
                  maxLength={240}
                  required
                  autoFocus
                  defaultValue={item?.title ?? edit.draft?.title}
                />
              </label>
            )}
            {kind === "events" && (
              <>
                <label>
                  시작 일시
                  <input
                    type="datetime-local"
                    max="9999-12-31T23:59"
                    required
                    value={start}
                    onChange={(e) => setStart(e.target.value)}
                  />
                </label>
                <label>
                  종료 일시
                  <input
                    type="datetime-local"
                    required
                    max="9999-12-31T23:59"
                    min={start}
                    value={end}
                    onChange={(e) => setEnd(e.target.value)}
                  />
                </label>
              </>
            )}
          </>
        )}
        {action.error && <p role="alert">{action.error}</p>}
        <div className="actions">
          <button type="button" disabled={action.busy} onClick={dismiss}>
            {conflict ? "최신 정보 보기" : "취소"}
          </button>
          {!conflict && (
            <button
              className={"primary " + (remove ? "danger" : "")}
              disabled={
                action.busy ||
                (!selected && !isCustomer) ||
                Boolean(remove && isCustomer && !preview.data)
              }
            >
              {action.busy ? "처리 중…" : remove ? "삭제" : latest ? "내 내용으로 저장" : "저장"}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
