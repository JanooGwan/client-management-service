import { useState } from "react";
import { api } from "./data";
import { CurrentAudience } from "./MonthlyMessages";
import { useAction } from "./ui";

type Preview = {
  count: number;
  customers: { id: string; name: string; reason: string | null }[];
};

export type PracticeSchedule = {
  id: string; name: string; body: string | null; product: string | null; purpose: "promotion" | "notice";
};
const templates = {
  promotion: "이번 달 사은품 신청 안내입니다. 원하시는 품목을 알려 주세요.",
  notice: "다음 달 계약 변경 사항을 안내드립니다.",
};

export default function Practice({ schedule }: { schedule?: PracticeSchedule }) {
  const [source, setSource] = useState("sample");
  const [purpose, setPurpose] = useState<"promotion" | "notice">(schedule?.purpose ?? "promotion");
  const [body, setBody] = useState(schedule?.body ?? templates[purpose]);
  const [preview, setPreview] = useState<Preview>();
  const [done, setDone] = useState(false);
  const action = useAction();

  // Only the audience is read. The draft and the simulated receipt stay on this screen.
  const check = () => action.run(async () => {
    const next = await api<Preview>("/api/messaging/practice", "POST", {
      source, purpose, product: source === "book" ? schedule?.product ?? undefined : undefined,
    });
    if (preview && JSON.stringify(next) !== JSON.stringify(preview)) {
      setPreview(next);
      throw new Error("고객 명단이 바뀌었어요. 대상을 다시 확인해 주세요.");
    }
    setPreview(next);
    if (preview && next.count) setDone(true);
  });

  return (
    <section className="message-panel">
      <h2>발송 연습 · 0원</h2>
      <p className="message-feedback">실제 문자는 전송되지 않아요. 연습 내용은 이 화면을 나가면 사라집니다.</p>
      {schedule && <p><strong>{schedule.name}</strong> · 연습용 사본입니다. 원래 일정의 승인과 예약은 변경되지 않아요.</p>}
      {action.error && <p role="alert">{action.error}</p>}
      {!preview ? (
        <form onSubmit={e => { e.preventDefault(); void check(); }}>
          <label>연습 명단
            <select value={source} disabled={action.busy} onChange={e => setSource(e.target.value)}>
              <option value="sample">가상 고객 3명</option>
              <option value="book">내 고객 수첩 · {schedule?.product ?? "전체 상품"}</option>
            </select>
          </label>
          <label>문자 목적
            <select value={purpose} disabled={action.busy || !!schedule} onChange={e => {
              const promotion = e.target.value === "promotion";
              const next = promotion ? "promotion" : "notice";
              if (body === templates[purpose]) setBody(templates[next]);
              setPurpose(next);
            }}>
              <option value="promotion">광고·사은품 안내</option>
              <option value="notice">계약 안내</option>
            </select>
          </label>
          <label>연습 문구
            <textarea required rows={4} maxLength={1000} disabled={action.busy} value={body} onChange={e => setBody(e.target.value)} />
          </label>
          <button disabled={!body.trim() || action.busy} className="primary">대상 확인</button>
        </form>
      ) : (
        <div className="message-confirm">
          <h3 role="status">{done ? `가상 발송 ${preview.count}건 완료 · 실제 발송 0건` : `예상 수신 번호 ${preview.count}개`}</h3>
          <p>{source === "sample" ? "가상 고객" : "내 고객 수첩"} · {purpose === "promotion" ? "광고·사은품 안내" : "계약 안내"}</p>
          <blockquote>{body}</blockquote>
          <CurrentAudience customers={preview.customers} purpose={purpose} numberCount={preview.count} />
          {!done && (preview.count ? (
            <button className="primary" disabled={action.busy} onClick={check}>가상 발송하기</button>
          ) : <p>조건을 충족하는 고객이 없습니다.</p>)}
          <button disabled={action.busy} onClick={() => { setDone(false); setPreview(undefined); action.clearError(); }}>
            {done ? "다시 연습하기" : "명단·문구 수정"}
          </button>
        </div>
      )}
    </section>
  );
}
