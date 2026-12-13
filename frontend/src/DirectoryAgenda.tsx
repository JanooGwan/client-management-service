import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { useRead, type RecordItem } from "./data";
import { Status } from "./ui";

const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const dateLabel = new Intl.DateTimeFormat("ko-KR", { month: "short", day: "numeric" });
const timeLabel = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });

export default function DirectoryAgenda({ version }: { version: number }) {
  const [now, setNow] = useState(() => new Date());
  const [expanded, setExpanded] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const year = now.getFullYear();
  const month = now.getMonth();
  const first = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const today = new Date(year, month, now.getDate()).toISOString();
  const { data, error } = useRead<RecordItem[]>(
    "/api/events?limit=3&from=" + encodeURIComponent(today), version + retry,
  );

  return (
    <aside className="directory-agenda" aria-label="달력과 일정">
      <section className="desk-calendar">
        <span>{year}년</span>
        <h2>{month + 1}월</h2>
        <div className="calendar-days" aria-label={`오늘은 ${month + 1}월 ${now.getDate()}일`}>
          {weekdays.map(day => <span className="weekday" key={day}>{day}</span>)}
          {Array.from({ length: days }, (_, i) => (
            <span key={i} style={i === 0 ? { gridColumnStart: first + 1 } : undefined}
              aria-current={i + 1 === now.getDate() ? "date" : undefined}>{i + 1}</span>
          ))}
        </div>
      </section>
      <section className="desk-agenda">
        <h2><a href="#events">오늘과 다음 일정 <ArrowUpRight size={18} /></a></h2>
        {!data ? <Status error={error} retry={() => setRetry(n => n + 1)} /> : data.length ? (
          <>
          <ul className={expanded ? "expanded" : ""}>{data.map(item => (
            <li key={item.id}>
              <time dateTime={item.starts_at}>{dateLabel.format(new Date(item.starts_at!))} · {timeLabel.format(new Date(item.starts_at!))}</time>
              <a href={"#customer/" + item.customer_id}>{item.title}<small>{item.customer_name}</small></a>
            </li>
          ))}</ul>
          {data.length > 1 && (
            <button className="agenda-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? "접기" : `일정 ${data.length - 1}건 더 보기`}
            </button>
          )}
          </>
        ) : <p>오늘부터 등록된 일정이 없습니다.</p>}
      </section>
    </aside>
  );
}
