import { parse_roster } from "../generated/meetly.js";

export type Entry = { name: string; phone: string; product: string; status: "active" | "cancelled" };

export function parseRoster(text: string): Entry[] {
  // Rust returns groups of four validated fields. Tabs always separate fields, even in CSV.
  const fields = parse_roster(text).split("\t");
  const rows: Entry[] = [];
  for (let i = 0; i < fields.length; i += 4) {
    const status = fields[i + 3];
    if (status !== "active" && status !== "cancelled") throw new Error("계약 상태를 확인하세요.");
    rows.push({ name: fields[i], phone: fields[i + 1], product: fields[i + 2], status });
  }
  return rows;
}
