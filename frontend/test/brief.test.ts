import assert from "node:assert/strict";
import test from "node:test";
import { prepareBrief, summarize } from "../src/brief.ts";

function brief(...args: Parameters<typeof prepareBrief>) {
  const { sentences, suggestions } = prepareBrief(...args);
  return { summary: summarize(sentences), suggestions };
}

const now = new Date("2026-12-13T01:00:00Z");
const note = (body:string, consulted_at="2026-12-12T15:30:00Z") => ({body, consulted_at});
test("핵심 문장과 상담일 기준 한국 시각을 추출하고 반복 문장을 제거한다", () => {
  const next = "내일 오후 3시 30분에 갱신 상담 전화 예정.";
  const input = [note("가상 상품 갱신을 문의함. " + next), note(next)];
  const { summary, suggestions } = brief(input, now);
  assert.equal(summary.filter(s => s.text === next).length, 1);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].start, "2026-12-14T06:30:00.000Z");
  assert.equal(suggestions[0].text, next);
});
test("날짜만 있으면 제안 시간을 표시하고, 취소·과거·유효하지 않은 일정은 만들지 않는다", () => {
  const input = [note("12월 15일 계약 서류 발송 예정. 오늘 오전 9시 상담. 내일 16시 미팅 취소. 2월 30일 전화 예정. 12월 17일 25:80 방문.")];
  const { suggestions } = brief(input, now);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].defaultTime, true);
  assert.equal(suggestions[0].start, "2026-12-15T01:00:00.000Z");
  assert.deepEqual(brief([], now), {summary:[], suggestions:[]});
});
test("미래 한국 날짜와 24시간 표기를 지원하고 일정 없는 문장은 제외한다", () => {
  const {suggestions} = brief([note("2027-01-02 14:10 서류 검토 약속. 12월 22일 생일. 내일 연락하지 않기로 함.")], now);
  assert.deepEqual(suggestions.map(s => s.start), ["2027-01-02T05:10:00.000Z"]);
});
test("긴 메모의 핵심 문장은 원문 근거가 있고 최근 메모와 관련된 문장에 우선순위를 준다", () => {
  const lines = ["창가 자리.", "갱신 서류를 요청하셨습니다.", "갱신 서류 안내.", "갱신 서류 검토 예정.", "맑은 날씨."];
  const {summary} = brief([note(lines.join(" "))], now);
  assert.equal(summary.length, 3);
  assert.ok(summary.every(s => lines.includes(s.text) && s.text.includes("갱신")));
});

test("한글과 영문 대소문자가 섞여도 원문과 출처 순서를 유지한다", () => {
  const body = "햇빛. ABC 갱신. aBc 심사. 바람. abc 서류.";
  assert.deepEqual(brief([note(body)], now).summary.map(s => s.text),
    ["ABC 갱신.", "aBc 심사.", "abc 서류."]);
});

test("관련 없는 문장만 있으면 최근 문장을, 관련된 문장이 있으면 그 문장을 원래 순서로 고른다", () => {
  const pick = (...lines: string[]) => summarize(lines.map(text => ({ text, consulted: "" }))).map(s => s.text);
  assert.deepEqual(pick(), []);
  assert.deepEqual(pick("가", "나", "다", "라"), ["가", "나", "다"]);
  assert.deepEqual(pick("가", "서류 확인", "서류 제출", "나", "서류 전달"), ["서류 확인", "서류 제출", "서류 전달"]);
});
