import { useState } from "react";
import ConsultationBrief from "./ConsultationBrief";
import { Pencil } from "lucide-react";
import { dateTime, labels, LIMIT, paged, useRead, type Customer, type Kind, type RecordItem } from "./data";
import type { Edit } from "./Editor";
import { Empty, Pages, Status } from "./ui";

type Entry = RecordItem & { kind: Kind; moment: string };
type Props = { showBrief: boolean; toggle: (visible: boolean) => void; customer: Customer; version: number; refresh: () => void; edit: (value: Edit) => void };

export default function Timeline({ customer, version, refresh, edit, showBrief, toggle }: Props) {
  const [page, setPage] = useState(0);
  const { data, error, loading } = useRead<Entry[]>(paged(`/api/customers/${customer.id}/timeline`, page), version, true);
  return (
    <section className="timeline">
      <div className="section-head">
        <h2>고객 타임라인</h2>
        <button onClick={() => edit({ kind: "notes", customer })}>상담 기록하기</button>
      </div>
      <button className="brief-toggle" aria-expanded={showBrief} onClick={() => toggle(!showBrief)}>
        {showBrief ? "요약 접기" : "상담 요약·일정 추천"}
      </button>
      {showBrief && <ConsultationBrief key={version} customer={customer} edit={edit} />}
      {!data ? <Status error={error} retry={refresh} /> : !data.length ? (
        <Empty>{page ? "이 페이지에 기록이 없습니다." : "여기서 상담 메모와 할 일, 일정을 날짜순으로 볼 수 있어요."}</Empty>
      ) : (
        <ol>
          {data.slice(0, LIMIT).map(item => (
            <li key={item.kind + item.id}>
              <div>
                <strong>{labels[item.kind]}{item.kind === "tasks" && (item.completed ? " · 완료" : " · 미완료")}</strong>
                <small>{dateTime(item.moment)}{item.ends_at && " – " + dateTime(item.ends_at)}</small>
                <p>{item.body || item.title}</p>
              </div>
              <button className="icon" disabled={loading} aria-label={labels[item.kind] + " 수정"}
                onClick={() => edit({ kind: item.kind, customer, item })}><Pencil size={16} /></button>
            </li>
          ))}
        </ol>
      )}
      <Pages page={page} more={!!data && data.length > LIMIT} change={setPage} />
    </section>
  );
}
