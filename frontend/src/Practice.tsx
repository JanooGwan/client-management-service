import { GroupSelect, type Label } from "./Labels";
import { Info } from "lucide-react";
import MessageField, { MessageExample } from "./MessageField";
import { useState } from "react";
import { api, inDemo } from "./data";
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
  const book = inDemo() ? "체험 수첩" : "내 고객 수첩";
  const [source, setSource] = useState(inDemo() ? "book" : "sample");
  const [group, setGroup] = useState<Label>();
  const [purpose, setPurpose] = useState<"promotion" | "notice">(schedule?.purpose ?? "promotion");
  const [drafts, setDrafts] = useState({ ...templates, [purpose]: schedule?.body ?? templates[purpose] });
  const body = drafts[purpose];
  const setBody = (value: string) => setDrafts(old => ({ ...old, [purpose]: value }));
  const [preview, setPreview] = useState<Preview>();
  const [done, setDone] = useState(false);
  const action = useAction();

  // Only the audience is read. The draft and the simulated receipt stay on this screen.
  const check = () => action.run(async () => {
    const next = await api<Preview>("/api/messaging/practice", "POST", {
      ...(source === "book" && group ? { groupId: group.id } : {}),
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
      <p className="message-feedback"><Info size={18} aria-hidden="true" />연습할 때는 실제 문자를 보내지 않아요. 직접 저장한 템플릿만 남아요.</p>
      {schedule && <p><strong>{schedule.name}</strong> · 연습용으로 복사했어요. 원래 일정의 승인 상태와 예약은 그대로예요.</p>}
      {action.error && <p role="alert">{action.error}</p>}
      {!preview ? (
        <form onSubmit={e => { e.preventDefault(); void check(); }}>
          <div className="message-options">
            <label>연습 명단
              <select className="native-picker" value={source} disabled={action.busy} onChange={e => setSource(e.target.value)}>
                <option value="sample">가상 고객 3명</option>
                <option value="book">{book} · {schedule?.product ?? "전체 상품"}</option>
              </select>
            </label>
            {source === "book" && !schedule && <GroupSelect value={group} change={setGroup} disabled={action.busy} />}
            <label>문자 목적
              <select value={purpose} disabled={action.busy || !!schedule} onChange={e => {
                const promotion = e.target.value === "promotion";
                const next = promotion ? "promotion" : "notice";
                setPurpose(next);
              }}>
                <option value="promotion">광고·사은품 안내</option>
                <option value="notice">계약 안내</option>
              </select>
            </label>
          </div>
          <MessageField purpose={purpose} label="연습 문구" value={body} onChange={setBody} disabled={action.busy} />
          <button disabled={!body.trim() || action.busy} className="primary">대상 확인</button>
        </form>
      ) : (
        <div className="message-confirm">
          <h3 role="status">{done ? `가상 발송 ${preview.count}건 완료 · 실제 발송 0건` : `예상 수신 번호 ${preview.count}개`}</h3>
          <p>{source === "sample" ? "가상 고객" : group?.name || book} · {purpose === "promotion" ? "광고·사은품 안내" : "계약 안내"}</p>
          <blockquote><MessageExample text={body} /></blockquote>
          <CurrentAudience customers={preview.customers} purpose={purpose} numberCount={preview.count} />
          {!preview.count && <p>이번 발송 조건에 맞는 고객이 없어요.</p>}
          <div className="row-actions">
            <button disabled={action.busy} onClick={() => { setDone(false); setPreview(undefined); action.clearError(); }}>
              {done ? "다시 연습하기" : "명단·문구 수정"}
            </button>
            {!done && preview.count > 0 && (
              <button className="primary" disabled={action.busy} onClick={check}>가상 발송하기</button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
