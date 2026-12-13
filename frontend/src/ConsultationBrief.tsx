import { useMemo, useState } from "react";
import { brief } from "./brief";
import { dateTime, useRead, type Customer, type RecordItem } from "./data";
import type { Edit } from "./Editor";
import { Status } from "./ui";

type Props = { customer: Customer; edit: (value: Edit) => void };
type Contracts = { contracts: { id: string; product: string; status: "active" | "cancelled" }[] };
type Note = { body: string; consulted_at: string };

export default function ConsultationBrief({ customer, edit }: Props) {
  const base = "/api/customers/" + customer.id;
  const [since, retry] = useState(() => new Date().toISOString());
  const notes = useRead<Note[]>(base + "/notes?limit=5", Date.parse(since));
  const info = useRead<Contracts>(base + "/messaging", Date.parse(since));
  const events = useRead<RecordItem[]>(base + "/events?limit=200&from=" + encodeURIComponent(since));
  const { summary, suggestions } = useMemo(() => brief(notes.data ?? [], new Date(since)), [notes.data, since]);
  if (!notes.data || !info.data || !events.data)
    return <Status error={notes.error || info.error || events.error} retry={() => retry(new Date().toISOString())} />;

  const upcoming = events.data;
  const contracts = info.data.contracts;
  return (
    <section className="consultation-brief" aria-label="상담 요약">
      <h3>계약과 다음 일정</h3>
      {contracts.length ? contracts.map(c => (
        <p key={c.id}>{c.product} · {c.status === "active" ? "유지" : "해지"}</p>
      )) : <p>등록된 계약이 없어요.</p>}
      {upcoming.length ? upcoming.slice(0, 3).map(e => (
        <p key={e.id}><strong>{dateTime(e.starts_at!)}</strong> · {e.title}</p>
      )) : <p>다가오는 일정이 없어요.</p>}

      <h3>최근 상담 핵심 문장</h3>
      <small>최근 메모 5건에서 이 기기가 고른 문장이에요. 외부 AI 서비스로 전송하지 않아요.</small>
      {summary.length ? summary.map(s => (
        <blockquote key={s.text}>
          <small>{dateTime(s.consulted)}</small>
          <p>{s.text}</p>
        </blockquote>
      )) : <p>상담 메모를 남기면 핵심 문장을 볼 수 있어요.</p>}

      <h3>후속 일정 제안</h3>
      {!suggestions.length && <p>예정된 약속을 찾지 못했어요. 메모에 ‘내일 오후 3시 갱신 상담’처럼 적어 보세요.</p>}
      {suggestions.map(s => {
        const start = Date.parse(s.start);
        const end = start + 30 * 60_000;
        const clash = upcoming.find(e => Date.parse(e.starts_at!) < end && Date.parse(e.ends_at!) > start);
        return (
          <article key={s.start}>
            <strong>{dateTime(s.start)} · 30분</strong>
            <p>{s.text}</p>
            {s.defaultTime && <small>시간 미지정 · 오전 10시(한국 시간)를 제안해요.</small>}
            {clash && <p>같은 시간에 등록된 일정이 있어요 · {clash.title}</p>}
            {!clash && <button onClick={() => edit({ kind: "events", customer, draft: {
              title: /전화|연락|통화/.test(s.text) ? "후속 연락" : /서류/.test(s.text) ? "서류 확인" : "후속 상담", starts_at: s.start, ends_at: new Date(end).toISOString()
            } })}>일정 초안 확인</button>}
          </article>
        );
      })}
      {!!suggestions.length && <small>메모의 날짜는 한국 시간 기준으로 해석했어요. 저장 전에 날짜와 시간을 확인하세요.</small>}
    </section>
  );
}
