import { MyPage } from "./MyPage";
import Home from "./Home";
import { Demo } from "./Demo";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CalendarDays, House, LogOut, MessageSquare, UsersRound, CircleUserRound } from "lucide-react";
import Auth from "./Auth";
import Messaging from "./Messaging";
import Workspace from "./Workspace";
import { api, current, forgetLogin, restoreLogin, session, useRead } from "./data";
import { Brand, useAction } from "./ui";
import "./style.css";
import "./workbench.css";

function MessageLink({ active }: { active: boolean }) {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const update = () => setVersion((v) => v + 1);
    const timer = window.setInterval(update, 60_000);
    window.addEventListener("focus", update);
    window.addEventListener("meetly-monthly-updated", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      window.removeEventListener("meetly-monthly-updated", update);
    };
  }, []);
  const { data } = useRead<unknown[]>("/api/monthly-attention", version);
  const count = data?.length || 0;
  return (
    <a
      href={count ? "#monthly" : "#messages"}
      aria-current={active ? "page" : undefined}
    >
      <MessageSquare /> 문자
      {count > 0 && (
        <b
          className="message-attention"
          aria-label={`확인할 월간 발송 ${count}건`}
        >
          {count}
        </b>
      )}
    </a>
  );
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
  function signOut(message = "") {
    forgetLogin(user?.loginId);
    setNotice(message);
    session(null);
    location.hash = "home";
  }
  const profile = route === "profile" && user && !user.token.includes(".");
  const screenKey = user?.loginId ? user.loginId + (user.token.split(".")[1] ?? "") : user?.token;
  const action = useAction();
  useEffect(() => {
    const sync = () => { const next = current(); if (next) setNotice(""); setUser(next); };
    const move = () => {
      setRoute(location.hash.slice(1) || "home");
      window.scrollTo(0, 0);
    };
    window.addEventListener("folio-session", sync);
    window.addEventListener("hashchange", move);
    return () => {
      window.removeEventListener("folio-session", sync);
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
                  await api("/auth/logout", "POST");
                  signOut();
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
              route !== "monthly"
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
          <MessageLink
            key={screenKey}
            active={route === "messages" || route === "monthly"}
          />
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
      <footer>
        <Brand />
      </footer>
    </div>
  );
}
void restoreLogin().then(() => createRoot(document.getElementById("root")!).render(<App />));
