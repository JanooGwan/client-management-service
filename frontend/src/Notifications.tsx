import { useEffect, useState } from "react";
import { ArrowUpRight, Bell, CalendarDays, Check, CheckCheck, FileClock, Mail, MessageSquare, RefreshCw } from "lucide-react";
import { api, LIMIT, useRead } from "./data";
import { Pages, Status, useAction } from "./ui";
import { alertState, categories, target, visibleItems, type AlertItem, type Category } from "./notificationItems";
import "./notifications.css";

const icons = {event: CalendarDays, contract: FileClock, monthly: MessageSquare};
const date = new Intl.DateTimeFormat("ko-KR", {month:"long", day:"numeric", timeZone:"Asia/Seoul"});
const time = new Intl.DateTimeFormat("ko-KR", {hour:"numeric", minute:"2-digit", timeZone:"Asia/Seoul"});
const hints = {
  all: "읽지 않은 알림부터 보여요. 읽어도 계약 상태나 문자 승인은 바뀌지 않아요.",
  event: "24시간 안에 시작하는 일정과 진행 중인 일정, 지난 7일의 일정을 보여요.",
  contract: "유지 중인 계약의 만료일을 기준으로 전후 30일 동안 보여요.",
  monthly: "이번 달 자동 발송 승인 대기와 이번 달·지난달에 확인이 필요한 문자를 보여요.",
};

export function useAlertRefresh() {
  const [version, set] = useState(0);
  const refresh = () => set(v => v + 1);
  useEffect(() => {
    const update = () => { if (!document.hidden) refresh(); };
    const timer = window.setInterval(update, 60000);
    const events = ["focus","meetly-monthly-updated","meetly-alerts-updated"];
    events.forEach(name => window.addEventListener(name,update));
    document.addEventListener("visibilitychange",update);
    return () => {
      window.clearInterval(timer);
      events.forEach(name => window.removeEventListener(name,update));
      document.removeEventListener("visibilitychange",update);
    };
  },[]);
  return {version,refresh};
}

export default function Notifications() {
  const {version,refresh} = useAlertRefresh();
  const {data, error} = useRead<{items:AlertItem[]; unread:number}>("/api/notifications",version,true);
  const [category, choose] = useState<Category>("all");
  const [unread, filter] = useState(false);
  const [page,setPage] = useState(0);
  const action = useAction();
  const items = data ? visibleItems(data.items, category, unread, Date.now()) : [];
  const current = Math.min(page,Math.max(0,Math.ceil(items.length/LIMIT)-1));
  const rows = items.slice(current*LIMIT,(current+1)*LIMIT);
  const unseen = rows.filter(item => !item.read);

  function mark(selection: AlertItem[], read: boolean, destination?: string) {
    void action.run(async () => {
      await api("/api/notifications/read","PUT",{keys:selection.map(item => item.key),read});
      window.dispatchEvent(new Event("meetly-alerts-updated"));
      if (destination && location.hash === "#notifications") location.hash = destination;
    });
  }
  return <section className="inbox" aria-labelledby="inbox-heading">
    <div className="book-heading">
      <h1 id="inbox-heading">알림 센터</h1>
      <button className="icon" aria-label="알림 새로고침" disabled={action.busy}
        onClick={() => {action.clearError(); refresh();}}><RefreshCw size={18} /></button>
    </div>
    <div className="inbox-filters" role="group" aria-label="알림 종류">
      {(Object.keys(categories) as Category[]).map(key =>
        <button key={key} aria-pressed={key === category} onClick={() => {choose(key);setPage(0);}}>
          {categories[key]}
        </button>)}
    </div>
    <p className="inbox-hint">{hints[category]}</p>
    {action.error && <p role="alert">{action.error}</p>}
    {!data ? <Status error={error} retry={refresh} /> : <>
      <div className="inbox-tools">
        <label className="import-name">
          <input type="checkbox" checked={unread} onChange={e => { filter(e.target.checked);setPage(0); }} />
          읽지 않음 {data.items.filter(item => !item.read && (category === "all" || item.kind === category)).length}건
        </label>
        {unseen.length > 0 && <button disabled={action.busy} onClick={() => mark(unseen,true)}>
          <CheckCheck size={16}/> {unseen.length}건 읽음 처리
        </button>}
      </div>
      {!rows.length ? <div className="empty"><Bell size={22}/>{unread ? "읽지 않은 알림이 없어요." : "지금 확인할 알림이 없어요."}
        {(unread || category !== "all") && <button onClick={() => {filter(false);choose("all");setPage(0);}}>전체 알림 보기</button>}
      </div> : <ul className="inbox-list">
        {rows.map(item => {
          const Icon = icons[item.kind];
          const at = new Date(item.dueAt);
          const title = item.kind === "monthly" ? item.title : item.customerName + " · " + item.title;
          return <li key={item.key} className={item.read ? "seen" : ""}>
            <a href={target(item)} onClick={event => {
              if (item.read || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              mark([item],true,target(item));
            }}>
              <span className="inbox-symbol"><Icon size={20} /></span>
              <span className="inbox-text">
                <span className="inbox-meta">
                  {categories[item.kind]} · {alertState(item)}
                  {!item.read && <b>새 알림</b>}
                </span>
                <strong>{title}</strong>
                <time dateTime={item.dueAt}>{date.format(at)}
                  {item.kind !== "contract" && " " + time.format(at) + " (한국 시간)"}
                </time>
              </span>
              <ArrowUpRight size={17} />
            </a>
            <button disabled={action.busy} title={item.read ? "읽지 않음으로 변경" : "읽음 처리"} aria-label={title + (item.read ? " 읽지 않음으로 변경" : " 읽음 처리")}
              onClick={() => mark([item],!item.read)}>
              {item.read ? <><Mail size={15}/><span>안 읽음으로</span></> : <><Check size={16}/><span>읽음</span></>}
            </button>
          </li>;
        })}
      </ul>}
      <Pages page={current} more={(current+1)*LIMIT < items.length} change={next => {
        setPage(next);window.scrollTo(0,0);
      }} />
    </>}
  </section>;
}
