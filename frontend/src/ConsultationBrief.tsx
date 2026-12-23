import { useMemo, useState } from "react";
import { prepareBrief, summarize } from "./brief";
import { dateTime, useRead, type Customer, type RecordItem } from "./data";
import type { Edit } from "./Editor";
import { Status } from "./ui";

type Props = { customer: Customer; edit: (value: Edit) => void };
type Contracts = { contracts: { id: string; product: string; status: "active" | "cancelled" }[] };
type Note = { body: string; consulted_at: string };
type Suggested = ReturnType<typeof prepareBrief>["suggestions"][number];
const length = 30 * 60_000;

/** Looks at every customer's events during the suggested half hour, not only this one's. */
function Suggestion({ suggestion: s, customer, edit }: Props & { suggestion: Suggested }) {
  const [attempt, retry] = useState(0);
  const start = Date.parse(s.start);
  const end = new Date(start + length).toISOString();
  // The list includes events that end exactly at "from". One millisecond later leaves only real overlaps.
  const { data, error } = useRead<RecordItem[]>("/api/events?" + new URLSearchParams({ limit: "1", from: new Date(start + 1).toISOString(), to: end }), attempt);
  const clash = data?.[0];
  return (
    <article>
      <strong>{dateTime(s.start)} · 30분</strong>
      <p>{s.text}</p>
      {s.defaultTime && <small>메모에서 시간을 찾지 못해 오전 10시(한국 시간)를 추천해요.</small>}
      {!data && <Status error={error} retry={() => retry(n => n + 1)} />}
      {clash && <p>같은 시간에 등록된 일정이 있어요 · {clash.customer_name} · {clash.title}</p>}
      {data && !clash && <button onClick={() => edit({ kind: "events", customer, draft: {
        title: /전화|연락|통화/.test(s.text) ? "후속 연락" : /서류/.test(s.text) ? "서류 확인" : "후속 상담", starts_at: s.start, ends_at: end
      } })}>일정 초안 확인</button>}
    </article>
  );
}

export default function ConsultationBrief({ customer, edit }: Props) {
  const base = "/api/customers/" + customer.id;
  const [since, retry] = useState(() => new Date().toISOString());
  const notes = useRead<Note[]>(base + "/notes?limit=5", Date.parse(since));
  const info = useRead<Contracts>(base + "/messaging", Date.parse(since));
  const events = useRead<RecordItem[]>(base + "/events?limit=3&from=" + encodeURIComponent(since));
  const { summary, suggestions } = useMemo(() => {
    const { sentences, suggestions } = prepareBrief(notes.data ?? [], new Date(since));
    return { summary: summarize(sentences), suggestions };
  }, [notes.data, since]);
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
      {upcoming.length ? upcoming.map(e => (
        <p key={e.id}><strong>{dateTime(e.starts_at!)}</strong> · {e.title}</p>
      )) : <p>다가오는 일정이 없어요.</p>}

      <h3>상담 메모 요약</h3>
      <small>이 기기에서 최근 메모 5건을 읽고 핵심 문장을 골라요. 메모를 외부 AI 서비스로 보내지 않아요.</small>
      {summary.length ? summary.map(s => (
        <blockquote key={s.text}>
          <small>{dateTime(s.consulted)}</small>
          <p>{s.text}</p>
        </blockquote>
      )) : <p>상담 메모를 남기면 핵심 문장을 볼 수 있어요.</p>}

      <h3>다음 일정 추천</h3>
      {!suggestions.length && <p>메모에서 다음 일정을 찾지 못했어요. 메모에 ‘내일 오후 3시 갱신 상담’처럼 적어 보세요.</p>}
      {suggestions.map(s => <Suggestion key={s.start} suggestion={s} customer={customer} edit={edit} />)}
      {!!suggestions.length && <small>메모에 적힌 날짜는 한국 시간을 기준으로 계산했어요. 저장 전에 날짜와 시간을 확인하세요.</small>}
    </section>
  );
}
