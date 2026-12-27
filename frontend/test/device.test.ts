import assert from "node:assert/strict";
import test from "node:test";
import { deviceRequest } from "../src/device.ts";

test("늦게 도착한 엑셀 저장 응답이 다음 푸시 응답을 대신하지 않는다", async () => {
  const sent: string[] = [];
  const bridge = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(message: string) { sent.push(message); },
  };
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const oldSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) =>
    oldSetTimeout(callback, delay === 120000 ? 0 : delay, ...args)) as typeof setTimeout;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { MeetlyDevice: bridge },
  });

  try {
    await assert.rejects(deviceRequest("xlsx:synthetic"), /응답 시간이 지났어요/);
    let settled = false;
    const refresh = deviceRequest("refresh").then(value => {
      settled = true;
      return value;
    });

    bridge.onmessage?.({ data: "saved" });
    await Promise.resolve();
    assert.equal(settled, false);
    bridge.onmessage?.({ data: "token:synthetic" });
    assert.equal(await refresh, "token:synthetic");
    const saving = deviceRequest("xlsx:synthetic");
    bridge.onmessage?.({ data: "saved" });
    assert.equal(await saving, "saved");
    assert.deepEqual(sent, ["xlsx:synthetic", "refresh", "xlsx:synthetic"]);
  } finally {
    globalThis.setTimeout = oldSetTimeout;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
