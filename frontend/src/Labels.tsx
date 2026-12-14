import { useState } from "react";
import { Pencil, Tags, Trash2 } from "lucide-react";
import { api, type Customer, LIMIT, paged, useRead } from "./data";
import { Modal, Pages, SearchBox, Status, useAction } from "./ui";
import { displayPhone } from "./phone";

export type Label = { id: string; name: string; kind: "group" | "tag"; count: number };
const titles = { group: "그룹", tag: "태그" };

export function GroupSelect({ value, change, disabled, empty = "전체 고객" }: {
  value?: Label; change: (group?: Label) => void; disabled: boolean; empty?: string;
}) {
  const [retry, setRetry] = useState(0);
  const { data, error } = useRead<Label[]>("/api/labels", retry);
  const groups = data?.filter(label => label.kind === "group");
  if (error) return <Status error={error} retry={() => setRetry(n => n + 1)} />;
  return <label>고객 그룹
    <select className="native-picker" value={value?.id || ""} disabled={disabled || !groups}
      onChange={e => change(groups?.find(g => g.id === e.target.value))}>
      <option value="">{empty}</option>
      {value && !groups?.some(g => g.id === value.id) && <option value={value.id}>{value.name}</option>}
      {groups?.map(group => <option key={group.id} value={group.id}>{group.name} · {group.count}명</option>)}
    </select>
  </label>;
}

function membership(label: Label, ids: string[], add: boolean) {
  return api("/api/labels/" + label.id + "/members", "PUT", { ids, add });
}

type Bulk = { label: Label; add: boolean };
function Members({ label, add, cancel, save, busy }: Bulk & {
  cancel: () => void; save: (ids: string[]) => void; busy: boolean;
}) {
  const [q, search] = useState("");
  const [page, setPage] = useState(0);
  const [ids, setIds] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);
  const params = new URLSearchParams({ q });
  if (!add) params.set(label.kind + "Id", label.id);
  const { data, error } = useRead<Customer[]>(paged("/api/customers?" + params, page), retry);
  return <>
    <strong>{label.name} · {add ? "추가할 고객" : "분류에서 뺄 고객"} 선택</strong>
    <SearchBox value={q} change={value => { search(value); setPage(0); }} />
    {!data ? <Status error={error} retry={() => setRetry(n => n + 1)} /> :
      !data.length ? <p>해당 고객이 없어요.</p> :
      <ul className="import-choices">
        {data.slice(0, LIMIT).map(c => <li key={c.id}>
          <label className="import-name">
            <input type="checkbox" checked={ids.includes(c.id)} disabled={busy || (ids.length >= 200 && !ids.includes(c.id))}
              onChange={e => setIds(e.target.checked ? [...ids, c.id] : ids.filter(id => id !== c.id))} />
            {c.name} {c.phone && displayPhone(c.phone)}
          </label>
        </li>)}
      </ul>}
    <Pages page={page} more={!!data && data.length > LIMIT} change={setPage} />
    <small>{add ? "이미 속한 고객은 그대로 둬요." : "고객과 상담 기록은 그대로 남아요."} 한 번에 200명까지 선택할 수 있어요.</small>
    <div className="actions">
      <button disabled={busy} onClick={cancel}>뒤로</button>
      <button className="primary" disabled={busy || !ids.length} onClick={() => save(ids)}>{ids.length}명 {add ? "추가" : "빼기"}</button>
    </div>
  </>;
}

export function LabelManager({ customerId, changed }: {
  customerId?: string; changed?: (deletedId?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [kind, setKind] = useState<Label["kind"]>("group");
  const [name, setName] = useState("");
  const [edit, setEdit] = useState<Label>();
  const [bulk, setBulk] = useState<Bulk>();
  const [remove, setRemove] = useState<Label>();
  const action = useAction();
  const labels = useRead<Label[]>(open || customerId ? "/api/labels" : null, retry);
  const assigned = useRead<string[]>(customerId ? "/api/customers/" + customerId + "/labels" : null, retry);
  const members = labels.data?.filter(l => assigned.data?.includes(l.id));
  const reset = () => {
    setName(""); setEdit(undefined); setBulk(undefined); setRemove(undefined); action.clearError();
  };
  const refresh = () => setRetry(n => n + 1);
  const update = (work: () => Promise<unknown>, deletedId?: string) => action.run(async () => {
    await work();
    reset();
    refresh();
    changed?.(deletedId);
  });
  return <>
    <button onClick={() => { refresh(); setOpen(true); }}><Tags size={16} />그룹·태그</button>
    {members?.map(l => <span key={l.id}>{l.kind === "tag" ? "#" : ""}{l.name}</span>)}
    {open && <Modal title="그룹·태그" close={() => { if (!action.busy) { reset(); setOpen(false); } }}>
      <div className="contact-import">
        {bulk ? <Members {...bulk} busy={action.busy} cancel={reset}
          save={ids => update(() => membership(bulk.label, ids, bulk.add))} /> :
        remove ? <>
          <p>‘{remove.name}’ {titles[remove.kind]}를 삭제할까요? 고객 {remove.count}명의 분류만 해제되고 고객 정보는 남아요.</p>
          <div className="actions">
            <button disabled={action.busy} onClick={reset}>취소</button>
            <button disabled={action.busy} onClick={() => update(() => api("/api/labels/" + remove.id, "DELETE"), remove.id)}>삭제</button>
          </div>
        </> : <>
          <div className="label-tools">
            {(["group", "tag"] as const).map(k => <button key={k} disabled={action.busy} aria-pressed={k === kind}
              onClick={() => { reset(); setKind(k); }}>{titles[k]}</button>)}
          </div>
          <small>{kind === "group" ? "그룹을 만들면 단체 문자를 보낼 때 선택할 수 있어요." : "태그를 붙이면 고객 수첩에서 조건별로 찾을 수 있어요."}</small>
          <form className="label-tools" onSubmit={e => {
            e.preventDefault();
            void update(async () => {
              if (edit) return api("/api/labels/" + edit.id, "PATCH", { name });
              await api("/api/labels", "POST", { kind, name });
            });
          }}>
            <input aria-label={titles[kind] + " 이름"} placeholder={titles[kind] + " 이름"} maxLength={40}
              value={name} disabled={action.busy} onChange={e => setName(e.target.value)} />
            {edit && <button type="button" disabled={action.busy} onClick={reset}>취소</button>}
            <button className="primary" disabled={action.busy || !name.trim()}>{edit ? "저장" : "만들기"}</button>
          </form>
          {(!labels.data || (customerId && !assigned.data)) ?
            <Status error={labels.error || assigned.error} retry={refresh} /> :
            <ul className="import-choices">
              {labels.data.filter(l => l.kind === kind).map(l => <li key={l.id}>
                <div className="label-tools">
                  {customerId ? <label className="import-name">
                    <input type="checkbox" checked={assigned.data?.includes(l.id) ?? false} disabled={action.busy || !!edit}
                      onChange={e => { const add = e.target.checked; void update(() => membership(l, [customerId], add)); }} />
                    {l.name}
                  </label> : <strong>{l.name} · {l.count}명</strong>}
                  {!customerId && <>
                    <button className="icon" aria-label={l.name + " 이름 수정"} disabled={action.busy}
                      onClick={() => { reset(); setEdit(l); setName(l.name); }}><Pencil size={16} /></button>
                    <button className="icon" aria-label={l.name + " 삭제"} disabled={action.busy}
                      onClick={() => { reset(); setRemove(l); }}><Trash2 size={16} /></button>
                  </>}
                </div>
                {!customerId && <div className="label-tools">
                  <button disabled={action.busy} onClick={() => { reset(); setBulk({ label:l, add:true }); }}>고객 추가</button>
                  <button disabled={action.busy || !l.count} onClick={() => { reset(); setBulk({ label:l, add:false }); }}>고객 빼기</button>
                </div>}
              </li>)}
            </ul>}
          {customerId && <small>체크하면 바로 이 고객에게 적용돼요.</small>}
        </>}
        {action.error && <p role="alert">{action.error}</p>}
      </div>
    </Modal>}
  </>;
}
