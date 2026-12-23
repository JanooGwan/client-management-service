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

test("200행까지 원래 순서와 따옴표를 유지하며 길이는 UTF-16 기준이다", () => {
  const row = (i: number) => `가상 ${i},01000001111,"상품 ""가"", 나",유지`;
  const rows = parseRoster(Array.from({ length: 200 }, (_, i) => row(i)).join("\r\n"));
  assert.equal(rows.length, 200);
  assert.deepEqual(rows[199], { name: "가상 199", phone: "01000001111", product: '상품 "가", 나', status: "active" });
  assert.equal(parseRoster(`${"🌱".repeat(80)},01,상품,해지`).length, 1);
  assert.throws(() => parseRoster(`\r\n${row(1)}\r${"🌱".repeat(81)},01,상품,해지`), /^Error: 3행/);
});

test("허용하지 않은 열과 잘못된 따옴표는 원문을 노출하지 않고 거부한다", () => {
  for (const line of ['가상,01,"상품"외,유지', '가상,01,상품,해지,비고', '가상\t01\t상품\t해지\t비고'])
    assert.throws(() => parseRoster(line), e => e instanceof Error && e.message.startsWith("1행") && !e.message.includes("가상"));
});

test("줄바꿈 방식이 섞이고 탭과 쉼표 행이 함께 있어도 같은 칸으로 읽는다", () => {
  assert.deepEqual(parseRoster('\uFEFF이름,전화번호,상품,상태\r\n가,01,"나,""다""",유지\r라\t02\t 마 \t해지'), [
    { name: "가", phone: "01", product: '나,"다"', status: "active" },
    { name: "라", phone: "02", product: "마", status: "cancelled" },
  ]);
  for (const line of ["가,01,예시,유지,", '가,01,"예시,유지', '가,01,예"시,유지'])
    assert.throws(() => parseRoster("\r\n\n" + line), /^Error: 3행/);
});
