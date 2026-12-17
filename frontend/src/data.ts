import { useEffect, useState } from "react";

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
}
export type CustomerDetail = Customer & { version: string };
export interface RecordItem {
  id: string;
  version: string;
  customer_id: string;
  customer_name?: string;
  title?: string;
  completed?: boolean;
  body?: string;
  consulted_at?: string;
  starts_at?: string;
  ends_at?: string;
}
export type Kind = "tasks" | "notes" | "events";
export const labels = { tasks: "할 일", notes: "상담 메모", events: "일정" };
export interface Session {
  email: string;
  token: string;
  loginId?: string | null;
}
const key = "folio-session";
export function current(): Session | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}
export function inDemo() {
  return !!current()?.token.includes(".");
}
export function session(value: Session | null) {
  if (value) sessionStorage.setItem(key, JSON.stringify(value));
  else sessionStorage.removeItem(key);
  window.dispatchEvent(new Event("folio-session"));
}
export const expiredEvent = "meetly-expired";
const remembered = "meetly-remembered";
export function markLogin(id?: string | null) {
  try {
    if (id) localStorage.setItem(remembered, id);
    else localStorage.removeItem(remembered);
  } catch { /* Storage disabled. The current tab can still refresh. */ }
}
export function forgetLogin(loginId?: string | null) {
  try {
    if (loginId && localStorage.getItem(remembered) === loginId) markLogin(null);
  } catch { /* No local storage to clear. */ }
}
if (typeof window !== "undefined") window.addEventListener("storage", event => {
  const id = current()?.loginId;
  if (event.key === remembered && id && event.newValue !== id) session(null);
});

let pending: Promise<void> | undefined;
async function renew(previous: Session | null, loginId: string) {
  const controller = new AbortController();
  const run = async () => {
    if (previous?.token !== current()?.token) return;
    const response = await fetch("/auth/refresh", {
      method: "POST",
      headers: { "X-Meetly-Refresh": loginId },
      signal: controller.signal,
    });
    if (previous?.token !== current()?.token) return;
    if (response.status === 401) {
      // Keep the screen and any unsaved input. api() asks for the password again.
      if (previous) session({ ...previous, loginId: null });
      forgetLogin(loginId);
      return;
    }
    if (!response.ok) throw new Error("로그인을 갱신할 수 없습니다. 잠시 후 다시 시도하세요.");
    const next: Session = await response.json();
    if (previous?.token !== current()?.token || loginId !== next.loginId) return;
    const demoId = previous?.token.split(".")[1];
    if (demoId) next.token += "." + demoId;
    session(next);
  };
  pending ??= (async () => {
    // Bound both the cross-tab wait and fetch so a stalled tab cannot block sign-in.
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    try {
      if (navigator.locks) await navigator.locks.request("meetly-refresh", { signal: controller.signal }, run);
      else await run();
    } finally {
      window.clearTimeout(timeout);
    }
  })()
    .finally(() => { pending = undefined; });
  return pending;
}

export async function restoreLogin() {
  try {
    const loginId = localStorage.getItem(remembered);
    if (!current() && loginId) await renew(null, loginId);
  } catch { /* On a network error, keep the saved login for the next visit. */ }
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly withdrawalUntil?: string,
  ) {
    super(message);
  }
}

/** Pass 0 as the timeout when the server needs as long as the work takes. */
export async function api<T>(
  path: string,
  method = "GET",
  data?: object,
  timeout = 20000,
): Promise<T> {
  const controller = new AbortController();
  const timer = timeout ? setTimeout(() => controller.abort(), timeout) : undefined;
  try {
    return await request<T>(path, method, data, controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw new Error("서버 응답이 늦어지고 있어요. 잠시 후 다시 시도해 주세요.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function request<T>(
  path: string,
  method: string,
  data: object | undefined,
  signal: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = {};
  const before = current();
  const token = before?.token;
  if (token) headers.Authorization = "Bearer " + token;
  if (data) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: JSON.stringify(data), signal });
  } catch {
    throw new Error("연결할 수 없습니다. 네트워크를 확인하세요.");
  }
  if (res.status === 401 && before?.loginId && (path.startsWith("/api/") || path === "/auth/logout")) {
    await renew(before, before.loginId);
    const next = current();
    if (next?.loginId === before.loginId && next.token !== token &&
        next.token.split(".")[1] === token?.split(".")[1]) {
      headers.Authorization = "Bearer " + next.token;
      res = await fetch(path, { method, headers, body: JSON.stringify(data), signal });
    }
  }
  if (!res.ok) {
    if (
      res.status === 401 &&
      token &&
      current()?.token === token &&
      !path.startsWith("/auth/")
    )
      window.dispatchEvent(new Event(expiredEvent));
    const problem = await res.json().catch(() => ({}));
    throw new ApiError(
      res.status,
      problem.error || "요청에 실패했습니다. 다시 시도하세요.",
      problem.withdrawalUntil,
    );
  }
  return res.status === 204 ? (undefined as T) : res.json();
}
/** A read that failed is repeated after signing in again. With keep, a refresh of the same path leaves the previous data on screen until the new one arrives. */
export function useRead<T>(
  path: string | null,
  version = 0,
  keep = false,
): { data?: T; error?: string; loading?: boolean } {
  const [attempt, repeat] = useState(0);
  const key = version + " " + attempt + " " + path;
  const [result, set] = useState<{ key: string; path?: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    let active = true;
    api<T>(path)
      .then((data) => {
        if (active) set({ key, path, data });
      })
      .catch((e) => {
        if (active) set({ key, error: e.message });
      });
    return () => {
      active = false;
    };
  }, [path, key]);
  const failed = result?.key === key && result.error !== undefined;
  useEffect(() => {
    if (!failed) return;
    const token = current()?.token;
    const signedIn = () => {
      const next = current()?.token;
      if (next && next !== token) repeat(n => n + 1);
    };
    window.addEventListener("folio-session", signedIn);
    return () => window.removeEventListener("folio-session", signedIn);
  }, [failed]);
  if (result?.key === key) return result;
  return keep && result?.data !== undefined && result.path === path ? { data: result.data, loading: true } : {};
}
export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("ko-KR", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
export function localInput(iso?: string) {
  const d = iso ? new Date(iso) : new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
/** Start of the day, optionally some days later. Half-typed dates give undefined. */
export function dayStart(date: string, later = 0) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return undefined;
  const start = new Date(date + "T00:00:00");
  start.setDate(start.getDate() + later);
  return start.getFullYear() > 9999 ? undefined : start.toISOString();
}
export const LIMIT = 20;
export function paged(path: string, page: number) {
  return (
    path +
    (path.includes("?") ? "&" : "?") +
    "limit=" +
    (LIMIT + 1) +
    "&offset=" +
    page * LIMIT
  );
}
