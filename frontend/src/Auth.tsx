import { EmailDialog, useResendDelay } from "./AccountEmail";
import { useState } from "react";
import {
  ArrowRight,
  AtSign,
  Eye,
  EyeOff,
  LockKeyhole,
  MailCheck,
  Check,
  Paperclip,
} from "lucide-react";
import { api, ApiError, dateTime, markLogin, session } from "./data";
import { Modal, useAction } from "./ui";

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
function PasswordField({ value, onChange, register, confirm = false, disabled }: {
  value: string;
  onChange: (value: string) => void;
  register: boolean;
  confirm?: boolean;
  disabled: boolean;
}) {
  const [show, setShow] = useState(false);
  const label = confirm ? "비밀번호 확인" : "비밀번호";
  const id = confirm ? "auth-confirm" : "auth-password";
  return <div className="auth-field">
    <label htmlFor={id}>{label}</label>
    <div className="input-icon">
      <LockKeyhole />
      <input id={id} type={show ? "text" : "password"} required disabled={disabled}
        autoComplete={register ? "new-password" : "current-password"}
        minLength={minPasswordLength} maxLength={128} value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={confirm ? "비밀번호를 한 번 더 입력하세요" : register ? `${minPasswordLength}자 이상 입력` : "비밀번호 입력"} />
      <button type="button" aria-label={label + (show ? " 숨기기" : " 보기")}
        onClick={() => setShow(!show)}>
        {show ? <EyeOff /> : <Eye />}
      </button>
    </div>
  </div>;
}

export default function Auth({ initialNotice }: { initialNotice: string }) {
  const [step, setStep] = useState<"login" | "signup" | "verify">("login");
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [repeat, setRepeat] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [reset, setReset] = useState(false);
  const [remember, setRemember] = useState(false);
  const [notice, setNotice] = useState(initialNotice);
  const [deadline, setDeadline] = useState("");
  const { wait, restart } = useResendDelay();
  const { run, error, busy, clearError } = useAction();
  const register = step !== "login";
  const verify = step === "verify";
  const address = email.trim().toLowerCase();
  const waiting = sentTo === address && wait > 0;

  function switchForm(signup: boolean) {
    setStep(signup ? "signup" : "login");
    setPass("");
    setRepeat("");
    setCode("");
    setRemember(false);
    setNotice("");
    clearError();
  }

  async function requestCode() {
    if (!waiting) {
      await api("/auth/register/request", "POST", { email: address });
      setSentTo(address);
      restart();
    }
    setCode("");
    setStep("verify");
  }

  async function submit(cancelWithdrawal?: string) {
    const data = { email: address, password: pass };
    if (step === "signup") {
      if (pass !== repeat) throw new Error("비밀번호가 서로 달라요. 다시 확인해 주세요.");
      return requestCode();
    }
    if (verify) {
      await api("/auth/register", "POST", { ...data, passwordConfirm: repeat, code });
      switchForm(false);
      setSentTo("");
      setNotice("가입을 마쳤어요. 새 계정으로 로그인하세요.");
      return;
    }
    try {
      const result = await api<{ token: string; loginId: string | null }>(
        "/auth/login", "POST", { ...data, remember, cancelWithdrawal },
      );
      markLogin(result.loginId);
      session({ email: address, token: result.token, loginId: result.loginId });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.withdrawalUntil) {
        setDeadline(error.withdrawalUntil);
        return;
      }
      setDeadline("");
      throw error;
    }
  }

  return (
    <div className="auth-layout">
      <section className="auth-panel">
        <div className="auth-inner">
          <h1>{verify ? "이메일 인증" : register ? "회원가입" : "로그인"}</h1>
          <p className="muted">
            {verify ? "메일에 적힌 인증번호를 10분 안에 입력하세요."
              : register ? "이메일 인증을 마치면 계정이 만들어져요."
              : "가입할 때 쓴 이메일로 로그인하세요."}
          </p>
          <form key={step} onSubmit={event => {
            event.preventDefault();
            void run(submit);
          }}>
            {verify ? <>
              <div className="signup-address">
                <strong>{address}</strong>
                <button type="button" disabled={busy}
                  onClick={() => { setStep("signup"); setCode(""); clearError(); }}>입력 정보 수정</button>
              </div>
              <div className="auth-field">
                <label htmlFor="auth-code">인증번호 8자리</label>
                <div className="input-icon">
                  <MailCheck />
                  <input id="auth-code" autoFocus required autoComplete="one-time-code"
                    inputMode="numeric" pattern="[0-9]{8}" maxLength={8} placeholder="숫자 8자리"
                    disabled={busy} value={code}
                    onChange={e => { setCode(e.target.value.replace(/\D/g, "")); clearError(); }} />
                </div>
              </div>
              <div className="signup-resend">
                <p className="muted">메일이 없으면 스팸함을 확인해 주세요. 이미 가입한 주소에는 인증번호를 보내지 않아요.</p>
                <button type="button" disabled={busy || waiting} onClick={() => void run(requestCode)}>
                  {waiting ? wait + "초 후 재전송" : "인증번호 다시 받기"}
                </button>
              </div>
            </> : <>
              <div className="auth-field">
                <label htmlFor="auth-email">이메일</label>
                <div className="input-icon">
                  <AtSign />
                  <input id="auth-email" type="email" autoComplete="username" maxLength={254}
                    value={email} onChange={e => { setEmail(e.target.value); clearError(); }}
                    required disabled={busy} placeholder="name@example.com" />
                </div>
              </div>
              <PasswordField register={register} disabled={busy} value={pass}
                onChange={value => { setPass(value); clearError(); }} />
              {register ? <PasswordField register confirm disabled={busy} value={repeat}
                onChange={value => { setRepeat(value); clearError(); }} />
                : <label className="remember-login">
                  <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
                  이 기기에서 30일간 로그인 유지
                </label>}
            </>}
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            <button className="primary submit" disabled={busy}>
              {busy ? "처리 중…" : verify ? "인증하고 가입하기" : register
                ? (waiting ? "인증번호 입력하기" : "인증번호 받기") : "로그인"}
              <ArrowRight size={18} />
            </button>
          </form>
          {!register && <button className="forgot" disabled={busy} onClick={() => setReset(true)}>
            비밀번호를 잊으셨나요?
          </button>}
          {deadline && <Modal title="탈퇴 취소" close={() => { if (!busy) { setDeadline(""); setPass(""); } }}>
            <div className="email-form restore-account">
              <p>탈퇴를 신청한 계정이에요. {dateTime(deadline)}에 계정과 고객 기록이 삭제될 예정이에요.</p>
              <p>계속 사용하려면 탈퇴를 취소하세요. 중지된 월간 문자 예약은 다시 시작되지 않아요.</p>
              <div className="row-actions">
                <button className="primary" disabled={busy} onClick={() => void run(() => submit(deadline))}>탈퇴 취소하고 로그인</button>
                <button disabled={busy} onClick={() => { setDeadline(""); setPass(""); }}>돌아가기</button>
              </div>
            </div>
          </Modal>}
          {reset && <EmailDialog address={email} reset close={() => setReset(false)} done={address => {
            setReset(false);
            setEmail(address);
            switchForm(false);
            setNotice("비밀번호를 변경했어요. 새 비밀번호로 로그인하세요.");
          }} />}
          <div className="auth-switch">
            {register ? "이미 계정이 있으신가요?" : "처음 사용하시나요?"}{" "}
            <button disabled={busy} onClick={() => switchForm(!register)}>
              {register ? "로그인" : "회원가입"}
            </button>
          </div>
        </div>
      </section>
      <ArchiveArt />
    </div>
  );
}
