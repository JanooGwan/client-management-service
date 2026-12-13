import { EmailDialog } from "./AccountEmail";
import { useState } from "react";
import {
  ArrowRight,
  AtSign,
  Eye,
  EyeOff,
  LockKeyhole,
  Check,
  Paperclip,
} from "lucide-react";
import { api, markLogin, session } from "./data";
import { useAction } from "./ui";

const minPasswordLength = 8;

function ArchiveArt() {
  return (
    <aside className="archive-art" aria-label="고객 수첩 소개">
      <div className="art-copy">
        <h2>고객 수첩</h2>
        <p>연락처와 상담 메모, 할 일과 일정을 고객별로 모아 보세요.</p>
      </div>
      <div className="still" aria-hidden="true">
        <div className="folder-back" />
        <div className="sheet back-sheet">
          <b>상담 메모</b>
          <i />
          <i />
          <i />
        </div>
        <div className="sheet front-sheet">
          <Paperclip className="clip" size={35} />
          <div className="illustrated-name">고객 카드</div>
          <i />
          <i />
          <div className="check-line">
            <Check size={13} /> 다음 상담 준비
          </div>
        </div>
        <div className="folder-front">
          <div className="folder-label">
            고객 기록
          </div>
          <div className="rivet" />
        </div>
      </div>
    </aside>
  );
}
export default function Auth() {
  const [register, setRegister] = useState(false),
    [show, setShow] = useState(false),
    [email, setEmail] = useState(""),
    [pass, setPass] = useState("");
  const [reset, setReset] = useState(false);
  const [remember, setRemember] = useState(false);
  const [notice, setNotice] = useState("");
  const { run, error, busy, clearError } = useAction();
  return (
    <div className="auth-layout">
      <section className="auth-panel">
        <div className="auth-inner">
          <h1>{register ? "회원가입" : "로그인"}</h1>
          <p className="muted">
            {register
              ? "로그인에 쓸 이메일과 비밀번호를 입력하세요."
              : "가입할 때 쓴 이메일로 로그인하세요."}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const data = { email: email.trim(), password: pass };
                if (register) {
                  await api("/auth/register", "POST", data);
                  setRegister(false);
                  setNotice("가입을 마쳤습니다. 이제 로그인하세요.");
                  return;
                }
                const result = await api<{ token: string; loginId: string | null }>(
                  "/auth/login",
                  "POST",
                  { ...data, remember },
                );
                markLogin(result.loginId);
                session({ email: data.email.toLowerCase(), token: result.token, loginId: result.loginId });
              });
            }}
          >
            <div className="auth-field">
              <label htmlFor="auth-email">이메일</label>
              <div className="input-icon">
                <AtSign />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="name@example.com"
                />
              </div>
            </div>
            <div className="auth-field">
              <label htmlFor="auth-password">비밀번호</label>
              <div className="input-icon">
                <LockKeyhole />
                <input
                  id="auth-password"
                  type={show ? "text" : "password"}
                  autoComplete={register ? "new-password" : "current-password"}
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                  minLength={minPasswordLength}
                  maxLength={128}
                  required
                  placeholder={register ? `${minPasswordLength}자 이상 입력` : "비밀번호 입력"}
                />
                <button
                  type="button"
                  aria-label={show ? "비밀번호 숨기기" : "비밀번호 보기"}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff /> : <Eye />}
                </button>
              </div>
            </div>
            {!register && <label className="remember-login">
              <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
              이 기기에서 30일간 로그인 유지
            </label>}
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            <button className="primary submit" disabled={busy}>
              {busy ? "처리 중…" : register ? "계정 만들기" : "로그인"}
              <ArrowRight size={18} />
            </button>
          </form>
          {!register && <button className="forgot" disabled={busy} onClick={() => setReset(true)}>
            비밀번호를 잊으셨나요?
          </button>}
          {reset && <EmailDialog address={email} reset close={() => setReset(false)} done={address => {
            setReset(false);
            setEmail(address);
            setPass("");
            setShow(false);
            clearError();
            setNotice("비밀번호를 변경했어요. 새 비밀번호로 로그인하세요.");
          }} />}
          <div className="auth-switch">
            {register ? "이미 계정이 있으신가요?" : "처음 사용하시나요?"}{" "}
            <button
              disabled={busy}
              onClick={() => {
                setRegister(!register);
                setNotice("");
                clearError();
              }}
            >
              {register ? "로그인" : "회원가입"}
            </button>
          </div>
        </div>
      </section>
      <ArchiveArt />
    </div>
  );
}
