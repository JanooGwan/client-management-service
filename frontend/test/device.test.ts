import assert from "node:assert/strict";
import test from "node:test";
import { deviceRequest } from "../src/device.ts";

test("엑셀 저장이 120초를 넘겨도 요청을 유지해 같은 종류의 응답이 섞이지 않는다", async () => {
  const sent: string[] = [];
  const timeouts: number[] = [];
  const bridge = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(message: string) { sent.push(message); },
  };
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const oldSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
    timeouts.push(delay ?? 0);
    return oldSetTimeout(callback, delay === 120000 ? 0 : delay, ...args);
  }) as typeof setTimeout;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { MeetlyDevice: bridge },
  });

  try {
    const first = deviceRequest("xlsx:A").then(
      value => ({ value }),
      error => ({ error: error.message }),
    );
    await new Promise(resolve => oldSetTimeout(resolve, 5));
    await assert.rejects(deviceRequest("xlsx:B"), /다른 작업을 마친 뒤 다시 시도해 주세요/);
    bridge.onmessage?.({ data: "saved" });
    assert.deepEqual(await first, { value: "saved" });
    assert.equal(timeouts.includes(120000), false);

    const second = deviceRequest("xlsx:B");
    bridge.onmessage?.({ data: "cancelled" });
    assert.equal(await second, "cancelled");
    assert.deepEqual(sent, ["xlsx:A", "xlsx:B"]);
  } finally {
    globalThis.setTimeout = oldSetTimeout;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("기기 전송이 동기적으로 실패하면 다음 엑셀 저장을 재시도할 수 있다", async () => {
  const sent: string[] = [];
  let fail = true;
  const bridge = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(message: string) {
      if (fail) {
        fail = false;
        throw new Error("synthetic bridge failure");
      }
      sent.push(message);
    },
  };
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { MeetlyDevice: bridge },
  });

  try {
    await assert.rejects(deviceRequest("xlsx:A"), /synthetic bridge failure/);
    const retry = deviceRequest("xlsx:B");
    bridge.onmessage?.({ data: "saved" });
    assert.equal(await retry, "saved");
    assert.deepEqual(sent, ["xlsx:B"]);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
