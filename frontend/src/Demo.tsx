import { api, current, session, type Session } from "./data";
import { useAction } from "./ui";

export function Demo({ user }: { user: Session }) {
  const action = useAction();
  const [token, demoId] = user.token.split(".");
  function change(next: string) {
    if (current()?.token !== user.token) return;
    location.hash = "home";
    session({ ...user, token: next });
    window.scrollTo(0, 0);
  }
  return (
    <aside className="demo-strip" aria-label="체험 수첩">
      {demoId ? <>
        <div><strong>체험 중 · 실제 발송 안 됨</strong><small>가상 정보만 입력하세요.</small></div>
        <button disabled={action.busy} onClick={() => {
          if (window.confirm("체험 중에 바꾼 내용까지 모두 지우고 내 수첩으로 돌아갈까요? 다시 열면 가상 고객 30명으로 시작해요.")) {
            void action.run(async () => {
              await api("/api/demo", "DELETE");
              change(token);
            });
          }
        }}>체험 초기화</button>
        <button disabled={action.busy} onClick={() => change(token)}>내 수첩으로</button>
      </> : <>
        <span>가상 고객 30명으로 상담 기록과 문자 발송을 연습해 보세요.</span>
        <button disabled={action.busy} onClick={() => void action.run(async () => {
          const { id } = await api<{ id: string }>("/api/demo", "POST");
          change(token + "." + id);
        })}>체험 수첩 열기</button>
      </>}
      {action.error && <p role="alert">{action.error}</p>}
    </aside>
  );
}
