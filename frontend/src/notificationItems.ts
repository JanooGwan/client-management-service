export const categories = { all: "전체", event: "상담 일정", contract: "계약 만료", monthly: "월간 문자" };
export type Category = keyof typeof categories;
export type AlertItem = {
  id: string;
  key: string;
  title: string;
  dueAt: string;
  read: boolean;
} & (
  | { kind: "monthly"; state: "awaiting_approval" | "held" | "review" | "reminder"; month: string }
  | { kind: "event"; state: "upcoming" | "ongoing" | "past"; customerId: string; customerName: string }
  | { kind: "contract"; days: number; customerId: string; customerName: string }
);

export function target(item: AlertItem) {
  if (item.kind === "monthly") return "#monthly/" + item.month + "/" + item.id;
  return "#customer/" + item.customerId + "/" + item.kind + "/" + item.id;
}

export function alertState(item: AlertItem) {
  if (item.kind === "event") return { upcoming:"예정", ongoing:"진행 중", past:"지난 일정" }[item.state];
  if (item.kind === "contract") return item.days > 0 ? item.days + "일 전" :
    item.days === 0 ? "오늘 만료" : "만료일 " + -item.days + "일 지남";
  return { awaiting_approval:"문구 승인 대기", held:"발송 보류", review:"결과 확인 필요", reminder:"직접 발송 대기" }[item.state];
}

export function visibleItems(items: AlertItem[], category: Category, unread: boolean, now: number) {
  // Upcoming appointments and pending work first, then missed items, newest first.
  function order(item: AlertItem) {
    const delta = Date.parse(item.dueAt) - now;
    if (item.kind === "event" && item.state === "ongoing") return 0;
    if (item.kind === "contract" && item.days === 0) return 0;
    if (item.kind === "monthly" && item.state !== "awaiting_approval") return Math.abs(delta);
    return delta < 0 ? 1e13 - delta : delta;
  }
  return items.filter(item => (category === "all" || item.kind === category) && (!unread || !item.read))
    .sort((a,b) => Number(a.read) - Number(b.read) || order(a) - order(b) || a.key.localeCompare(b.key));
}
