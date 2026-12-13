import assert from "node:assert/strict";
import test from "node:test";
import { parseRoster } from "../src/roster.ts";

test("엑셀 복사와 UTF-8 CSV를 같은 형식으로 읽고 상품명 안 쉼표를 유지한다", () => {
  const data = parseRoster('\uFEFF이름,전화번호,상품,상태\r\n가상 A,01000001111,"상품, 가",유지');
  assert.deepEqual(data, [{name:"가상 A",phone:"01000001111",product:"상품, 가",status:"active"}]);
  assert.deepEqual(parseRoster("가상 A\t01000001111\t상품, 가\t유지"), data);
  assert.equal(parseRoster("가상 B,01000001112,상품,해지")[0].status, "cancelled");
});
test("잘못된 행, 누락, 초과 데이터는 전송 전 중단한다", () => {
  for (const bad of ["", "가상,,상품,유지", "가상,01000001111,상품,미확인", "가상,01000001111,상품,유지,동의", "가상,01000001111,상품,유지\n".repeat(201)])
    assert.throws(() => parseRoster(bad));
});
