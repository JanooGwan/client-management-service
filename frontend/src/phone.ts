export type PhoneParts = [string, string, string];

export const displayPhone = (phone: string) =>
  phone.replace(/^(010)(\d{4})(\d{4})$/, "$1-$2-$3");

export function splitPhone(value: string): PhoneParts | null {
  if (!value) return ["", "", ""];
  const digits = value.replace(/[\s()-]/g, "").replace(/^(?:\+82|0082)0?/, "0");
  const match = /^(02|0[13-9]\d)(\d{3,4})(\d{4})$/.exec(digits);
  if (!match || (match[1] === "010" && match[2].length !== 4)) return null;
  return [match[1], match[2], match[3]];
}

export function phoneValue(parts: PhoneParts, original: string) {
  // Preserve the stored representation when only other customer fields changed.
  const initial = splitPhone(original);
  if (initial && initial.every((part, i) => part === parts[i])) return original;
  return parts.filter(Boolean).join("-");
}
