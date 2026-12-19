import { MyPage } from "./MyPage";
import Home from "./Home";
import { Demo } from "./Demo";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CalendarDays, House, LogOut, MessageSquare, UsersRound, CircleUserRound } from "lucide-react";
import Auth from "./Auth";
import Messaging from "./Messaging";
import Workspace from "./Workspace";
import { api, ApiError, current, expiredEvent, forgetLogin, restoreLogin, session, useRead } from "./data";
import Relogin from "./Relogin";
import { Brand, useAction } from "./ui";
import "./style.css";
import "./workbench.css";
import { useAlertRefresh } from "./Notifications";
import { Bell } from "lucide-react";

function InboxLinks({ route }: { route: string }) {
  const { version } = useAlertRefresh();
  const { data } = useRead<{unread:number; attention:number}>("/api/notifications?summary=true",version,true);
  const count = data?.attention ?? 0;
  const unread = data?.unread ?? 0;
  return <>
    <a
      href={count ? "#monthly" : "#messages"}
      aria-current={route === "messages" || route === "monthly" ? "page" : undefined}
    >
      <MessageSquare /> 문자
      {count > 0 && (
        <b
          className="message-attention"
          aria-label={`확인할 월간 발송 ${count}건`}
        >
          {count > 99 ? "99+" : count}
        </b>
      )}
    </a>
    <a href="#notifications" aria-current={route === "notifications" ? "page" : undefined}>
      <Bell /> 알림
      {unread > 0 && <b className="message-attention" aria-label={`읽지 않은 알림 ${unread}건`}>
        {unread > 99 ? "99+" : unread}
      </b>}
    </a>
  </>;
}
function currentRoute() {
  return location.hash.startsWith("#monthly/") ? "monthly" : location.hash.slice(1) || "home";
}
const typeKey = "meetly-large-type";
function App() {
  const [large, setLarge] = useState(() => {
    try {
      return localStorage.getItem(typeKey) === "true";
    } catch {
      return false;
    }
  });
  function toggleType() {
    setLarge(!large);
    try {
      localStorage.setItem(typeKey, String(!large));
    } catch {
      // Storage may be unavailable in a private browser. Keep the live setting.
    }
  }
  const [user, setUser] = useState(current),
    [route, setRoute] = useState(location.hash.slice(1) || "home");
  const [notice, setNotice] = useState("");
  const [expired, setExpired] = useState<string>();
  function signOut(message = "") {
    forgetLogin(user?.loginId);
    setNotice(message);
    session(null);
    location.hash = "home";
  }
  const profile = route === "profile" && user && !user.token.includes(".");
  // Signing in again to the same book keeps the screen and its unsaved input.
  const screenKey = user ? user.email + "." + (user.token.split(".")[1] ?? "") : undefined;
  const action = useAction();
  useEffect(() => {
    const sync = () => { const next = current(); if (next) setNotice(""); setUser(next); };
    const move = () => {
      setRoute(currentRoute());
      window.scrollTo(0, 0);
    };
    const lock = () => setExpired(current()?.token);
    window.addEventListener("folio-session", sync);
    window.addEventListener(expiredEvent, lock);
    window.addEventListener("hashchange", move);
    move();
    return () => {
      window.removeEventListener("folio-session", sync);
      window.removeEventListener(expiredEvent, lock);
      window.removeEventListener("hashchange", move);
    };
  }, []);
  return (
    <div className={user ? `shell signed-in${large ? " large-type" : ""}` : "shell"}>
      <header className="mast">
        <a href="#home" aria-label="Meetly 홈">
          <Brand />
        </a>
        <span className="mast-divider" />
        <span className="mast-label">고객 관리</span>
        {user && (
          <div className="account">
            {!user.token.includes(".") && <a href="#profile" className="profile-link" aria-label="마이페이지"
              aria-current={profile ? "page" : undefined} title="마이페이지">
              <CircleUserRound size={21} /><span>마이페이지</span>
            </a>}
            <button className="type-toggle" aria-pressed={large} onClick={toggleType}>
              큰 글씨
            </button>
            <button
              aria-label="로그아웃"
              title="로그아웃"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  let message = "";
                  try {
                    await api("/auth/logout", "POST");
                  } catch (error) {
                    // This device must always sign out. An expired login is already gone on the server.
                    if (!(error instanceof ApiError && error.status === 401))
                      message = "이 기기에서 로그아웃했어요. 서버에는 로그인이 남아 있을 수 있어요. 연결되면 마이페이지에서 확인해 주세요.";
                  }
                  signOut(message);
                })
              }
            >
              <LogOut size={17} />
            </button>
          </div>
        )}
      </header>
      {user && user.token.includes(".") && <Demo key={"demo-" + user.token} user={user} />}
      {action.error && <p role="alert">{action.error}</p>}
      {user && (
        <nav className="workspace-nav" aria-label="주 메뉴">
          <a href="#home" aria-current={route === "home" ? "page" : undefined}>
            <House /> 홈
          </a>
          <a
            href="#customers"
            aria-current={
              route !== "profile" && route !== "home" && route !== "events" &&
              route !== "messages" &&
              route !== "monthly" && route !== "notifications"
                ? "page"
                : undefined
            }
          >
            <UsersRound />
            고객
          </a>
          <a
            href="#events"
            aria-current={route === "events" ? "page" : undefined}
          >
            <CalendarDays />
            일정
          </a>
          <InboxLinks key={screenKey} route={route} />
        </nav>
      )}
      {user ? (
        profile ? <MyPage key={screenKey} signOut={signOut} /> :
        route === "home" || route === "profile" ? <Home key={screenKey} user={user} /> : route === "messages" || route === "monthly" ? (
          <Messaging
            key={screenKey + route}
            initialMonthly={route === "monthly"}
          />
        ) : (
          <Workspace key={screenKey} route={route} />
        )
      ) : (
        <main>
          <Auth initialNotice={notice} />
        </main>
      )}
      {user && expired === user.token && <Relogin user={user} leave={() => signOut()} />}
      <footer>
        <Brand />
      </footer>
    </div>
  );
}
void restoreLogin().then(() => createRoot(document.getElementById("root")!).render(<App />));
