import { Fragment, useRef, useState } from "react";
import { phoneValue, splitPhone, type PhoneParts } from "./phone";

const labels = ["앞자리", "가운데 자리", "끝자리"];

export default function PhoneField({ initial }: { initial: string }) {
  const [parts, setParts] = useState(() => splitPhone(initial));
  const [single, setSingle] = useState(initial);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const value = parts ? phoneValue(parts, initial) : single;

  if (!parts) {
    return (
      <label>전화번호
        <input name="phone" type="tel" maxLength={40} value={single}
          onChange={e => {
            const next = e.target.value;
            setSingle(next);
            if (!next) {
              setParts(["", "", ""]);
              requestAnimationFrame(() => inputs.current[0]?.focus());
            }
          }} />
      </label>
    );
  }

  function fillNumber(text: string) {
    const next = splitPhone(text);
    if (next) {
      setParts(next);
      inputs.current[2]?.focus();
    } else if (text.length <= 40 && /^\+?[0-9() -]+$/.test(text) && text.replace(/\D/g, "").length >= 8) {
      setSingle(text);
      setParts(null);
    }
  }

  const lengths = [parts[0] === "02" ? 2 : 3, 4, 4];
  return (
    <fieldset className="phone-field">
      <legend>전화번호</legend>
      <input type="hidden" name="phone" value={value} />
      <div className="phone-parts">
        {parts.map((part, i) => (
          <Fragment key={i}>
            {i > 0 && <span aria-hidden="true">-</span>}
            <input
              ref={element => { inputs.current[i] = element; }}
              type="tel"
              inputMode="numeric"
              aria-label={"전화번호 " + labels[i]}
              placeholder={"_".repeat(lengths[i])}
              value={part}
              required={!!value}
              maxLength={lengths[i]}
              pattern={i === 1 && parts[0] !== "010" ? "[0-9]{3,4}" : "[0-9]{" + lengths[i] + "}"}
              onChange={e => {
                const digits = e.target.value.replace(/\D/g, "");
                if (digits.length > 4) return fillNumber(e.target.value);
                const next: PhoneParts = [...parts];
                next[i] = digits.slice(0, lengths[i]);
                setParts(next);
                if (next[i].length > part.length && (next[i].length === lengths[i] || (i === 0 && next[i] === "02"))) {
                  const following = inputs.current[i + 1];
                  following?.focus();
                  following?.select();
                }
              }}
              onKeyDown={e => {
                if (e.key === "Backspace" && !part && i > 0) {
                  e.preventDefault();
                  const previous = inputs.current[i - 1]!;
                  previous.focus();
                  previous.setSelectionRange(previous.value.length, previous.value.length);
                }
              }}
              onPaste={e => {
                const text = e.clipboardData.getData("text").trim();
                if (text.length <= lengths[i]) return;
                e.preventDefault();
                fillNumber(text);
              }}
            />
          </Fragment>
        ))}
      </div>
    </fieldset>
  );
}
