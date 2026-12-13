import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { api, current, useRead } from "./data";
import { deviceRequest } from "./device";
import { useAction } from "./ui";

const path = "/api/push/device";
type Settings = { available: boolean; enabled: boolean };

export default function PushSettings() {
  const [version, refresh] = useState(0);
  const { data, error } = useRead<Settings>(path, version);
  const action = useAction();
  const [warning, warn] = useState("");
  const [syncing, sync] = useState(false);

  // Refresh a rotated token without prompting or opting a new session in.
  useEffect(() => {
    if (!data?.enabled || !data.available) return;
    let active = true;
    const session = current()?.token;
    sync(true);
    deviceRequest("refresh").then(async value => {
      if (!active || !session || current()?.token !== session) return;
      if (value.startsWith("token:")) {
        await api(path, "PUT", { token: value.slice(6) });
      } else if (value === "denied") {
        await api(path, "DELETE");
        if (active) { warn("기기 설정에서 Meetly 알림을 허용해 주세요."); refresh(v => v + 1); }
      } else if (active) warn("기기의 알림 설정을 확인하지 못했어요.");
    }).catch(() => { if (active) warn("알림 설정을 다시 확인해 주세요."); })
      .finally(() => { if (active) sync(false); });
    return () => { active = false; };
  }, [data]);

  async function toggle() {
    warn("");
    if (data?.enabled) {
      await api(path, "DELETE");
    } else {
      const session = current()?.token;
      const value = await deviceRequest("push");
      if (!session || current()?.token !== session) return;
      if (value === "denied") throw new Error("기기 설정에서 Meetly 알림을 허용해 주세요.");
      if (value === "unconfigured") throw new Error("이 앱에는 Firebase 설정이 없어요. 알림용 빌드를 설치해 주세요.");
      if (!value.startsWith("token:")) throw new Error("기기 등록에 실패했어요. 잠시 후 다시 시도해 주세요.");
      await api(path, "PUT", { token: value.slice(6) });
    }
    refresh(v => v + 1);
  }

  if (error) return <button onClick={() => refresh(v => v + 1)}>알림 설정 다시 확인</button>;
  if (!data) return null;
  const Icon = data.enabled ? BellOff : Bell;
  return <div className="home-row">
    <div>
      월간 문자 알림
      <small>{!data.available ? "푸시 연결 전에는 홈에서 일정을 확인해 주세요."
        : "이 기기에서 로그인한 동안 승인할 문구와 발송 시각, 보류 내역을 알려 드려요."}</small>
      {(action.error || warning) && <small role="alert">{action.error || warning}</small>}
    </div>
    {(data.available || data.enabled) &&
      <button disabled={action.busy || syncing} onClick={() => void action.run(toggle)}>
        <Icon size={16} /> {data.enabled ? "알림 끄기" : "알림 켜기"}
      </button>}
  </div>;
}
