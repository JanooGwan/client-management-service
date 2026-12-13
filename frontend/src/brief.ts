import { rank } from "../generated/meetly.js";

type Note = { body: string; consulted_at: string };
type Sentence = { text: string; consulted: string };
type Suggestion = Sentence & { start: string; defaultTime: boolean };

const kst = 9 * 3600000;
function suggest(line: Sentence, now: Date): Suggestion | undefined {
  const { text } = line;
  if (!/연락|상담|전화|통화|발송|전달|약속|방문|미팅|제출|면담|안내|예약|검토|갱신|재확인|회신|만기/.test(text) ||
      /취소|철회|보류|완료|하지\s*않|필요\s*없|거절|무산|연기|불가/.test(text)) return;
  const dates = [...text.matchAll(/오늘|내일|모레|(?<!\d)(?:(\d{4})\s*(?:년|[-/])\s*)?(\d{1,2})\s*(?:월\s*|[-/])(\d{1,2})(?!\d)일?/g)];
  if (dates.length !== 1) return;
  const [date, year, month, day] = dates[0];
  const base = new Date(Date.parse(line.consulted) + kst);
  if (month) {
    base.setUTCFullYear(year ? +year : base.getUTCFullYear(), +month - 1, +day);
    if (base.getUTCMonth() !== +month - 1 || base.getUTCDate() !== +day) return;
  } else {
    base.setUTCDate(base.getUTCDate() + (date === "내일" ? 1 : date === "모레" ? 2 : 0));
  }
  const times = [...text.matchAll(/(오전|오후)?\s*(?<!\d)(\d{1,2})(?:\s*시(?:\s*(반|\d{1,2})\s*분?)?|:(\d{2}))/g)];
  if (times.length > 1) return;
  const time = times[0];
  let hour = time ? +time[2] : 10;
  const minute = time?.[3] === "반" ? 30 : Number(time?.[3] ?? time?.[4] ?? 0);
  if (hour > 23 || minute > 59 || (time?.[1] && (hour < 1 || hour > 12))) return;
  if (time?.[1]) hour = hour % 12 + (time[1] === "오후" ? 12 : 0);
  const start = base.setUTCHours(hour, minute, 0, 0) - kst;
  if (start <= now.getTime()) return;
  return { ...line, start: new Date(start).toISOString(), defaultTime: !time };
}

export function prepareBrief(notes: Note[], now: Date) {
  const lines = new Map<string, Sentence>();
  const suggestions = new Map<string, Suggestion>();
  for (const note of notes.slice(0, 5)) {
    for (const raw of note.body.split(/\n+|(?<=[.!?。])\s+/)) {
      const text = raw.trim();
      if (!text || lines.has(text)) continue;
      const line = { text, consulted: note.consulted_at };
      if (lines.size < 80) lines.set(text, line);
      const candidate = suggest(line, now);
      if (candidate && !suggestions.has(candidate.start)) suggestions.set(candidate.start, candidate);
    }
  }
  return {
    sentences: [...lines.values()],
    suggestions: [...suggestions.values()].sort((a,b) => a.start.localeCompare(b.start)).slice(0, 3),
  };
}

export function summarize(sentences: Sentence[]) {
  if (sentences.length <= 3) return sentences;
  return Array.from(rank(sentences.map(line => line.text.toLowerCase()).join("\n")), i => sentences[i]);
}
