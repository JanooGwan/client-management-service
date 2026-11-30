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
import { api, session } from "./data";
import { useAction } from "./ui";

function ArchiveArt() {
  return (
    <aside className="archive-art" aria-label="고객 워크스페이스 소개">
      <div className="art-copy">
        <p className="eyebrow">
          <span className="dot" /> CLIENT WORKSPACE
        </p>
        <h2>
          고객의 기록을
          <br />한 곳에<span>.</span>
        </h2>
        <p>연락처부터 상담 메모, 할 일과 일정까지.</p>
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
          <small>CLIENT FILE</small>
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
            고객 기록 <span> / </span> CLIENT FILES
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
  const [notice, setNotice] = useState("");
  const { run, error, busy, clearError } = useAction();
  return (
    <div className="auth-layout">
      <ArchiveArt />
      <section className="auth-panel">
        <div className="auth-inner">
          <p className="eyebrow">
            <span className="dot" />{" "}
            {register ? "NEW ACCOUNT" : "ACCOUNT ACCESS"}
          </p>
          <h1>{register ? "회원가입" : "로그인"}</h1>
          <p className="muted">
            {register
              ? "이메일로 나만의 워크스페이스를 만드세요."
              : "계정에 로그인해 고객 기록을 확인하세요."}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const data = { email: email.trim(), password: pass };
                if (register) {
                  await api("/auth/register", "POST", data);
                  setRegister(false);
                  setNotice("계정을 만들었습니다. 로그인해 주세요.");
                  return;
                }
                const result = await api<{ token: string }>(
                  "/auth/login",
                  "POST",
                  data,
                );
                session({ email: data.email, token: result.token });
              });
            }}
          >
            <label>
              이메일
              <div className="input-icon">
                <AtSign />
                <input
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="name@example.com"
                />
              </div>
            </label>
            <label>
              비밀번호
              <div className="input-icon">
                <LockKeyhole />
                <input
                  aria-label="비밀번호"
                  type={show ? "text" : "password"}
                  autoComplete={register ? "new-password" : "current-password"}
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                  minLength={register ? 12 : 1}
                  maxLength={128}
                  required
                  placeholder={register ? "12자 이상 입력" : "비밀번호 입력"}
                />
                <button
                  type="button"
                  aria-label={show ? "비밀번호 숨기기" : "비밀번호 보기"}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff /> : <Eye />}
                </button>
              </div>
            </label>
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            <button className="primary submit" disabled={busy}>
              {busy ? "처리 중…" : register ? "계정 만들기" : "로그인"}
              <ArrowRight size={18} />
            </button>
          </form>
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
    </div>
  );
}
