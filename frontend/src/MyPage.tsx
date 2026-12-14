import { useState } from "react";
import { Monitor, Smartphone, Tablet, UserRound } from "lucide-react";
import { AccountEmail } from "./AccountEmail";
import { api, dateTime, useRead } from "./data";
import { Modal, Status, useAction } from "./ui";
import "./mypage.css";

interface Login {
  id: string;
  device: string;
  started: string;
  current: boolean;
  remembered: boolean;
}
type Task = "password" | "withdraw" | "all" | Login;
type SignOut = (notice: string) => void;

function Confirm({ task, close, signOut, refreshed }: {
  task: Task; close: () => void; signOut: SignOut; refreshed: () => void;
}) {
  const { run, busy, error, clearError } = useAction();
  const password = task === "password";
  const withdraw = task === "withdraw";
  const title = password ? "비밀번호 변경" : withdraw ? "회원 탈퇴" :
    task === "all" ? "모든 기기에서 로그아웃" : "로그인 종료";

  async function submit(form: FormData) {
    const currentPassword = form.get("currentPassword");
    if (password) {
      const password = form.get("password");
      const passwordConfirm = form.get("passwordConfirm");
      if (password !== passwordConfirm) throw new Error("새 비밀번호가 서로 달라요.");
      await api("/api/profile/password", "POST", { currentPassword, password, passwordConfirm });
      signOut("비밀번호를 변경했어요. 새 비밀번호로 로그인하세요.");
    } else if (withdraw) {
      const result = await api<{ withdrawalUntil: string }>("/api/profile/withdraw", "POST", { currentPassword });
      signOut("탈퇴를 신청했어요. " + dateTime(result.withdrawalUntil) + " 전까지 로그인해 취소할 수 있어요.");
    } else {
      await api("/api/profile/logout", "POST", { id: task === "all" ? "all" : task.id });
      if (task === "all") signOut("모든 기기에서 로그아웃했어요.");
      else refreshed();
    }
  }
  return <Modal title={title} close={() => { if (!busy) close(); }}>
    <form className="email-form profile-form" onChange={clearError} onSubmit={e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      void run(() => submit(form));
    }}>
      {withdraw ? <>
        <p>신청 즉시 모든 기기에서 로그아웃되고 월간 문자 예약이 중지돼요.</p>
        <p>7일 안에 로그인해 탈퇴를 취소할 수 있어요. 취소해도 예약은 다시 시작되지 않아요.</p>
        <p>7일이 지나면 계정과 고객 정보, 상담 기록, 발송 내역이 삭제돼 복구할 수 없어요.</p>
      </> : password ? <p>변경하면 모든 기기에서 다시 로그인해야 해요.</p>
        : typeof task === "object" ?
          <p>{task.device}에서 {dateTime(task.started)}에 시작한 로그인을 종료할까요? 이 로그인의 푸시 알림도 중단돼요.</p>
          : <p>지금 사용하는 기기를 포함해 모든 로그인을 종료할까요?</p>}
      {(password || withdraw) && <label>현재 비밀번호
        <input type="password" autoComplete="current-password" name="currentPassword" required maxLength={128} />
      </label>}
      {password && <>
        <label>새 비밀번호
          <input type="password" name="password" required autoComplete="new-password" minLength={8} maxLength={128} placeholder="8자 이상 입력" />
        </label>
        <label>새 비밀번호 확인
          <input type="password" name="passwordConfirm" required autoComplete="new-password" minLength={8} maxLength={128} />
        </label>
      </>}
      {withdraw && <label className="withdraw-check"><input type="checkbox" required />7일 후 삭제에 동의합니다.</label>}
      {error && <p role="alert">{error}</p>}
      <div className="row-actions">
        <button className={withdraw ? "primary danger" : "primary"} disabled={busy}>
          {busy ? "처리 중…" : withdraw ? "탈퇴 신청" : password ? "변경하기" : "로그아웃"}
        </button>
        <button type="button" disabled={busy} onClick={close}>취소</button>
      </div>
    </form>
  </Modal>;
}

export function MyPage({ signOut }: { signOut: SignOut }) {
  const [task, setTask] = useState<Task>();
  const [version, refresh] = useState(0);
  const { data, error } = useRead<{email: string; sessions: Login[]}>("/api/profile", version);
  const [notice, setNotice] = useState("");
  const retry = () => refresh(v => v + 1);
  function open(next: Task) {
    setNotice("");
    setTask(next);
  }
  return <main className="workspace my-page">
    <div className="book-heading"><h1>마이페이지</h1></div>
    {!data ? <Status error={error} retry={retry} /> : <>
      <section className="profile-summary" aria-label="내 계정">
        <UserRound aria-hidden="true" size={26} />
        <div><strong>{data.email}</strong><AccountEmail email={data.email} showStatus /></div>
        <button onClick={() => open("password")}>비밀번호 변경</button>
      </section>
      <section className="profile-devices">
        <h2>로그인한 기기</h2>
        <p>같은 기기에서도 따로 로그인하면 여러 줄로 표시돼요.</p>
        {notice && <p role="status">{notice}</p>}
        <ul>
          {data.sessions.map(item => {
            const Icon = /iPad|태블릿/.test(item.device) ? Tablet : /iPhone|휴대폰/.test(item.device) ? Smartphone : Monitor;
            return <li key={item.id}>
              <Icon aria-hidden="true" size={22} />
              <div><strong>{item.device}</strong>{item.current && <span>현재 로그인</span>}
                <small>{dateTime(item.started)}{item.remembered && " · 로그인 유지"}</small>
              </div>
              {!item.current && <button onClick={() => open(item)}>로그인 종료</button>}
            </li>;
          })}
        </ul>
        <button onClick={() => open("all")}>모든 기기에서 로그아웃</button>
      </section>
      <button className="withdraw-link" onClick={() => open("withdraw")}>회원 탈퇴</button>
      {task && <Confirm task={task} close={() => setTask(undefined)} signOut={signOut}
        refreshed={() => { setTask(undefined); setNotice("로그인을 종료했어요."); retry(); }} />}
    </>}
  </main>;
}
