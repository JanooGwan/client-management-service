import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { api, ApiError, dateTime, useRead, type Customer } from "./data";
import { Modal, Status, useAction } from "./ui";

const consentLabels = {
  unknown: "미확인",
  consented: "수신 동의",
  opted_out: "수신 거부",
};
type ConsentStatus = keyof typeof consentLabels;
type Consent = {
  status: ConsentStatus;
  method: string | null;
  confirmed_at: string | null;
};
type Contract = { id: string; product: string; expiresOn: string | null; status: "active" | "cancelled" };
type CustomerSettings = { version: string; blocked: boolean; consent: Consent; contracts: Contract[] };
type Editor =
  | { kind: "consent"; phone: string | null; version: string }
  | { kind: "product" }
  | { kind: "expiry"; contract: Contract }
  | { kind: "status"; contract: Contract };

function SettingsEditor({
  editor,
  consent,
  base,
  close,
  done,
  customerChanged,
}: {
  editor: Editor;
  consent: Consent;
  base: string;
  close: () => void;
  done: () => void;
  customerChanged: () => void;
}) {
  const action = useAction();
  const [newId] = useState(() => crypto.randomUUID());
  const [status, setStatus] = useState(consent.status);
  const [method, setMethod] = useState(consent.method ?? "");
  const [product, setProduct] = useState("");
  const [expiry, setExpiry] = useState(editor.kind === "expiry" ? editor.contract.expiresOn ?? "" : "");
  const title =
    editor.kind === "consent"
      ? "광고성 문자 수신 동의 기록"
      : editor.kind === "product"
        ? "계약 추가"
        : editor.kind === "expiry" ? "계약 만료일 변경"
        : editor.contract.status === "active"
          ? "해지로 변경"
          : "유지로 변경";
  return (
    <Modal
      guard
      title={title}
      close={() => {
        if (!action.busy) close();
      }}
    >
      <form
        className="customer-settings-form"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            if (editor.kind === "product") {
              await api(base + "/contracts?id=" + newId, "POST", {
                product: product.trim(), expiresOn: expiry || null,
              });
            } else if (editor.kind === "expiry") {
              await api(base + "/contracts/" + editor.contract.id, "PATCH", { expiresOn: expiry || null });
            } else if (editor.kind === "consent") {
              try {
                await api(base + "/consent?version=" + editor.version, "PUT", {
                  status,
                  method: status === "unknown" ? null : method.trim(),
                  expectedPhone: editor.phone,
                });
              } catch (error) {
                if (error instanceof ApiError && error.status === 409) {
                  customerChanged();
                  return;
                }
                throw error;
              }
            } else {
              await api(base + "/contracts/" + editor.contract.id, "PATCH", {
                status:
                  editor.contract.status === "active" ? "cancelled" : "active",
              });
            }
            done();
          });
        }}
      >
        {editor.kind === "consent" ? (
          <>
            <p>
              확인 대상 전화번호 ·{" "}
              <strong>{editor.phone || "등록된 전화번호 없음"}</strong>
            </p>
            <label>
              광고성 문자 수신 상태
              <select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as ConsentStatus);
                  setMethod("");
                }}
              >
                {Object.entries(consentLabels).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
            {status !== "unknown" && (
              <label>
                확인 방법
                <input
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  placeholder="예: 서면 신청서"
                  maxLength={120}
                  required
                />
              </label>
            )}
            <p className="muted">
              {status === "unknown"
                ? "미확인으로 저장하면 확인 방법과 일시가 지워집니다."
                : "수신 상태나 확인 방법을 바꾸면 저장한 시각을 확인 일시로 기록합니다."}
            </p>
          </>
        ) : editor.kind === "product" || editor.kind === "expiry" ? (
          <>
          {editor.kind === "product" ? <label>
            계약 상품명
            <input
              value={product}
              onChange={(e) => setProduct(e.target.value)}
              maxLength={160}
              required
              autoFocus
            />
          </label> : <strong>{editor.contract.product}</strong>}
          <label>계약 만료일 (선택)
            <input type="date" max="9999-12-31" value={expiry} onChange={e => setExpiry(e.target.value)} />
          </label>
          {expiry && <button type="button" onClick={() => setExpiry("")}>날짜 지우기</button>}
          <p className="muted">유지 중인 계약은 만료 30일 전부터 알림 센터에 표시돼요. 만료일이 지나도 해지로 바뀌지 않아요.</p>
          </>
        ) : (
          <p>
            <strong>{editor.contract.product}</strong> 계약 상태를{" "}
            {editor.contract.status === "active" ? "해지" : "유지"}로 바꿀까요?
          </p>
        )}
        {action.error && <p role="alert">{action.error}</p>}
        <div className="actions">
          <button type="button" disabled={action.busy} onClick={close}>
            취소
          </button>
          <button
            className="primary"
            disabled={
              action.busy ||
              (editor.kind === "product" && !product.trim()) ||
              (editor.kind === "consent" &&
                status !== "unknown" &&
                !method.trim())
            }
          >
            {action.busy
              ? "저장 중…"
              : editor.kind === "status"
                ? title
                : "저장"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default function CustomerMessaging({
  focusId,
  customer,
  notify,
  refreshCustomer,
}: {
  focusId?: string;
  customer: Customer;
  notify: (message: string) => void;
  refreshCustomer: () => void;
}) {
  const [version, setVersion] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const base = "/api/customers/" + encodeURIComponent(customer.id);
  const { data, error } = useRead<CustomerSettings>(
    base + "/messaging",
    version,
  );
  if (!data)
    return <Status error={error} retry={() => setVersion((v) => v + 1)} />;
  return (
    <div className="customer-settings">
      <section aria-labelledby="contract-heading">
        <div className="section-head">
          <h2 id="contract-heading">계약 상품</h2>
          <button onClick={() => setEditor({ kind: "product" })}>
            <Plus size={16} />
            계약 추가
          </button>
        </div>
        {data.contracts.length ? (
          [...data.contracts].sort((a,b) => Number(b.id === focusId) - Number(a.id === focusId)).map((contract) => (
            <div className="contract-row" data-highlight={contract.id === focusId || undefined} key={contract.id}>
              <div className="contract-description">
                <strong>{contract.product}</strong>
                {contract.expiresOn && <time dateTime={contract.expiresOn}>{contract.expiresOn} 만료</time>}
              </div>
              <span className="contract-status">
                {contract.status === "active" ? "유지" : "해지"}
              </span>
              <div className="contract-commands">
                <button aria-label={contract.product + " 만료일 " + (contract.expiresOn ? "변경" : "추가")}
                  onClick={() => setEditor({kind:"expiry",contract})}>
                  만료일 {contract.expiresOn ? "변경" : "추가"}
                </button>
                <button
                  aria-label={
                    contract.product +
                    (contract.status === "active" ? " 해지로 변경" : " 유지로 변경")
                  }
                  onClick={() => setEditor({ kind: "status", contract })}
                >
                  {contract.status === "active" ? "해지로 변경" : "유지로 변경"}
                </button>
              </div>
            </div>
          ))
        ) : (
          <p className="settings-empty">등록한 계약이 없습니다.</p>
        )}
      </section>
      <section aria-labelledby="consent-heading">
        <div className="section-head">
          <h2 id="consent-heading">광고성 문자 수신 동의</h2>
          <button
            onClick={() => {
              notify("");
              setEditor({ kind: "consent", phone: customer.phone, version: data.version });
            }}
          >
            <Pencil size={15} />
            동의 기록
          </button>
        </div>
        {data.blocked && data.consent.status !== "opted_out" && (
          <p>광고 수신을 거부한 기록이 있는 번호예요. 광고 문자를 보내지 않아요. 새로 동의를 받았다면 동의 기록에 남겨 주세요.</p>
        )}
        <dl className="consent-details">
          <div>
            <dt>수신 상태</dt>
            <dd>{consentLabels[data.consent.status]}</dd>
          </div>
          <div>
            <dt>확인 방법</dt>
            <dd>{data.consent.method || "기록 없음"}</dd>
          </div>
          <div>
            <dt>확인 일시</dt>
            <dd>
              {data.consent.confirmed_at
                ? dateTime(data.consent.confirmed_at)
                : "기록 없음"}
            </dd>
          </div>
        </dl>
      </section>
      {editor && (
        <SettingsEditor
          editor={editor}
          consent={data.consent}
          base={base}
          close={() => setEditor(null)}
          customerChanged={() => {
            setEditor(null);
            notify(
              "고객 정보가 바뀌어 저장하지 않았어요. 전화번호와 수신 상태를 다시 확인해 주세요.",
            );
            setVersion((v) => v + 1);
            refreshCustomer();
          }}
          done={() => {
            notify(
              editor.kind === "consent"
                ? "수신 상태를 저장했습니다."
                : "계약을 저장했습니다.",
            );
            window.dispatchEvent(new Event("meetly-alerts-updated"));
            setEditor(null);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}
