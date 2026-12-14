import { useState } from "react";
import { api, useRead } from "./data";
import { displayPhone } from "./phone";
import { Modal, Pages, Status, useAction } from "./ui";

const consent = { opted_out: "수신 거부", unknown: "동의 미확인", consented: "수신 동의" };
type Candidate = {
  id: string; name: string; email: string | null; consent: keyof typeof consent;
  revision: string; notes: number; contracts: number;
};
type Match = { mobile: string; customers: Candidate[] };

function Pair({ match, done, reload, action }: {
  match: Match; done: (message: string) => void; reload: () => void; action: ReturnType<typeof useAction>;
}) {
  const [keep, setKeep] = useState<Candidate>();
  const [remove, setRemove] = useState<Candidate>();
  const [confirmed, confirm] = useState(false);
  function merge() {
    if (!keep || !remove || !confirmed) return;
    const version = ({ id, revision }: Candidate) => ({ id, revision });
    void action.run(async () => {
      await api("/api/customers/merge", "POST", { keep: version(keep), remove: version(remove) });
      done("고객 두 명의 기록을 합쳤어요.");
    });
  }
  return <>
    <strong>{displayPhone(match.mobile)} · {match.customers.length}명</strong>
    <p>가족이 번호를 같이 쓸 수도 있어요. 같은 사람일 때만 두 기록을 선택하세요.</p>
    <ul className="import-choices">
      {match.customers.map((c, i) => <li key={c.id}>
        <strong>{i + 1}. {c.name} · {consent[c.consent]}</strong>
        <span>{c.email || "이메일 없음"} · 상담 {c.notes}건 · 계약 {c.contracts}건</span>
        <div className="label-tools">
          <button aria-pressed={keep === c} disabled={action.busy} onClick={() => {
            setKeep(c); if (remove === c) setRemove(undefined); confirm(false);
          }}>남길 고객</button>
          <button aria-pressed={remove === c} disabled={action.busy} onClick={() => {
            setRemove(c); if (keep === c) setKeep(undefined); confirm(false);
          }}>합칠 고객</button>
        </div>
      </li>)}
    </ul>
    {keep && remove && <>
      <p>‘{remove.name}’의 상담·일정·할 일·계약·분류를 ‘{keep.name}’에게 옮겨요.
        이메일은 {keep.email || remove.email || "미등록"}으로 남아요.
        광고 수신 상태는 거부, 미확인, 동의 순으로 우선해요.</p>
      <label className="import-name"><input type="checkbox" checked={confirmed} disabled={action.busy}
        onChange={e => confirm(e.target.checked)} />두 기록은 같은 고객이에요. 합치면 되돌릴 수 없어요.</label>
      <button className="primary" disabled={action.busy || !confirmed} onClick={merge}>기록 합치기</button>
    </>}
    {action.error && <Status error={action.error} retry={reload} />}
  </>;
}

export function Duplicates({ version, done }: { version: number; done: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const action = useAction();
  const { data, error } = useRead<Match[]>("/api/customers/duplicates?limit=2&offset=" + page, version + attempt);
  const reload = () => { action.clearError(); setAttempt(n => n + 1); };
  const close = () => { if (!action.busy) { setOpen(false); setPage(0); action.clearError(); } };
  if (!open && !data?.length && !error) return null;
  return <>
    <button onClick={() => { reload(); setOpen(true); }}>중복 번호 확인</button>
    {open && <Modal title="중복 번호 확인" close={close}>
      <div className="contact-import">
        {!data ? <Status error={error} retry={reload} /> : data.length ?
          <Pair key={page} match={data[0]} done={message => { setOpen(false); setPage(0); done(message); }}
            action={action} reload={reload} /> : <p>이 페이지에 중복된 번호가 없어요.</p>}
        {!action.busy && <Pages page={page} more={!!data && data.length > 1}
          change={p => { action.clearError(); setPage(p); }} />}
      </div>
    </Modal>}
  </>;
}
