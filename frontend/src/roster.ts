export type Entry = { name: string; phone: string; product: string; status: "active" | "cancelled" };

const statuses = new Map<string, Entry["status"]>([["유지", "active"], ["해지", "cancelled"]]);
const size = "한 번에 1~200행을 입력하세요.";

// Excel pastes use tabs. CSV allows doubled quotes and embedded commas, never multiline cells.
function fields(line: string) {
  const tsv = line.includes("\t");
  if (tsv || !line.includes('"')) return line.split(tsv ? "\t" : ",").map(value => value.trim());
  const values: string[] = [];
  const cell = /(?:"([^"]*(?:""[^"]*)*)"|([^",]*))(,|$)/y;
  for (let next = ","; next; ) {
    const match = cell.exec(line);
    if (!match) return [];
    values.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim());
    next = match[3];
  }
  return values;
}

export function parseRoster(text: string): Entry[] {
  const rows: Entry[] = [];
  for (const [i, line] of text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/).entries()) {
    if (!line.trim()) continue;
    const values = fields(line);
    if (!rows.length && values.join("\t") === "이름\t전화번호\t상품\t상태") continue;
    const [name, phone, product, state] = values;
    const status = statuses.get(state);
    if (values.length !== 4 || !name || !phone || !product || !status ||
        name.length > 160 || phone.length > 40 || product.length > 160)
      throw new Error(`${i + 1}행을 확인하세요. 이름, 전화번호, 상품, 상태(유지 또는 해지) 네 칸이 필요합니다.`);
    if (rows.length === 200) throw new Error(size);
    rows.push({ name, phone, product, status });
  }
  if (!rows.length) throw new Error(size);
  return rows;
}
