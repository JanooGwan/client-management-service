import { useState } from "react";
import { api, current, session, type Session } from "./data";
import { demoSession } from "./demo-session";
import { Modal, useAction } from "./ui";

export function Demo({ user }: { user: Session }) {
  const action = useAction();
  const [confirming, setConfirming] = useState(false);
  const demoId = user.token.split(".")[1];
  function change(nextDemoId: string | null) {
    const next = demoSession(user, current(), nextDemoId);
    if (!next) return;
    location.hash = "home";
    session(next);
    window.scrollTo(0, 0);
  }
  return (
    <aside className="demo-strip" aria-label="체험 수첩">
      {demoId ? <>
        <div><strong>체험 중 · 실제 발송 안 됨</strong><small>가상 정보만 입력하세요.</small></div>
        <button onClick={() => setConfirming(true)}>체험 초기화</button>
        {confirming && <Modal title="체험 수첩을 초기화할까요?" close={() => {
          if (!action.busy) setConfirming(false);
        }}>
          <p>체험 중에 바꾼 내용을 모두 지우고 내 수첩으로 돌아가요. 다시 열면 가상 고객 30명으로 시작해요.</p>
          {action.error && <p role="alert">{action.error}</p>}
          <div className="actions">
            <button disabled={action.busy} onClick={() => setConfirming(false)}>취소</button>
            <button className="primary danger" disabled={action.busy} onClick={() => void action.run(async () => {
              await api("/api/demo", "DELETE");
              change(null);
            })}>초기화하고 나가기</button>
          </div>
        </Modal>}
        <button disabled={action.busy} onClick={() => change(null)}>내 수첩으로</button>
      </> : <>
        <span>가상 고객 30명으로 상담 기록과 문자 발송을 연습해 보세요.</span>
        <button disabled={action.busy} onClick={() => void action.run(async () => {
          const { id } = await api<{ id: string }>("/api/demo", "POST");
          change(id);
        })}>체험 수첩 열기</button>
      </>}
      {!demoId && action.error && <p role="alert">{action.error}</p>}
    </aside>
  );
}
