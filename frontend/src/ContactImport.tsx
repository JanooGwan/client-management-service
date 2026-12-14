import { useRef, useState } from "react";
import { ContactRound, FileSpreadsheet } from "lucide-react";
import { displayPhone } from "./phone";
import { api } from "./data";
import { Modal, useAction } from "./ui";
import { GroupSelect, type Label } from "./Labels";
import { choicesFrom, selectNew, sheetContacts, type ContactChoice } from "./contactRows";

type ContactPicker = {
  select(properties: string[], options: { multiple: boolean }): Promise<unknown>;
};

async function readFile(file: File) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 2 * 1024 * 1024) {
    throw new Error("2MB 이하의 .xlsx 파일을 선택하세요.");
  }
  const { readSheet } = await import("read-excel-file/browser");
  const rows = await readSheet(file, 1).catch(() => {
    throw new Error("엑셀 파일을 읽지 못했어요. 암호가 없는 .xlsx 파일인지 확인하세요.");
  });
  return sheetContacts(rows);
}

export default function ContactImport({ close, manual, done }: {
  close: () => void; manual: () => void; done: (notice: string) => void;
}) {
  const picker = (navigator as Navigator & { contacts?: ContactPicker }).contacts;
  const available = window.isSecureContext && window.top === window && typeof picker?.select === "function";
  const fileInput = useRef<HTMLInputElement>(null);
  const action = useAction();
  const [choices, setChoices] = useState<ContactChoice[]>([]);
  const [known, setKnown] = useState(new Set<string>());
  const [feedback, setFeedback] = useState("");
  const [group, setGroup] = useState<Label>();
  const [saved, setSaved] = useState(0);
  const selected = choices.filter(row => row.selected);
  const numbers = new Set(selected.map(row => row.phone));
  const counts = new Map<string, number>();
  for (const { phone } of choices) counts.set(phone, (counts.get(phone) || 0) + 1);
  const finish = () => { if (!action.busy) saved ? done(`고객 ${saved}명을 추가했어요.`) : close(); };

  async function preview(rows: ContactChoice[], notice: string) {
    const phones = [...new Set(rows.flatMap(row => row.phones))];
    if (phones.length > 1000 || rows.length > 1000) throw new Error("번호를 1,000개까지 선택해 주세요.");
    const existing = new Set(phones.length ? await api<string[]>("/api/customers/import/check", "POST", { phones }) : []);
    setKnown(existing);
    const next = rows.map(row => ({ ...row, phone: row.phones.find(p => !existing.has(p)) ?? row.phone }));
    setChoices(selectNew(next, existing));
    setFeedback(notice || (rows.length ? "" : "가져올 연락처가 없어요."));
  }

  function chooseContacts() {
    if (!available || !picker) return;
    void action.run(async () => {
      let records: unknown;
      try {
        records = await picker.select(["name", "tel"], { multiple: true });
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
        throw new Error("주소록을 열지 못했어요. 기기에서 연락처 선택을 허용했는지 확인하세요.");
      }
      if (!Array.isArray(records)) throw new Error("연락처를 읽지 못했어요.");
      if (!records.length) return;
      setChoices([]); setFeedback("");
      const next = choicesFrom(records);
      const skipped = records.length - next.length;
      await preview(next, skipped ? `이름이나 010 번호가 없는 연락처 ${skipped}건을 제외했어요.` : "");
    });
  }

  function update(index: number, phone: string, checked: boolean) {
    setChoices(rows => rows.map((row, i) => {
      if (i === index) return { ...row, phone, selected: checked && !known.has(phone) };
      // Switching a repeated number to a different row selects exactly one owner.
      if (checked && row.phone === phone) return { ...row, selected: false };
      return row;
    }));
  }

  function save() {
    if (!selected.length || selected.length > 200) return;
    void action.run(async () => {
      const contacts = selected.map(({ name, phone, email }) => ({ name, phone, email }));
      const { added, skipped } = await api<{ added: number; skipped: number }>(
        "/api/customers/import", "POST", { contacts, groupId: group?.id },
      );
      const message = `고객 ${saved + added}명을 추가했어요.` +
        (skipped ? ` 저장 중 중복된 ${skipped}건은 건너뛰었어요.` : "");
      const existing = new Set([...known, ...numbers]);
      const left = choices.filter(c => !c.selected && c.phones.some(p => !existing.has(p)));
      if (!left.length) return done(message);
      setSaved(saved + added);
      setKnown(existing);
      setChoices(left.map(row => ({
        ...row, phone: existing.has(row.phone) ? row.phones.find(p => !existing.has(p))! : row.phone,
      })));
      setFeedback(message + " 더 가져올 고객을 선택하세요.");
    });
  }

  return (
    <Modal title="연락처 가져오기" close={finish}>
      <div className="contact-import contact-preview">
        {!choices.length && <>
          <p>010 번호가 있는 고객을 가져와요. 엑셀 첫 행에는 ‘이름’, ‘전화번호’를 적고 필요하면 ‘이메일’을 추가하세요.</p>
          <small>첫 번째 시트 · 최대 1,000행 · 2MB</small>
          <small>선택하면 중복 확인을 위해 번호만 Meetly에 보내요. 이름과 이메일은 가져오기를 누를 때 전송해요.</small>
          <div className="label-tools">
            {available && <button disabled={action.busy} onClick={chooseContacts}>
              <ContactRound size={17} />주소록에서 선택
            </button>}
            <input hidden ref={fileInput} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={action.busy} onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                void action.run(async () => {
                  setChoices([]); setFeedback("");
                  const { choices: rows, invalid } = await readFile(file);
                  const note = invalid.length
                    ? `이름·번호·이메일을 확인할 수 없는 ${invalid.length}건 제외 (${invalid.slice(0, 8).join(", ")}행${invalid.length > 8 ? " 외" : ""})` : "";
                  await preview(rows, note);
                });
              }} />
            <button disabled={action.busy} onClick={() => fileInput.current?.click()}>
              <FileSpreadsheet size={17} />엑셀 파일 선택
            </button>
          </div>
          {!available && <small>휴대폰 주소록은 Meetly 앱이나 지원하는 모바일 브라우저에서 열 수 있어요.</small>}
        </>}
        {feedback && <p role="status">{feedback}</p>}
        {choices.length > 0 && <>
          <div className="label-tools">
            <strong>{choices.length}명 중 {selected.length}명 선택</strong>
            <button disabled={action.busy} onClick={() => {
              setChoices([]); setFeedback(""); action.clearError();
            }}>다시 선택</button>
          </div>
          <GroupSelect value={group} change={setGroup} disabled={action.busy} empty="그룹 지정 안 함" />
          <div className="label-tools">
            <strong>등록할 고객</strong>
            <button disabled={action.busy} onClick={() => setChoices(selected.length
              ? choices.map(row => ({ ...row, selected:false })) : selectNew(choices, known))}>
              {selected.length ? "선택 해제" : "신규 선택"}
            </button>
          </div>
          <small>중복 번호는 한 명만 선택해요. 기존 고객은 바뀌지 않아요.{choices.length > 200 && " 한 번에 200명씩 저장하세요."}</small>
          <ul className="import-choices">
            {choices.map((row, i) => (
              <li key={i}>
                <label className="import-name">
                  <input type="checkbox" checked={row.selected}
                    disabled={action.busy || known.has(row.phone) || (selected.length >= 200 && !numbers.has(row.phone))}
                    onChange={e => update(i, row.phone, e.target.checked)} />
                  {row.name}
                  {known.has(row.phone) ? " · 이미 등록" : counts.get(row.phone)! > 1 ? " · 중복 번호" : ""}
                </label>
                {row.phones.length > 1 ?
                  <select className="native-picker" aria-label={row.name + " 고객의 전화번호 선택"}
                    value={row.phone} disabled={action.busy} onChange={e => update(i, e.target.value, row.selected)}>
                    {row.phones.map(p => <option key={p} value={p}>{displayPhone(p)}</option>)}
                  </select> : <span className="import-phone">{displayPhone(row.phone)}</span>}
                {row.email && <small className="import-phone">{row.email}</small>}
              </li>
            ))}
          </ul>
        </>}
        {action.error && <p role="alert">{action.error}</p>}
        <div className="actions">
          {choices.length ? <button disabled={action.busy} onClick={finish}>{saved ? "완료" : "취소"}</button>
            : <button disabled={action.busy} onClick={saved ? finish : manual}>{saved ? "완료" : "직접 입력"}</button>}
          {(choices.length > 0 || action.busy) && <button className="primary"
            disabled={action.busy || !selected.length} onClick={save}>
            {action.busy ? "처리 중…" : selected.length + "명 가져오기"}
          </button>}
        </div>
      </div>
    </Modal>
  );
}
