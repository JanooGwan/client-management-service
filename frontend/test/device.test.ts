import assert from "node:assert/strict";
import test from "node:test";
import { deviceRequest } from "../src/device.ts";

test("엑셀 저장 120초 후에는 실패로 돌아가고 늦은 응답 전까지 같은 종류 재시도를 막는다", async () => {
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

  let first: Promise<{ value: string } | { error: string }> | undefined;
  try {
    first = deviceRequest("xlsx:A").then(
      value => ({ value }),
      error => ({ error: error.message }),
    );
    await new Promise(resolve => oldSetTimeout(resolve, 5));
    assert.equal(timeouts.includes(120000), true);
    assert.deepEqual(await first, { error: "응답 시간이 지났어요. 다시 시도해 주세요." });
    await assert.rejects(deviceRequest("xlsx:B"), /앞선 저장이 아직 끝나지 않았어요/);
    assert.deepEqual(sent, ["xlsx:A"]);
    bridge.onmessage?.({ data: "saved" });
    assert.equal(bridge.onmessage, null);

    const second = deviceRequest("xlsx:B");
    bridge.onmessage?.({ data: "cancelled" });
    assert.equal(await second, "cancelled");
    assert.deepEqual(sent, ["xlsx:A", "xlsx:B"]);
  } finally {
    if (bridge.onmessage && first) {
      bridge.onmessage({ data: "saved" });
      await first;
    }
    globalThis.setTimeout = oldSetTimeout;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("늦은 엑셀 응답은 푸시 요청과 섞이지 않고 푸시는 별도 슬롯에서 처리한다", async () => {
  const timeouts: number[] = [];
  const bridge = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage() {},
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

  let pushResult: Promise<string> | undefined;
  try {
    const xlsx = deviceRequest("xlsx:A").then(
      value => ({ value }),
      error => ({ error: error.message }),
    );
    await new Promise(resolve => oldSetTimeout(resolve, 5));
    assert.equal(timeouts.includes(120000), true);
    assert.deepEqual(await xlsx, { error: "응답 시간이 지났어요. 다시 시도해 주세요." });

    let pushSettled = false;
    pushResult = deviceRequest("refresh").then(value => {
      pushSettled = true;
      return value;
    });
    bridge.onmessage?.({ data: "saved" });
    await Promise.resolve();
    assert.equal(pushSettled, false);
    bridge.onmessage?.({ data: "token:synthetic" });
    assert.equal(await pushResult, "token:synthetic");
    assert.equal(bridge.onmessage, null);
  } finally {
    if (bridge.onmessage) {
      bridge.onmessage({ data: "saved" });
      bridge.onmessage?.({ data: "token:cleanup" });
    }
    if (pushResult) await pushResult;
    globalThis.setTimeout = oldSetTimeout;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("응답 없는 푸시 요청은 120초 후 슬롯을 풀어 재시도할 수 있다", async () => {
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

  let retry: Promise<string> | undefined;
  try {
    await assert.rejects(deviceRequest("refresh"), /응답 시간이 지났어요/);
    assert.equal(timeouts.includes(120000), true);

    retry = deviceRequest("refresh");
    assert.deepEqual(sent, ["refresh", "refresh"]);
    bridge.onmessage?.({ data: "token:synthetic" });
    assert.equal(await retry, "token:synthetic");
    assert.equal(bridge.onmessage, null);
  } finally {
    if (bridge.onmessage && retry) {
      bridge.onmessage({ data: "token:cleanup" });
      await retry.catch(() => undefined);
    }
    globalThis.setTimeout = oldSetTimeout;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("요청 번호가 있는 새 앱에서는 늦은 푸시 응답이 새 푸시 요청을 끝내지 않는다", async () => {
  const sent: string[] = [];
  const bridge = {
    requestIdsSupported: true,
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(message: string) { sent.push(message); },
  };
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const oldSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
    return oldSetTimeout(callback, delay === 120000 ? 0 : delay, ...args);
  }) as typeof setTimeout;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { MeetlyDevice: bridge },
  });

  try {
    const first = deviceRequest("push").then(
      value => ({ value }),
      error => ({ error: error.message }),
    );
    await new Promise(resolve => oldSetTimeout(resolve, 5));
    assert.deepEqual(await first, { error: "응답 시간이 지났어요. 다시 시도해 주세요." });

    const second = deviceRequest("push");
    const firstId = sent[0].split("|", 1)[0];
    const secondId = sent[1].split("|", 1)[0];
    assert.notEqual(firstId, secondId);
    bridge.onmessage?.({ data: `${firstId}|unavailable` });
    await Promise.resolve();
    assert.equal(bridge.onmessage !== null, true);
    bridge.onmessage?.({ data: `${secondId}|token:synthetic` });
    assert.equal(await second, "token:synthetic");
  } finally {
    globalThis.setTimeout = oldSetTimeout;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("요청 번호가 있는 새 앱에서는 엑셀 A의 늦은 응답이 엑셀 B를 끝내지 않는다", async () => {
  const sent: string[] = [];
  const bridge = {
    requestIdsSupported: true,
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(message: string) { sent.push(message); },
  };
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const oldSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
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
    assert.deepEqual(await first, { error: "응답 시간이 지났어요. 다시 시도해 주세요." });

    const second = deviceRequest("xlsx:B");
    const firstId = sent[0].split("|", 1)[0];
    const secondId = sent[1].split("|", 1)[0];
    bridge.onmessage?.({ data: `${firstId}|saved` });
    await Promise.resolve();
    bridge.onmessage?.({ data: `${secondId}|cancelled` });
    assert.equal(await second, "cancelled");
  } finally {
    globalThis.setTimeout = oldSetTimeout;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("번호 없는 늦은 push·refresh 응답은 번호가 있는 재시도 요청을 끝내지 않는다", async () => {
  const sent: string[] = [];
  const bridge = {
    requestIdsSupported: false,
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(message: string) { sent.push(message); },
  };
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const oldSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
    return oldSetTimeout(callback, delay === 120000 ? 0 : delay, ...args);
  }) as typeof setTimeout;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { MeetlyDevice: bridge },
  });

  try {
    for (const [message, lateResponse] of [["push", "unavailable"], ["refresh", "denied"]]) {
      bridge.requestIdsSupported = false;
      const first = deviceRequest(message).then(
        value => ({ value }),
        error => ({ error: error.message }),
      );
      await new Promise(resolve => oldSetTimeout(resolve, 5));
      assert.deepEqual(await first, { error: "응답 시간이 지났어요. 다시 시도해 주세요." });

      bridge.requestIdsSupported = true;
      const second = deviceRequest(message);
      const secondId = sent[sent.length - 1].split("|", 1)[0];
      bridge.onmessage?.({ data: lateResponse });
      await Promise.resolve();
      assert.equal(bridge.onmessage !== null, true);
      bridge.onmessage?.({ data: `${secondId}|token:synthetic` });
      assert.equal(await second, "token:synthetic");
    }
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
