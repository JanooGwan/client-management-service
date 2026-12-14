export type ContactChoice = {
  name: string;
  email?: string;
  phones: string[];
  phone: string;
  selected: boolean;
};

function mobileNumber(value: unknown) {
  if (typeof value === "number" && /^10\d{8}$/.test(String(value))) return "0" + value;
  if (typeof value !== "string" || value.length > 40) return null;
  const compact = value.trim().replace(/[\s().-]/g, "");
  const domestic = compact.replace(/^(?:\+82|0082|82)0?/, "0");
  return /^010\d{8}$/.test(domestic) ? domestic : null;
}

function validName(n: unknown): n is string {
  return typeof n === "string" && n.trim().length > 0 && n.trim().length <= 160;
}

export function choicesFrom(records: unknown[]) {
  const choices: ContactChoice[] = [];
  for (const record of records) {
    if (!record || typeof record !== "object" || !("name" in record) || !("tel" in record)) continue;
    if (!Array.isArray(record.name) || !Array.isArray(record.tel)) continue;
    const name = record.name.find(validName)?.trim();
    const phones = [...new Set(record.tel.map(mobileNumber).filter((n): n is string => !!n))];
    if (name && phones.length) choices.push({ name, phones, phone: phones[0], selected: false });
  }
  return choices;
}

// Match the API's validation before sending a batch, so one malformed cell cannot block valid rows.
const emailPattern = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
export function sheetContacts([header, ...rows]: unknown[][]) {
  const columns = header?.map(value => String(value).replace(/\s/g, "")) ?? [];
  const nameIndex = columns.findIndex(c => ["이름", "고객명", "고객이름"].includes(c));
  const phoneIndex = columns.findIndex(c => ["전화번호", "휴대폰", "휴대전화", "휴대폰번호", "연락처"].includes(c));
  const emailIndex = columns.indexOf("이메일");
  if (nameIndex < 0 || phoneIndex < 0) throw new Error("첫 행에 이름과 전화번호 열을 넣어 주세요.");
  if (rows.length > 1000) throw new Error("한 파일에 고객을 1,000명까지 넣을 수 있어요.");
  const choices: ContactChoice[] = [];
  const invalid: number[] = [];
  rows.forEach((row, i) => {
    const name = row[nameIndex];
    const phone = mobileNumber(row[phoneIndex]);
    const email = String(row[emailIndex] ?? "").trim() || undefined;
    if (!validName(name) || !phone || (email && (email.length > 254 || !emailPattern.test(email)))) {
      invalid.push(i + 2);
    } else {
      choices.push({ name: name.trim(), phone, email, phones: [phone], selected: false });
    }
  });
  return { choices, invalid };
}

export function selectNew(rows: ContactChoice[], known: Set<string>) {
  const used = new Set(known);
  let count = 0;
  return rows.map(row => {
    const selected = count < 200 && !used.has(row.phone);
    if (selected) { used.add(row.phone); count++; }
    return { ...row, selected };
  });
}
