export type Entry = { name: string; phone: string; product: string; status: "active" | "cancelled" };

// Four single-line columns only. Reject extra fields before uploading (e.g. consultation notes).
function fields(line: string) {
  if (line.includes("\t")) return line.split("\t").map(s => s.trim());
  const values: string[] = [];
  const cell = /(?:"((?:[^"]|"")*)"|([^",]*)),/y;
  const source = line + ",";
  while (cell.lastIndex < source.length && values.length < 4) {
    const hit = cell.exec(source);
    if (!hit) return [];
    values.push((hit[1]?.replaceAll('""', '"') ?? hit[2]).trim());
  }
  return cell.lastIndex === source.length ? values : [];
}

export function parseRoster(text: string): Entry[] {
  const rows: Entry[] = [];
  for (const [i, line] of text.replace(/^\uFEFF/, "").split(/\r\n?|\n/).entries()) {
    if (!line.trim()) continue;
    const values = fields(line);
    const [name, phone, product, status] = values;
    if (!rows.length && values.join(",") === "이름,전화번호,상품,상태") continue;
    if (values.length !== 4 || !name || !phone || !product || name.length > 160 ||
        phone.length > 40 || product.length > 160 || !["유지", "해지"].includes(status))
      throw new Error(`${i+1}행을 확인하세요. 이름, 전화번호, 상품, 상태(유지 또는 해지) 네 칸이 필요합니다.`);
    rows.push({ name, phone, product, status: status === "유지" ? "active" : "cancelled" });
  }
  if (!rows.length || rows.length > 200) throw new Error("한 번에 1~200행을 입력하세요.");
  return rows;
}
