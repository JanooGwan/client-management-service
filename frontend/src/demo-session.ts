import type { Session } from "./data";

export function demoSession(user: Session, active: Session | null, demoId: string | null): Session | null {
  const userDemoId = user.token.split(".")[1];
  if (
    !active ||
    active.email !== user.email ||
    active.loginId !== user.loginId ||
    active.token.split(".")[1] !== userDemoId
  ) return null;

  const token = active.token.split(".")[0];
  return { ...active, token: demoId ? `${token}.${demoId}` : token };
}
