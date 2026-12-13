type Note = { body: string; consulted_at: string };
type Sentence = { text: string; consulted: string };
type Suggestion = Sentence & { start: string; defaultTime: boolean };

// TextRank over weighted Korean character-bigram overlap. Keep exact sentences and their source dates.
function rank(lines: Sentence[]) {
  const terms = lines.map(({ text }) => {
    const words = text.toLowerCase().match(/[가-힣a-z0-9]+/g) ?? [];
    const grams = new Set<string>();
    for (const word of words) {
      for (let i = 1; i < word.length; i++) grams.add(word.slice(i - 1, i + 1));
    }
    return grams;
  });
  const edges = terms.map((a, i) => terms.map((b, j) => {
    if (i === j || !a.size || !b.size) return 0;
    let overlap = 0;
    for (const term of a) if (b.has(term)) overlap++;
    return overlap / Math.sqrt(a.size * b.size);
  }));
  const totals = edges.map(row => row.reduce((a,b) => a + b, 0));
  // Input is newest first. Give recent sentences more weight in the restart distribution.
  const prior = lines.map((_, i) => 1 / (1 + i / 10));
  let scores = prior;
  for (let step = 0; step < 20; step++) {
    scores = edges.map((row, i) => 0.15 * prior[i] +
      0.85 * row.reduce((sum, w, j) => sum + (totals[j] ? w * scores[j] / totals[j] : 0), 0));
  }
  return lines.map((_, i) => i).sort((a,b) => scores[b] - scores[a])
    .slice(0, 3).sort((a,b) => a - b).map(i => lines[i]);
}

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

export function brief(notes: Note[], now: Date) {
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
    summary: rank([...lines.values()]),
    suggestions: [...suggestions.values()].sort((a,b) => a.start.localeCompare(b.start)).slice(0, 3),
  };
}
