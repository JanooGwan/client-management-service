import assert from "node:assert/strict";
import test from "node:test";
import { choicesFrom, selectNew, sheetContacts } from "../src/contactRows.ts";

test("엑셀의 열 순서와 숫자 셀을 인식하고 잘못된 행을 따로 알린다", () => {
  const { choices, invalid } = sheetContacts([
    ["전화번호","이메일","이름"],
    [1000000001,"test@example.invalid"," 가상 A "],
    ["+82 10 0000 0002",null,"가상 B"],
    ["01000000003","잘못된 주소","가상 C"],
    ["02-000-0000",null,"가상 D"],
    ["01000000005",null,null],
  ]);
  assert.deepEqual(invalid, [4,5,6]);
  assert.equal(choices[0].email, "test@example.invalid");
  assert.deepEqual(choices.map(row => row.phone), ["01000000001","01000000002"]);
  assert.throws(() => sheetContacts([["고객명"]]), /첫 행/);
  assert.throws(() => sheetContacts([["고객명","전화번호"],...Array(1001).fill([])]), /1,000/);
});

test("기기에서 고른 여러 번호 중 같은 번호는 한 번만 표시한다", () => {
  const contacts = choicesFrom([{name:["가상"], tel:["01000000001","+82 10 0000 0001","010-0000-0002"]},{}]);
  assert.deepEqual(contacts[0].phones, ["01000000001","01000000002"]);
  assert.equal(contacts.length, 1);
});

test("이미 등록한 번호와 중복 행을 건너뛰고 200명까지 선택한다", () => {
  const records = Array.from({length:202}, (_,i) => ({name:["가상"],tel:["010"+String(i).padStart(8,"0")]}));
  const rows = choicesFrom([records[1], ...records]);
  const result = selectNew(rows, new Set(["01000000000"]));
  assert.deepEqual(result.slice(0,3).map(c => c.selected), [true,false,false]);
  assert.equal(result.filter(c => c.selected).length, 200);
  assert.equal(result.at(-1)?.selected, false);
});
