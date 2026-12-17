import { displayPhone } from "./phone";
import { useRef, useState } from "react";
import { FileCheck2, Upload } from "lucide-react";
import { api } from "./data";
import { loadCore } from "./core";
import { type Entry, parseRoster } from "./roster";
import { Modal, useAction } from "./ui";

type Result = {
  action: "new" | "add" | "change" | "blocked" | "same";
  reason?: string;
  previous?: Entry["status"];
};
type Comparison = { revision: string; results: Result[]; rows: Entry[] };
const path = "/api/customers/reconcile";
const states = { active: "유지", cancelled: "해지" };
const labels = { new: "고객·계약 추가", add: "계약 추가", change: "상태 변경", blocked: "제외", same: "일치" };

export default function Reconcile({ close, done }: { close: () => void; done: (notice: string) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [text, setText] = useState("");
  const [diff, setDiff] = useState<Comparison>();
  const [selected, select] = useState<number[]>([]);
  const action = useAction();
  const compare = () => action.run(async () => {
    await loadCore();
    const rows = parseRoster(text);
    const result = await api<Omit<Comparison, "rows">>(path, "POST", { rows });
    setDiff({ rows, ...result });
    select([]);
  });
  const save = () => action.run(async () => {
    if (!diff) return;
    const result = await api<{ added: number; contracts: number; updated: number }>(path, "POST", {
      rows: diff.rows, revision: diff.revision, selected,
    });
    done(`고객 ${result.added}명 추가 · 계약 ${result.contracts}건 추가 · 상태 ${result.updated}건 변경`);
  });
  const choices = diff?.results.flatMap((r, i) => ["new", "add", "change"].includes(r.action) ? [i] : []) ?? [];

  return (
    <Modal guard title="계약 명단 대조" close={() => { if (!action.busy) close(); }}>
      <div className="contact-import roster">
        {!diff ? (
          <>
            <p>엑셀에서 아래 네 열을 복사해 붙여 넣거나 CSV 파일을 불러오세요. 한 번에 200행까지 대조할 수 있어요.</p>
            <label>이름, 전화번호, 상품, 상태 (유지 또는 해지)
              <textarea
                rows={5}
                placeholder={"가상 A,01000001111,예시 상품,유지\n가상 B,01000001112,예시 상품,해지"}
                value={text}
                disabled={action.busy}
                onChange={e => {
                  setText(e.target.value);
                  setFileName("");
                  action.clearError();
                }}
              />
            </label>
            <div className="roster-file">
              <input
                ref={picker}
                hidden
                type="file"
                accept=".csv,.tsv,.txt"
                disabled={action.busy}
                onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void action.run(async () => {
                    setText("");
                    setFileName("");
                    if (file.size > 384 * 1024) throw new Error("384KB 이하의 파일을 선택하세요.");
                    const content = await file.text();
                    if (content.includes("�")) throw new Error("UTF-8 형식으로 다시 저장해 주세요.");
                    setText(content);
                    setFileName(file.name);
                  });
                }}
              />
              <button type="button" disabled={action.busy} onClick={() => picker.current?.click()}>
                <Upload size={17} aria-hidden="true" /> CSV 파일 선택
              </button>
              <span role="status">
                {fileName ? (
                  <>
                    <FileCheck2 size={17} aria-hidden="true" />
                    <span title={fileName}>{fileName}</span>
                  </>
                ) : "UTF-8 · 최대 384KB"}
              </span>
            </div>
            {action.error && <p role="alert">{action.error}</p>}
            <p className="roster-help">명단을 대조하면 위 네 열을 Meetly로 보내요. 다음 화면에서 저장할 항목을 고르세요.</p>
            <button className="primary" disabled={action.busy || !text.trim()} onClick={compare}>명단 대조하기</button>
          </>
        ) : (
          <>
            <p>명단에 없는 계약과 기존 수신 동의는 그대로예요. 새 고객의 광고 수신 동의는 미확인으로 등록해요.</p>
            <strong>전체 {diff.rows.length}건 · 반영 가능 {choices.length}건</strong>
            {choices.length > 0 && <button disabled={action.busy} onClick={() => select(selected.length === choices.length ? [] : choices)}>
              {selected.length === choices.length ? "선택 해제" : "반영 가능 항목 전체 선택"}
            </button>}
            <ul className="import-choices">
              {diff.rows.map((r, i) => {
                const result = diff.results[i];
                return (
                  <li key={i}>
                    <label className="import-name">
                      <input type="checkbox" checked={selected.includes(i)} disabled={!choices.includes(i) || action.busy}
                        onChange={e => select(e.target.checked ? [...selected, i] : selected.filter(n => n !== i))} />
                      <strong>{r.name} · {displayPhone(r.phone)}</strong>
                    </label>
                    <span>{r.product} · {labels[result.action]} · {result.action === "change" && states[result.previous!] + " → "}{states[r.status]}</span>
                    {result.reason && <small>{result.reason}</small>}
                  </li>
                );
              })}
            </ul>
            <div className="actions">
              <button disabled={action.busy} onClick={() => { setDiff(undefined); action.clearError(); }}>명단 수정</button>
              <button className="primary" disabled={action.busy || !selected.length} onClick={save}>{selected.length}건 반영</button>
            </div>
          </>
        )}
        {diff && action.error && <p role="alert">{action.error}</p>}
      </div>
    </Modal>
  );
}
