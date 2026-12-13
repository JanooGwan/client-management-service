import assert from "node:assert/strict";
import test from "node:test";
import { displayPhone, splitPhone, phoneValue } from "../src/phone.ts";

test("하이픈, 공백, 국가번호가 있는 휴대전화 번호를 세 칸에 맞춘다", () => {
  for (const value of ["01000001234", "010-0000-1234", "010 0000 1234", "+82 10-0000-1234"]) {
    const parts = splitPhone(value);
    assert.deepEqual(parts, ["010", "0000", "1234"]);
    assert.equal(phoneValue(parts, value), value);
  }
  assert.equal(phoneValue(["010", "0000", "4321"], "01000001234"), "010-0000-4321");
  assert.equal(phoneValue(["", "", ""], "01000001234"), "");
});

test("지역번호와 짧은 국번을 구분하고 다른 형식의 기존 번호를 자르지 않는다", () => {
  assert.deepEqual(splitPhone("02-000-1234"), ["02", "000", "1234"]);
  assert.deepEqual(splitPhone("(031) 0000 1234"), ["031", "0000", "1234"]);
  assert.deepEqual(splitPhone("0420001234"), ["042", "000", "1234"]);
  for (const value of ["+1 202 555 0100", "1588-0000", "010000012345", "010-00XX-1234"]) {
    assert.equal(splitPhone(value), null);
  }
});

test("고객 카드에 숫자로 저장된 010 번호를 하이픈으로 구분하고 다른 표기는 유지한다", () => {
  assert.equal(displayPhone("01000001234"), "010-0000-1234");
  for (const phone of ["010-0000-1234", "0100000123", "+1 202 555 0100", "1588-0000", ""]) {
    assert.equal(displayPhone(phone), phone);
  }
});
