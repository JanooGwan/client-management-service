import assert from "node:assert/strict";
import test from "node:test";
import { demoSession } from "../src/demo-session.ts";

const oldDemo = {
  email: "synthetic@example.invalid",
  token: "a".repeat(64) + ".11111111-1111-4111-8111-111111111111",
  loginId: "synthetic-login",
};

test("체험 요청 중 갱신된 세션 토큰을 유지하고 체험 수첩에서 나간다", () => {
  const refreshed = { ...oldDemo, token: "b".repeat(64) + oldDemo.token.slice(64) };

  assert.deepEqual(demoSession(oldDemo, refreshed, null), {
    ...refreshed,
    token: "b".repeat(64),
  });
});

test("다른 계정이나 다른 체험 수첩의 세션은 바꾸지 않는다", () => {
  assert.equal(demoSession(oldDemo, { ...oldDemo, email: "other@example.invalid" }, null), null);
  assert.equal(demoSession(oldDemo, { ...oldDemo, token: "b".repeat(64) + ".22222222-2222-4222-8222-222222222222" }, null), null);
});

test("본인 수첩에서 최신 토큰으로 새 체험 수첩을 연다", () => {
  const account = { ...oldDemo, token: "b".repeat(64) };
  const demoId = "33333333-3333-4333-8333-333333333333";

  assert.deepEqual(demoSession(account, account, demoId), {
    ...account,
    token: account.token + "." + demoId,
  });
});
