import { useState } from "react";
import { api } from "./data";
import { Modal, useAction } from "./ui";

type ContactPicker = {
  select(
    properties: string[],
    options: { multiple: boolean },
  ): Promise<unknown>;
};

type ContactChoice = {
  name: string;
  phones: string[];
  phone: string;
  selected: boolean;
};

function mobileNumber(value: unknown) {
  if (typeof value !== "string" || value.length > 40) return null;
  const compact = value.trim().replace(/[\s().-]/g, "");
  const domestic = compact.replace(/^(?:\+82|0082|82)0?/, "0");
  return /^010\d{8}$/.test(domestic) ? domestic : null;
}

function choicesFrom(records: unknown[]) {
  const choices: ContactChoice[] = [];
  for (const record of records) {
    if (
      !record ||
      typeof record !== "object" ||
      !("name" in record) ||
      !("tel" in record)
    )
      continue;
    if (!Array.isArray(record.name) || !Array.isArray(record.tel)) continue;
    const name = record.name
      .find(
        (n): n is string =>
          typeof n === "string" &&
          n.trim().length > 0 &&
          n.trim().length <= 160,
      )
      ?.trim();
    const phones = [
      ...new Set(record.tel.map(mobileNumber).filter((n): n is string => !!n)),
    ];
    if (name && phones.length) {
      choices.push({
        name,
        phones,
        phone: phones[0],
        selected: choices.length < 200,
      });
    }
  }
  return choices;
}

const displayPhone = (phone: string) =>
  phone.replace(/^(010)(\d{4})(\d{4})$/, "$1-$2-$3");

export default function ContactImport({
  close,
  manual,
  done,
}: {
  close: () => void;
  manual: () => void;
  done: (notice: string) => void;
}) {
  const picker = (navigator as Navigator & { contacts?: ContactPicker })
    .contacts;
  const available =
    window.isSecureContext &&
    window.top === window &&
    typeof picker?.select === "function";
  const action = useAction();
  const [choices, setChoices] = useState<ContactChoice[]>([]);
  const [feedback, setFeedback] = useState("");
  const selected = choices.filter((row) => row.selected);

  function chooseContacts() {
    if (!available || !picker) return;
    void action.run(async () => {
      let records: unknown;
      try {
        records = await picker.select(["name", "tel"], { multiple: true });
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") {
          setFeedback("연락처 선택을 취소했습니다.");
          return;
        }
        throw new Error(
          "주소록을 열 수 없습니다. 연락처 선택을 지원하는 브라우저에서 이 페이지를 직접 열거나 연락처를 직접 입력하세요.",
        );
      }
      if (!Array.isArray(records))
        throw new Error("연락처를 읽을 수 없습니다. 다시 선택하세요.");
      if (!records.length) {
        setFeedback("선택한 연락처가 없습니다.");
        return;
      }
      const next = choicesFrom(records);
      const skipped = records.length - next.length;
      setChoices(next);
      setFeedback(
        skipped
          ? `연락처 ${skipped}개는 이름이나 국내 휴대전화 번호를 확인할 수 없어 제외했습니다.`
          : "",
      );
    });
  }

  function update(
    index: number,
    fields: Partial<Pick<ContactChoice, "selected" | "phone">>,
  ) {
    setChoices((rows) =>
      rows.map((row, i) => (i === index ? { ...row, ...fields } : row)),
    );
  }

  function save() {
    if (!selected.length || selected.length > 200) return;
    void action.run(async () => {
      const contacts = selected.map(({ name, phone }) => ({ name, phone }));
      const { added, skipped } = await api<{ added: number; skipped: number }>(
        "/api/customers/import",
        "POST",
        { contacts },
      );
      done(
        `고객 ${added}명을 추가했습니다.` +
          (skipped ? ` 중복 등으로 ${skipped}건을 건너뛰었습니다.` : ""),
      );
    });
  }

  return (
    <Modal
      title="연락처 가져오기"
      close={() => {
        if (!action.busy) close();
      }}
    >
      <div className="contact-import">
        {available ? (
          <>
            <p>
              휴대폰 주소록에서 고객을 선택하세요. 이름과 국내 휴대전화 번호를 확인한 뒤 저장할 수 있습니다.
            </p>
            <button
              className={choices.length ? "" : "primary"}
              disabled={action.busy}
              onClick={chooseContacts}
            >
              {choices.length ? "주소록에서 다시 선택" : "주소록에서 선택"}
            </button>
          </>
        ) : (
          <p>
            현재 브라우저에서 주소록을 열 수 없습니다. 고객 이름과 전화번호를
            직접 입력하세요.
          </p>
        )}
        {feedback && (
          <p className="muted" role="status">
            {feedback}
          </p>
        )}
        {choices.length > 0 && (
          <>
            <p className="muted">
              고객별로 번호를 하나씩 선택하세요. 한 번에 200명까지
              가져올 수 있습니다.
            </p>
            <ul className="import-choices">
              {choices.map((row, i) => (
                <li key={i}>
                  <label className="import-name">
                    <input
                      type="checkbox"
                      checked={row.selected}
                      disabled={
                        action.busy || (!row.selected && selected.length >= 200)
                      }
                      onChange={(e) =>
                        update(i, { selected: e.target.checked })
                      }
                    />
                    {row.name}
                  </label>
                  {row.phones.length > 1 ? (
                    <select
                      className="native-picker"
                      aria-label={row.name + " 고객의 전화번호 선택"}
                      value={row.phone}
                      disabled={!row.selected || action.busy}
                      onChange={(e) => update(i, { phone: e.target.value })}
                    >
                      {row.phones.map((p) => (
                        <option key={p} value={p}>
                          {displayPhone(p)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="import-phone">
                      {displayPhone(row.phone)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {action.error && <p role="alert">{action.error}</p>}
        <div className="actions">
          <button disabled={action.busy} onClick={manual}>
            직접 입력
          </button>
          {choices.length > 0 && (
            <button
              className="primary"
              disabled={action.busy || !selected.length}
              onClick={save}
            >
              {action.busy ? "처리 중…" : selected.length + "명 가져오기"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
