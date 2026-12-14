import { useEffect, useState } from "react";
import { api, useRead } from "./data";
import { Modal, useAction } from "./ui";

export function useResendDelay() {
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (!wait) return;
    const id = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  return { wait, restart: () => setWait(60) };
}

export function EmailDialog({ address, reset = false, close, done }: {
  address: string; reset?: boolean; close: () => void; done: (email: string) => void;
}) {
  const [email, setEmail] = useState(address);
  const [sent, setSent] = useState(false);
  const { wait, restart } = useResendDelay();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const { error, busy, run, clearError } = useAction();
  const path = reset ? "/auth/reset" : "/api/email";
  async function send() {
    await api(path + "/request", "POST", reset ? { email: email.trim() } : {});
    setCode("");
    restart();
    setSent(true);
  }
  async function confirm() {
    if (reset && password !== repeat) throw new Error("새 비밀번호가 서로 달라요.");
    await api(path + "/confirm", "POST", reset ? { email: email.trim(), password, code } : { code });
    done(email.trim());
  }
  return <Modal title={reset ? "비밀번호 재설정" : "이메일 인증"} close={() => { if (!busy) close(); }}>
    <form className="email-form" onSubmit={event => {
      event.preventDefault();
      void run(sent ? confirm : send);
    }}>
      {reset && !sent ? <label>가입한 이메일
        <input type="email" required autoComplete="username" maxLength={254}
          value={email} onChange={e => setEmail(e.target.value)} disabled={busy} />
      </label> : <strong>{email}</strong>}
      <p role="status">{sent
        ? (reset ? "인증된 계정이면 이메일로 번호를 보냈어요. " : "이메일로 번호를 보냈어요. ") +
          "10분 안에 입력하세요. 메일이 없으면 스팸함도 확인해 주세요."
        : reset ? "미리 인증한 이메일로만 비밀번호를 재설정할 수 있어요."
          : "이메일을 인증해 두면 비밀번호를 잊어도 새로 설정할 수 있어요."}</p>
      {sent && <>
        <label>인증번호 8자리
          <input autoFocus required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{8}"
            maxLength={8} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} />
        </label>
        {reset && <>
          <label>새 비밀번호
            <input required type="password" autoComplete="new-password" placeholder="8자 이상 입력"
              minLength={8} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} />
          </label>
          <label>새 비밀번호 확인
            <input required type="password" autoComplete="new-password" minLength={8} maxLength={128}
              value={repeat} onChange={e => setRepeat(e.target.value)} />
          </label>
          <small>변경하면 모든 기기에서 로그아웃돼요.</small>
        </>}
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="row-actions">
        <button className="primary" disabled={busy}>
          {busy ? "처리 중…" : !sent ? "인증번호 받기" : reset ? "비밀번호 변경" : "인증 완료"}
        </button>
        {sent && <button type="button" disabled={busy || !!wait} onClick={() => void run(send)}>
          {wait ? wait + "초 후 재전송" : "다시 받기"}
        </button>}
        {sent && reset && <button type="button" disabled={busy}
          onClick={() => { setSent(false); clearError(); }}>이메일 수정</button>}
      </div>
    </form>
  </Modal>;
}

export function AccountEmail({ email, showStatus = false }: { email: string; showStatus?: boolean }) {
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const { data, error } = useRead<{ verified: boolean; enabled: boolean }>("/api/email", version);
  if (error) return <button onClick={() => setVersion(v => v + 1)}>이메일 상태 다시 확인</button>;
  if (!data) return null;
  if (!data.enabled && !data.verified) {
    return showStatus ? <div className="email-status" role="status">이메일 미인증 · 현재 인증 메일을 보낼 수 없어요.</div> : null;
  }
  return <div className="email-status">
    <span role="status">{data.verified ? "이메일 인증 완료" : "비밀번호를 잊었을 때 사용할 이메일을 인증해 주세요."}</span>
    {!data.verified && <button onClick={() => setOpen(true)}>이메일 인증</button>}
    {open && <EmailDialog address={email} close={() => setOpen(false)}
      done={() => { setOpen(false); setVersion(v => v + 1); }} />}
  </div>;
}
