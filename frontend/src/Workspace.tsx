import { LabelManager } from "./Labels";
import DirectoryFilters, { type Filters } from "./DirectoryFilters";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  Check,
  ContactRound,
  FileText,
  ListTodo,
  NotebookText,
  Pencil,
  Phone,
  Plus,
  Trash2,
} from "lucide-react";
import {
  api,
  ApiError,
  inDemo,
  dateTime,
  dayStart,
  labels,
  LIMIT,
  localInput,
  paged,
  useRead,
  type Customer,
  type CustomerDetail,
  type Kind,
  type RecordItem,
} from "./data";
import { displayPhone } from "./phone";
import Editor, { type Edit } from "./Editor";
import { Empty, Pages, SearchBox, Status, useAction } from "./ui";

import DirectoryAgenda from "./DirectoryAgenda";
import Timeline from "./Timeline";
import Reconcile from "./Reconcile";
import ContactImport from "./ContactImport";
import CustomerMessaging from "./CustomerMessaging";
import "./customer.css";
import Notifications from "./Notifications";

type Common = { version: number; refresh: () => void; edit: (v: Edit) => void };
const emptyRecords = {
  notes: "아직 작성한 상담 메모가 없습니다.",
  tasks: "등록한 할 일이 없습니다.",
  events: "등록한 일정이 없습니다.",
};
const icons = { tasks: ListTodo, notes: NotebookText, events: CalendarDays };
function Heading({
  title,
  add,
  onAdd,
}: {
  title: string;
  add: string;
  onAdd: () => void;
}) {
  return (
    <div className="page-heading">
      <h1>{title}</h1>
      <button className="primary" onClick={onAdd}>
        <Plus size={17} />
        {add}
      </button>
    </div>
  );
}
function Customers({
  version,
  refresh,
  edit,
  q,
  filters,
  filter,
  search,
  page,
  setPage,
  imported,
}: Common & {
  imported: (notice: string) => void;
  q: string;
  filters: Filters;
  filter: (value: Filters) => void;
  search: (q: string) => void;
  page: number;
  setPage: (p: number) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const [comparing, setComparing] = useState(false);
  const [importing, setImporting] = useState(false);
  // The export must use what is in the box, even before the list does.
  const [typed, setTyped] = useState(q);
  const { data, error } = useRead<(Customer & { last_consulted_at: string | null })[]>(
    paged("/api/customers?" + new URLSearchParams({ q, ...filters }), page),
    version,
  );
  const searching = !!q || Object.keys(filters).length > 0;
  const firstVisit = data?.length === 0 && !searching && page === 0;
  const addCustomer = () => edit({ kind: "customer" });
  const showAddInHeader = !data || data.length > 2;
  return (
    <>
      <section className="directory-layout" aria-labelledby="customer-title">
        <div className="book-heading">
          <h1 id="customer-title" ref={title} tabIndex={-1}>고객 수첩</h1>
          <div className="book-tools">
            {!inDemo() && <button onClick={() => setComparing(true)}>계약 명단 대조</button>}
            {firstVisit && <LabelManager />}
            {!firstVisit && <>
            {!inDemo() && <button onClick={() => setImporting(true)}><ContactRound size={16} /> 연락처 가져오기</button>}
            {showAddInHeader && <button className="primary" onClick={addCustomer}><Plus size={16} /> 고객 추가</button>}
            </>}
          </div>
        </div>
        {!firstVisit && <SearchBox value={q} change={search} typed={setTyped} />}
        <DirectoryAgenda version={version} />
        <div className="book-results">
          {!firstVisit && <DirectoryFilters done={imported} refresh={refresh} q={typed} filters={filters} change={filter} version={version} />}
          {!data ? <Status error={error} retry={refresh} /> : (
            <>
              {!data.length && !firstVisit && (
                <Empty>
                  {searching ? "검색 결과가 없습니다." : "이 페이지에 고객이 없습니다."}
                  <button onClick={() => { search(""); filter({}); }}>
                    {searching ? "전체 고객 보기" : "처음으로"}
                  </button>
                </Empty>
              )}
              <div className="contact-cards">
                {data.slice(0, LIMIT).map(c => (
                  <article key={c.id} className="book-contact">
                    <a className="contact-card" href={"#customer/" + c.id}>
                      <strong>{c.name}</strong>
                      <div className="card-contact">
                        {c.phone && <span>{displayPhone(c.phone)}</span>}
                        {c.email && <span>{c.email}</span>}
                        {!c.phone && !c.email && <span>연락처 미등록</span>}
                        <span>{c.last_consulted_at ? "마지막 상담 " + new Date(c.last_consulted_at).toLocaleDateString("ko-KR") : "상담 기록 없음"}</span>
                      </div>
                      <ArrowUpRight size={18} aria-hidden="true" />
                    </a>
                    <button className="quick-note" aria-label={c.name + " 상담 메모 추가"}
                      onClick={() => edit({ kind: "notes", customer: c })}>
                      <NotebookText size={16} /> 메모
                    </button>
                  </article>
                ))}
                {!showAddInHeader && <button className={firstVisit ? "book-entry" : "contact-add"} onClick={addCustomer}>
                  <Plus size={24} />{firstVisit ? "첫 고객 추가" : "고객 추가"}
                </button>}
                {firstVisit && !inDemo() && <button className="book-entry import-entry" onClick={() => setImporting(true)}>
                  <ContactRound size={24} />연락처 가져오기
                </button>}
              </div>
              <Pages page={page} more={data.length > LIMIT} change={next => {
                setPage(next);
                title.current?.focus({ preventScroll: true });
                title.current?.scrollIntoView({ block: "start" });
              }} />
            </>
          )}
        </div>
      </section>
      {comparing && <Reconcile close={() => setComparing(false)} done={message => {
        setComparing(false);
        imported(message);
      }} />}
      {importing && (
        <ContactImport
          close={() => setImporting(false)}
          manual={() => {
            setImporting(false);
            edit({ kind: "customer" });
          }}
          done={(message) => {
            setImporting(false);
            imported(message);
          }}
        />
      )}

    </>
  );
}
function Records({
  selected,
  kind,
  customer,
  version,
  refresh,
  edit,
}: Common & { kind: Kind; customer?: Customer; selected?: string }) {
  const [page, setPage] = useState(0),
    [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const action = useAction();
  const params = new URLSearchParams();
  const first = dayStart(from), last = dayStart(to, 1);
  if (first) params.set("from", first);
  if (last) params.set("to", last);
  const path = customer
    ? "/api/customers/" + customer.id + "/" + kind
    : "/api/events?" + params;
  const [showAll, setShowAll] = useState(false);
  const single = customer && kind === "events" && !showAll && selected;
  const result = useRead<RecordItem[] | RecordItem>(single ? path + "/" + single : paged(path, page), version, true);
  const {error, loading} = result;
  const data = result.data && (Array.isArray(result.data) ? result.data : [result.data]);
  // Without a start date the server lists upcoming events first, then past ones.
  const past = kind === "events" && !first && !single
    ? data?.findIndex(item => new Date(item.ends_at!).getTime() < Date.now()) : -1;
  const hasPeriod = Boolean(from || to);
  const firstEmptyCalendar = !customer && page === 0 && !hasPeriod && data?.length === 0;
  function resetPeriod() {
    setFrom("");
    setTo("");
    setPage(0);
  }
  const Icon = icons[kind];
  const add = () => edit({ kind, customer });
  return (
    <>
      {!customer ? (
        <>
          <Heading
            title="전체 일정"
            add="일정 추가"
            onAdd={add}
          />
          {!firstEmptyCalendar && (
            <div className="toolbar dates">
              <label>
                시작 날짜
                <input
                  type="date"
                  max={to || "9999-12-31"}
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
              <label>
                종료 날짜
                <input
                  type="date"
                  min={from || undefined}
                  max="9999-12-31"
                  value={to}
                  onChange={(e) => {
                    setTo(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
              <button onClick={() => {
                const today = localInput().slice(0, 10);
                setFrom(today);
                setTo(today);
                setPage(0);
              }}>오늘</button>
              <button onClick={resetPeriod}>전체 기간</button>
            </div>
          )}
        </>
      ) : (
        <div className="section-head">
          <h2>{labels[kind]}</h2>
          {single && <button onClick={() => setShowAll(true)}>전체 일정 보기</button>}
          <button onClick={add}>
            <Plus size={16} />
            {labels[kind]} 추가
          </button>
        </div>
      )}
      {action.error && <p role="alert">{action.error}</p>}
      {!data ? (
        <Status error={error} retry={refresh} />
      ) : firstEmptyCalendar ? (
        <Empty>
          등록된 일정이 없습니다.
          <button onClick={add}>첫 일정 추가</button>
        </Empty>
      ) : !customer && !data.length && hasPeriod && page === 0 ? (
        <Empty>
          선택한 기간에 일정이 없습니다.
          <button onClick={resetPeriod}>기간 초기화</button>
        </Empty>
      ) : !data.length ? (
        <Empty>
          {page
            ? "이 페이지에 항목이 없습니다."
            : emptyRecords[kind]}
        </Empty>
      ) : (
        data.slice(0, LIMIT).map((item, index) => (
          <Fragment key={item.id}>
          {index === past && <h3 className="past-heading">지난 일정</h3>}
          <article className="record">
            {kind === "tasks" ? (
              <button
                className={"tick " + (item.completed ? "checked" : "")}
                disabled={action.busy || loading}
                aria-label={
                  item.title +
                  (item.completed ? " 미완료로 변경" : " 완료로 변경")
                }
                aria-pressed={item.completed}
                onClick={() =>
                  void action.run(async () => {
                    try {
                      await api(path + "/" + item.id + "?version=" + item.version, "PUT", {
                        title: item.title,
                        completed: !item.completed,
                      });
                    } catch (error) {
                      if (error instanceof ApiError && error.status === 409) refresh();
                      throw error;
                    }
                    refresh();
                  })
                }
              >
                {item.completed && <Check size={15} />}
              </button>
            ) : (
              <Icon size={18} />
            )}
            <div className="record-text">
              {kind === "events" && (
                <small>
                  {dateTime(item.starts_at!)} – {dateTime(item.ends_at!)}
                </small>
              )}
              {kind === "notes" && (
                <small>{dateTime(item.consulted_at!)}</small>
              )}
              <p className={item.completed ? "completed" : ""}>
                {item.body || item.title}
              </p>
              {kind === "tasks" && (
                <small>{item.completed ? "완료" : "미완료"}</small>
              )}
              {!customer && (
                <a href={"#customer/" + item.customer_id}>
                  {item.customer_name}
                  <ArrowUpRight size={13} />
                </a>
              )}
            </div>
            <button
              className="icon"
              disabled={loading}
              aria-label={labels[kind] + " 수정"}
              onClick={() => edit({ kind, customer, item })}
            >
              <Pencil size={16} />
            </button>
            <button
              className="icon"
              disabled={loading}
              aria-label={labels[kind] + " 삭제"}
              onClick={() => edit({ kind, customer, item, remove: true })}
            >
              <Trash2 size={16} />
            </button>
          </article>
          </Fragment>
        ))
      )}
      <Pages
        page={page}
        more={!!data && data.length > LIMIT}
        change={setPage}
      />
    </>
  );
}
function Detail({
  focus,
  id,
  notify,
  ...common
}: Common & { focus?: {kind:string;id:string}; id: string; notify: (message: string) => void }) {
  const { data: customer, error } = useRead<CustomerDetail>(
    "/api/customers/" + encodeURIComponent(id),
    common.version,
    true,
  );
  const [showBrief, toggleBrief] = useState(false);
  const [kind, setKind] = useState<Kind | "messaging" | "timeline">(focus?.kind === "contract" ? "messaging" : focus?.kind === "event" ? "events" : "tasks");
  return (
    <>
      <a className="back" href="#customers">
        <ArrowLeft size={16} />
        고객 수첩
      </a>
      {!customer ? (
        <Status error={error} retry={common.refresh} />
      ) : (
        <>
          <div className="page-heading customer-heading">
            <div>
              <h1>{customer.name}</h1>
              {customer.email && (inDemo() ? <span>{customer.email}</span> :
                <a className="profile-email" href={`mailto:${customer.email}`}>
                  {customer.email}
                </a>
              )}
              {!customer.phone && !customer.email && <p className="contact">등록된 연락처 없음</p>}
              <div className="profile-actions">
                {customer.phone && (inDemo() ? <span>{displayPhone(customer.phone)}</span> :
                  <a className="call-customer" href={`tel:${customer.phone}`}>
                    <Phone size={16} /> 전화하기 <span>{displayPhone(customer.phone)}</span>
                  </a>
                )}
                <button onClick={() => {
                  setKind("notes");
                  common.edit({ kind: "notes", customer });
                }}>
                  <NotebookText size={16} /> 상담 메모 추가
                </button>
              </div>
            </div>
            <details className="profile-more">
              <summary>더보기</summary>
              <div onClick={e => { e.currentTarget.closest("details")!.open = false; }}>
                <button onClick={() => common.edit({ kind: "customer", customer })}>
                  <Pencil size={15} /> 정보 수정
                </button>
                <button onClick={() => common.edit({ kind: "customer", customer, remove: true })}>
                  <Trash2 size={15} /> 고객 삭제
                </button>
              </div>
            </details>
          </div>
          <div className="label-tools assigned-labels"><LabelManager customerId={id} /></div>
          <div className="tabs">
            {(["tasks", "notes", "events"] as Kind[]).map((k) => {
              const Icon = icons[k];
              return (
                <button
                  key={k}
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                >
                  <Icon size={17} />
                  {labels[k]}
                </button>
              );
            })}
            <button
              aria-pressed={kind === "messaging"}
              onClick={() => setKind("messaging")}
            >
              <FileText size={17} />
              계약·수신 동의
            </button>
            <button aria-pressed={kind === "timeline"} onClick={() => setKind("timeline")}>
              <NotebookText size={17} /> 타임라인
            </button>
          </div>
          {kind === "timeline" ? (
            <Timeline customer={customer} showBrief={showBrief} toggle={toggleBrief} {...common} />
          ) : kind === "messaging" ? (
            <CustomerMessaging
              focusId={focus?.kind === "contract" ? focus.id : undefined}
              customer={customer}
              refreshCustomer={common.refresh}
              notify={notify}
            />
          ) : (
            <Records key={kind} selected={focus?.kind === "event" ? focus.id : undefined} kind={kind} customer={customer} {...common} />
          )}
        </>
      )}
    </>
  );
}
export default function Workspace({ route }: { route: string }) {
  const [editor, edit] = useState<Edit | null>(null),
    [version, setVersion] = useState(0),
    [q, setQ] = useState(""),
    [filters, setFilters] = useState<Filters>({}),
    [page, setPage] = useState(0),
    [notice, setNotice] = useState("");
  const deleted = useRef(false);
  useEffect(() => {
    setNotice(deleted.current ? "삭제했습니다." : "");
    deleted.current = false;
  }, [route]);
  const refresh = () => setVersion((v) => v + 1);
  const common = {
    version,
    refresh,
    edit: (v: Edit) => {
      setNotice("");
      edit(v);
    },
  };
  const [,id,kind,record] = route.startsWith("customer/") ? route.split("/") : [];
  const focus = record && /^[a-f0-9-]{36}$/.test(record) ? {kind,id:record} : undefined;
  return (
    <main className="workspace">
      {notice && (
        <p className="notice" role="status">
          <Check size={15} />
          {notice}
          <button aria-label="알림 닫기" onClick={() => setNotice("")}>
            ×
          </button>
        </p>
      )}
      {route === "notifications" ? <Notifications /> : id ? (
        <Detail key={route} focus={focus} id={id} notify={setNotice} {...common} />
      ) : route === "events" ? (
        <Records {...common} kind="events" />
      ) : (
        <Customers
          {...common}
          q={q}
          filters={filters}
          filter={value => { setFilters(value); setPage(0); }}
          page={page}
          setPage={setPage}
          imported={(message) => {
            setNotice(message);
            setQ("");
            setFilters({});
            setPage(0);
            refresh();
          }}
          search={(s) => {
            setQ(s);
            setPage(0);
          }}
        />
      )}
      {editor && (
        <Editor
          edit={editor}
          close={() => edit(null)}
          refreshCustomer={refresh}
          done={(removed) => {
            setNotice(editor.remove ? "삭제했습니다." : "저장했습니다.");
            edit(null);
            if (!id && editor.kind === "notes") {
              setNotice(`${editor.customer?.name} 고객의 상담 메모를 저장했습니다.`);
              if (filters.sort || filters.inactiveDays) setPage(0);
            }
            refresh();
            window.dispatchEvent(new Event("meetly-alerts-updated"));
            if (focus && editor.kind === "events" && editor.remove) location.hash = "notifications";
            if (removed) {
              deleted.current = true;
              location.hash = "customers";
              setPage(0);
            }
          }}
        />
      )}
    </main>
  );
}
