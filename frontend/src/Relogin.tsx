import { api, markLogin, session, type Session } from "./data";
import { Modal, useAction } from "./ui";

// Covers the workspace without unmounting it, so unsaved input survives an expired session.
export default function Relogin({ user, leave }: { user: Session; leave: () => void }) {
  const { run, busy, error, clearError } = useAction();
  const demoId = user.token.split(".")[1];
  return (
    <Modal title="다시 로그인" className="relogin">
      <form className="email-form" onChange={clearError} onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void run(async () => {
          const { token, loginId } = await api<Session>("/auth/login", "POST", {
            email: user.email, password: form.get("password"), remember: form.has("remember"),
          });
          markLogin(loginId);
          session({ email: user.email, token: demoId ? token + "." + demoId : token, loginId });
        });
      }}>
        <p>로그인 시간이 지나 화면을 잠갔어요. 다시 로그인하면 하던 작업을 이어서 할 수 있어요.</p>
        <strong>{user.email}</strong>
        <label>비밀번호
          <input type="password" name="password" required autoFocus maxLength={128} autoComplete="current-password" />
        </label>
        <label className="remember-login">
          <input type="checkbox" name="remember" /> 이 기기에서 30일간 로그인 유지
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="row-actions">
          <button className="primary" disabled={busy}>{busy ? "처리 중…" : "로그인"}</button>
          <button type="button" disabled={busy} onClick={leave}>로그인 화면으로</button>
        </div>
        <small>로그인 화면으로 나가면 저장하지 않은 내용은 사라져요.</small>
      </form>
    </Modal>
  );
}
