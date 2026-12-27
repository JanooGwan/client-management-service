type Note = { body: string; consulted_at: string };
type Sentence = { text: string; consulted: string };
type Suggestion = Sentence & { start: string; defaultTime: boolean };

const kst = 9 * 3600000;
function suggest(line: Sentence, now: Date): Suggestion | undefined {
  const { text } = line;
  if (!/연락|상담|전화|통화|발송|전달|약속|방문|미팅|제출|면담|안내|예약|검토|갱신|재확인|회신|만기|도착/.test(text) ||
      /취소|철회|보류|완료|하지\s*않|필요\s*없|거절|무산|연기|불가/.test(text)) return;
  const dates = [...text.matchAll(/오늘|내일|모레|(?<!\d)(?:(\d{4})\s*(?:년|[-/])\s*)?(\d{1,2})\s*(?:월\s*|[-/])(\d{1,2})(?!\d)일?/g)];
  if (dates.length !== 1) return;
  const [date, year, month, day] = dates[0];
  const base = new Date(Date.parse(line.consulted) + kst);
  if (month) {
    // Without a year, a month more than half a year back means the next one. "1월" in a December note is next January.
    const next = !year && base.getUTCMonth() - (+month - 1) > 6 ? 1 : 0;
    base.setUTCFullYear(year ? +year : base.getUTCFullYear() + next, +month - 1, +day);
    if (base.getUTCMonth() !== +month - 1 || base.getUTCDate() !== +day) return;
  } else {
    base.setUTCDate(base.getUTCDate() + (date === "내일" ? 1 : date === "모레" ? 2 : 0));
  }
  // Bare minute numbers may be followed by prose, but not an adjacent count/date unit such as "2층".
  const beforeMatches = [...text.matchAll(/(?:(오전|오후|새벽|아침|저녁|밤)에?)?\s*(?<!\d)(\d{1,2})\s*시\s*(\d{1,2})분\s*(?:전(?![가-힣])|전에)/g)];
  const otherTimes = [...text.matchAll(/(?:(오전|오후|새벽|아침|저녁|밤)에?)?\s*(?<!\d)(\d{1,2})(?:\s*시(?!간)(?:\s*(반)|\s*(\d{1,2})(?!\d|\s*시|(?:년|월|일|층|명|번|호|개))\s*분?)?|:(\d{2}))/g)]
    .filter(time => !beforeMatches.some(before =>
      (time.index ?? 0) >= (before.index ?? 0) &&
      (time.index ?? 0) < (before.index ?? 0) + before[0].length));
  const times = [...beforeMatches, ...otherTimes].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  if (times.length > 1) return;
  const time = times[0];
  let hour = time ? +time[2] : 10;
  const minute = beforeMatches.includes(time)
    ? -Number(time[3])
    : time?.[3] === "반" ? 30 : Number(time?.[4] ?? time?.[5] ?? 0);
  if (hour > 23 || Math.abs(minute) > 59) return;
  if (time?.[1] === "저녁" || time?.[1] === "밤") {
    // "밤 12시" and "밤 1시" may mean the next day, so suggest nothing. "저녁 19:00" is already on a 24-hour clock.
    if (hour < (time[1] === "밤" ? 6 : 1) || hour === 12) return;
    if (hour < 12) hour += 12;
  } else if (time?.[1]) {
    if (hour < (time[1] === "새벽" ? 0 : 1) || hour > 12) return;
    hour = hour % 12 + (time[1] === "오후" ? 12 : 0);
  }
  // "3시" in a consultation note means the afternoon. "03:00" is already on a 24-hour clock.
  else if (time && /^[1-7]$/.test(time[2])) hour += 12;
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

function pairs(text: string) {
  const found = new Set<string>();
  for (const run of text.toLowerCase().match(/[가-힣a-z0-9]+/g) ?? [])
    for (let i = 2; i <= run.length; i++) found.add(run.slice(i - 2, i));
  return found;
}

function similarity(a: Set<string>, b: Set<string>) {
  let shared = 0;
  for (const pair of a) if (b.has(pair)) shared++;
  return shared && shared / Math.sqrt(a.size * b.size);
}

/** Takes sentences newest first and keeps the three most central ones in their original order. */
export function summarize(sentences: Sentence[]) {
  if (sentences.length <= 3) return sentences;
  const terms = sentences.map(line => pairs(line.text));
  const edges = terms.map((a, i) => terms.map((b, j) => i === j ? 0 : similarity(a, b)));
  const totals = edges.map(row => row.reduce((sum, weight) => sum + weight, 0));
  // TextRank with a recency-weighted restart.
  const prior = terms.map((_, i) => 1 / (1 + i / 10));
  let scores = prior;
  for (let round = 0; round < 20; round++)
    scores = edges.map((row, i) => 0.15 * prior[i] +
      0.85 * row.reduce((sum, weight, j) => weight ? sum + weight * scores[j] / totals[j] : sum, 0));
  const top = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]).slice(0, 3);
  return sentences.filter((_, i) => top.includes(i));
}
