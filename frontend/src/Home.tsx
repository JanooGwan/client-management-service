import { AccountEmail } from "./AccountEmail";
import { useEffect, useState } from "react";
import { ArrowUpRight, Check } from "lucide-react";
import PushSettings from "./PushSettings";
import { hasDevice } from "./device";
import { api, inDemo, localInput, useRead, type RecordItem, type Session } from "./data";
import { Demo } from "./Demo";
import { dueFormat, stateLabels, type Schedule } from "./MonthlyMessages";
import { Pages, Status, useAction } from "./ui";
import "./home.css";

const time = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
const date = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "long" });
const size = 4;
type ReadProps = { version: number; refresh: () => void };

function DailyList({ day, version, refresh }: ReadProps & { day?: string }) {
  const [page, setPage] = useState(0);
  const action = useAction();
  const start = new Date((day ?? localInput().slice(0, 10)) + "T00:00:00");
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const path = day ? "/api/events?from=" + start.toISOString() + "&to=" + end.toISOString() + "&" : "/api/open-tasks?";
  const { data, error } = useRead<RecordItem[]>(path + "limit=" + (size + 1) + "&offset=" + page * size, version);
  return (
    <section className={day ? "today-list" : "home-tasks"}>
      <h2>{day ? <a href="#events">오늘 일정 <ArrowUpRight size={19} /></a> : "남은 할 일"}</h2>
      {action.error && <p role="alert">{action.error}</p>}
      {!data ? <Status error={error} retry={refresh} /> : <>
        {!data.length && <p>{page ? "이 페이지에 남은 항목이 없어요." : day ? "오늘은 등록한 일정이 없어요." : "남은 할 일이 없어요."}</p>}
        {data.slice(0, size).map(row => (
          <div className="home-row" key={row.id}>
            {row.starts_at && <time dateTime={row.starts_at}>
              {new Date(row.starts_at) < start ? "이전부터" : time.format(new Date(row.starts_at))}
            </time>}
            <a href={"#customer/" + row.customer_id}>{row.title}<small>{row.customer_name}</small></a>
            {!day && <button disabled={action.busy} aria-label={row.customer_name + " " + row.title + " 완료"}
              onClick={() => void action.run(async () => {
                await api("/api/open-tasks/" + row.id + "/complete", "POST");
                if (page && data.length === 1) setPage(page - 1);
                refresh();
              })}><Check size={16} /> 완료</button>}
          </div>
        ))}
        <Pages page={page} more={data.length > size} change={setPage} />
      </>}
    </section>
  );
}

function Estimate({ schedule, version }: { schedule: Schedule; version: number }) {
  const { data, error } = useRead<{ count: number }>(
    "/api/monthly-schedules/" + schedule.id + "/" + schedule.month + "/preview", version,
  );
  return <span>{data ? "예상 수신 번호 " + data.count + "개" : error ? "대상 확인 필요" : "대상 확인 중"}</span>;
}

function Monthly({ version, refresh }: ReadProps) {
  const { data, error } = useRead<Schedule[]>("/api/monthly-schedules", version);
  const rows = data?.slice().sort((a, b) => Number(b.attention) - Number(a.attention) || a.due_at.localeCompare(b.due_at));
  return (
    <section className="home-month">
      <h2><a href="#monthly">이번 달 문자 <ArrowUpRight size={19} /></a></h2>
      {!rows ? <Status error={error} retry={refresh} /> : <>
        {!rows.length && <a href="#monthly">월간 발송 일정 추가하기 →</a>}
        {rows.slice(0, 3).map(s => (
          <a className="home-row" key={s.id} href="#monthly">
            <div>{s.name}<small>{dueFormat.format(new Date(s.due_at))} · {s.mode === "automatic" ? "자동 발송" : "직접 발송"}</small></div>
            <span>{stateLabels[s.state]}</span>
            {!s.batch_id && s.state !== "processing" && <Estimate schedule={s} version={version} />}
          </a>
        ))}
        {rows.length > 3 && <a href="#monthly">전체 {rows.length}건 보기 →</a>}
      </>}
      {hasDevice() && !inDemo() && <PushSettings />}
    </section>
  );
}

export default function Home({ user }: { user: Session }) {
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion(n => n + 1);
  useEffect(() => {
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  const day = localInput().slice(0, 10);
  return (
    <main className="workspace advisor-home">
      <div className="book-heading">
        <h1>{date.format(new Date())}</h1>
        <a href="#customers">고객 수첩 <ArrowUpRight size={18} /></a>
      </div>
      {!inDemo() && <AccountEmail email={user.email} />}
      <div className="home-panels">
        <DailyList key={day} day={day} version={version} refresh={refresh} />
        <DailyList version={version} refresh={refresh} />
        <Monthly version={version} refresh={refresh} />
      </div>
      {!user.token.includes(".") && <Demo user={user} />}
    </main>
  );
}
