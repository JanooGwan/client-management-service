import { useId, useRef, useState } from "react";
import { BookMarked, UserRoundPlus } from "lucide-react";
import { api, useRead } from "./data";
import { Status, useAction } from "./ui";

const limit = 1000;
const placeholder = "{고객명}";
const path = "/api/messaging/templates";
type Purpose = "notice" | "promotion";
type Template = { id: string; name: string; body: string };
type Draft = { value: string; onChange: (value: string) => void; purpose: Purpose };

export function MessageExample({ text }: { text: string }) {
  if (!text.includes(placeholder)) return <>{text}</>;
  return <>
    <small className="example-name">예시 · 가상 고객 김가온</small>
    {text.replaceAll(placeholder, "김가온")}
  </>;
}

function Templates({ value, onChange, purpose, close }: Draft & { close: () => void }) {
  const [version, setVersion] = useState(0);
  const [selected, select] = useState("");
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState<"update" | "delete" | null>(null);
  const [notice, setNotice] = useState("");
  const { run, busy, error, clearError } = useAction();
  const { data, error: loadError } = useRead<Template[]>(path + "?purpose=" + purpose, version);
  const item = data?.find(t => t.id === selected);
  const reload = () => setVersion(n => n + 1);

  async function save() {
    if (confirm && item) {
      const remove = confirm === "delete";
      await api(path + "/" + item.id, remove ? "DELETE" : "PUT", remove ? undefined : { purpose, body: value });
      setNotice(remove ? "저장한 문구를 삭제했어요." : "문구를 수정했어요.");
      if (remove) select("");
    } else {
      const saved = await api<Template>(path, "POST", { name: name.trim(), purpose, body: value });
      select(saved.id);
      setName("");
      setNotice("문구를 저장했어요.");
    }
    setConfirm(null);
    reload();
  }
  return <fieldset className="saved-phrases" disabled={busy}>
    <legend>{purpose === "notice" ? "계약 안내" : "광고·사은품"} 템플릿</legend>
    {!data ? <Status error={loadError} retry={reload} /> : <>
      {data.length > 0 && <label>저장한 문구
        <select value={selected} onChange={event => {
          select(event.target.value); setNotice(""); setConfirm(null); clearError();
        }}>
          <option value="">새 문구로 저장</option>
          {data.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>}
      {item && <p className="phrase-text">{item.body}</p>}
      {item && confirm ? <>
        <p>‘{item.name}’ 문구를 {confirm === "delete" ? "삭제할까요?" : "현재 작성한 내용으로 바꿀까요?"}</p>
        <div className="row-actions">
          <button type="button" onClick={() => setConfirm(null)}>취소</button>
          <button type="button" className="primary" onClick={() => void run(save)}
            disabled={confirm === "update" && !value.trim()}>{confirm === "delete" ? "삭제 확인" : "수정 확인"}</button>
        </div>
      </> : item ? <div className="row-actions">
        <button type="button" className="primary" onClick={() => { onChange(item.body); close(); }}>
          {value && value !== item.body ? "이 문구로 교체" : "불러오기"}
        </button>
        <button type="button" disabled={!value.trim() || value.trim() === item.body}
          onClick={() => setConfirm("update")}>현재 내용으로 수정</button>
        <button type="button" onClick={() => setConfirm("delete")}>삭제</button>
      </div> : <>
        <label>템플릿 이름
          <input value={name} maxLength={50} placeholder="예: 매월 계약 안내"
            onChange={e => setName(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
            }} />
        </label>
        <small>문자 내용과 이름을 입력한 뒤 저장하세요. 고객 이름은 ‘고객명 넣기’를 이용하세요.</small>
        <button type="button" onClick={() => void run(save)} disabled={!value.trim() || !name.trim()}>현재 문구 저장</button>
      </>}
    </>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </fieldset>;
}

export default function MessageField({
  label, value, onChange, disabled, autoFocus, purpose,
}: Draft & { label: string; disabled?: boolean; autoFocus?: boolean }) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);
  const [overflow, setOverflow] = useState(false);
  function insert() {
    const area = field.current!;
    const start = area.selectionStart;
    const next = value.slice(0, start) + placeholder + value.slice(area.selectionEnd);
    if (next.length > limit) { setOverflow(true); return; }
    onChange(next);
    setOverflow(false);
    area.focus();
    requestAnimationFrame(() => area.setSelectionRange(start + placeholder.length, start + placeholder.length));
  }
  return (
    <div className="message-field">
      <div className="message-field-heading">
        <label htmlFor={id}>{label}</label>
        <span id={id + "-length"}>{value.length} / {limit.toLocaleString("ko-KR")}자</span>
      </div>
      <textarea
        id={id}
        ref={field}
        aria-describedby={id + "-length"}
        placeholder="고객에게 보낼 내용을 입력하세요"
        value={value}
        onChange={event => { onChange(event.target.value); setOverflow(false); }}
        maxLength={limit}
        rows={5}
        required
        disabled={disabled}
        autoFocus={autoFocus}
      />
      <div className="phrase-tools">
        <button type="button" disabled={disabled} onClick={insert}>
          <UserRoundPlus size={16} /> 고객명 넣기
        </button>
        <button type="button" disabled={disabled} aria-expanded={open} onClick={() => setOpen(!open)}>
          <BookMarked size={16} /> {open ? "템플릿 닫기" : "템플릿"}
        </button>
      </div>
      {overflow && <p role="alert">고객명을 넣을 공간이 부족해요. 문구를 줄여 주세요.</p>}
      {value.includes(placeholder) && <div className="phrase-example">
        <div className="phrase-text"><MessageExample text={value} /></div>
        <small>한 번호에 이름이 여럿이면 ‘고객’으로 표시해요. 이름을 넣은 뒤에도 1,000자 이내여야 해요.</small>
      </div>}
      {open && !disabled && <Templates key={purpose} purpose={purpose} value={value} onChange={onChange} close={() => setOpen(false)} />}
    </div>
  );
}
