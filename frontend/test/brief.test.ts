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

test("연말에 적은 새해 날짜는 다음 해로 읽고 조금 지난 날짜는 다음 해로 넘기지 않는다", () => {
  const starts = (body: string, consulted: string, at: string) =>
    brief([note(body, consulted)], new Date(at)).suggestions.map(s => s.start);
  const december = ["2026-12-20T03:00:00Z", "2026-12-20T04:00:00Z"] as const;
  assert.deepEqual(starts("1월 5일 오후 2시 갱신 상담 예정.", ...december), ["2027-01-05T05:00:00.000Z"]);
  assert.deepEqual(starts("2월 29일 갱신 상담 예정.", "2027-12-20T03:00:00Z", "2027-12-20T04:00:00Z"), ["2028-02-29T01:00:00.000Z"]);
  assert.deepEqual(starts("12월 10일 전화함.", ...december), []);
  assert.deepEqual(starts("2026년 1월 5일 상담함.", ...december), []);
});
test("‘2시간’처럼 길이를 적은 말은 시각으로 읽지 않는다", () => {
  const at = (body: string) => brief([note(body)], now).suggestions.map(s => [s.start, s.defaultTime]);
  assert.deepEqual(at("12월 15일 2시간 상담 예정."), [["2026-12-15T01:00:00.000Z", true]]);
  assert.deepEqual(at("12월 15일 오후 3시 2시간 상담 예정."), [["2026-12-15T06:00:00.000Z", false]]);
});
test("시각 뒤의 층수를 분으로 읽지 않는다", () => {
  const suggestions = brief(
    [note("내일 오후 3시 2층 방문 예정.", "2026-12-27T03:00:00Z")],
    new Date("2026-12-27T03:30:00Z"),
  ).suggestions;
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].start, "2026-12-28T06:00:00.000Z");
});
test("분 단위는 단위 표기가 없어도 읽고 층수는 분으로 오인하지 않는다", () => {
  const cases = [
    ["내일 3시 30 방문 예정.", "2026-12-14T06:30:00.000Z"],
    ["내일 3시 30 개인 상담.", "2026-12-14T06:30:00.000Z"],
    ["내일 3시 30 명함 전달.", "2026-12-14T06:30:00.000Z"],
    ["12월 15일 3시반 갱신 상담 예정.", "2026-12-15T06:30:00.000Z"],
    ["12월 15일 3:30 갱신 상담 예정.", "2026-12-15T06:30:00.000Z"],
    ["12월 15일 15:30 갱신 상담 예정.", "2026-12-15T06:30:00.000Z"],
    ["12월 15일 3시 30분 갱신 상담 예정.", "2026-12-15T06:30:00.000Z"],
    ["12월 15일 3시 30 갱신 상담 예정.", "2026-12-15T06:30:00.000Z"],
    ["12월 15일 3시30 갱신 상담 예정.", "2026-12-15T06:30:00.000Z"],
    ["12월 15일 3시 2명 상담 예정.", "2026-12-15T06:00:00.000Z"],
    ["12월 15일 3시 2번 출구 방문 예정.", "2026-12-15T06:00:00.000Z"],
    ["12월 15일 3시 3호 상담 예정.", "2026-12-15T06:00:00.000Z"],
    ["12월 15일 3시 5개 서류 전달 예정.", "2026-12-15T06:00:00.000Z"],
    ["12월 15일 3시 10분쯤 상담 예정.", "2026-12-15T06:10:00.000Z"],
    ["12월 15일 3시 반에 상담 예정.", "2026-12-15T06:30:00.000Z"],
  ];
  for (const [body, start] of cases)
    assert.equal(brief([note(body)], now).suggestions[0]?.start, start, body);
});
test("분 전 표현은 시각을 앞당긴다", () => {
  const cases = [
    ["내일 3시 5분 전 방문.", "2026-12-14T05:55:00.000Z"],
    ["내일 3시 10분 전 방문.", "2026-12-14T05:50:00.000Z"],
    ["내일 3시 0분 전 방문.", "2026-12-14T06:00:00.000Z"],
    ["내일 오전 12시 5분 전 도착.", "2026-12-13T14:55:00.000Z"],
    ["내일 3시 30분 전화 상담.", "2026-12-14T06:30:00.000Z"],
    ["내일 3시 10분 전달 예정.", "2026-12-14T06:10:00.000Z"],
    ["내일 3시 5분 전에 도착.", "2026-12-14T05:55:00.000Z"],
    ["내일 3시 5분 전 방문 또는 4시 통화.", undefined],
    ["내일 3시 10분쯤 상담.", "2026-12-14T06:10:00.000Z"],
    ["내일 3시 반 상담.", "2026-12-14T06:30:00.000Z"],
  ];
  for (const [body, start] of cases)
    assert.equal(brief([note(body)], now).suggestions[0]?.start, start, body);
});
test("오전·오후 없이 적은 1~7시는 오후로 읽고, 새벽·아침이나 03:00처럼 적은 시각은 그대로 둔다", () => {
  const cases = { "3시": "06:00", "3시 반": "06:30", "3:30": "06:30", "7시": "10:00", "8시": "23:00", "12시": "03:00", "15시": "06:00",
    "오전 3시": "18:00", "새벽 3시": "18:00", "아침 7시": "22:00", "03:00": "18:00",
    "아침에 7시": "22:00", "새벽에 3시": "18:00", "오전에 3시": "18:00", "새벽 00:30": "15:30", "새벽 0시": "15:00", "새벽 12시 30분": "15:30",
    "저녁 6시": "09:00", "저녁 8시": "11:00", "저녁에 8시 반": "11:30", "밤 9시": "12:00", "밤 11:30": "14:30", "저녁 19:00": "10:00", "밤 21시": "12:00" };
  for (const [time, utc] of Object.entries(cases))
    assert.equal(brief([note(`12월 20일 ${time} 갱신 상담 예정.`)], now).suggestions[0].start.slice(11, 16), utc, time);
});
test("그날인지 다음 날인지 알 수 없는 밤 12시와 밤 1시는 추천하지 않는다", () => {
  for (const time of ["밤 12시", "밤 1시", "밤 00:30", "저녁 12시"])
    assert.deepEqual(brief([note(`12월 20일 ${time} 갱신 상담 예정.`)], now).suggestions, [], time);
});
