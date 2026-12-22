import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { api, current, type Customer } from "./data";
import { deviceRequest, hasDevice } from "./device";
import { Modal, useAction } from "./ui";

function encode(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("파일을 열 수 없어요."));
    reader.readAsDataURL(blob);
  });
}

export default function CustomerExport({ query, filtered }: { query: string; filtered: boolean }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const action = useAction();
  const close = () => { if (!action.busy) setOpen(false); };
  // The result was for the previous search. An open dialog stays and saves the new one.
  useEffect(() => setNotice(""), [query]);

  async function save() {
    const token = current()?.token;
    const [{ default: write }, customers] = await Promise.all([
      import("write-excel-file/browser"),
      api<Pick<Customer, "name" | "phone" | "email">[]>("/api/customers/export?" + query),
    ]);
    if (!customers.length) throw new Error("내보낼 고객이 없어요.");
    // Explicit string cells preserve leading zeroes and never evaluate names as formulas.
    const workbook = write([
      ["이름", "전화번호", "이메일"].map(value => ({
        value, type: String, fontWeight: "bold" as const, backgroundColor: "#344F40", color: "#FFFFFF",
      })),
      ...customers.map(c => [c.name, c.phone, c.email].map(value => ({ type: String, value: value ?? "" }))),
    ], { sheet: "고객 명단", columns: [{ width: 24 }, { width: 24 }, { width: 40 }], stickyRowsCount: 1 });
    const blob = await workbook.toBlob();
    if (!token || current()?.token !== token) return;
    if (hasDevice()) {
      const result = await deviceRequest("xlsx:" + await encode(blob));
      if (result === "cancelled") return;
      if (result !== "saved") throw new Error("저장하지 못했어요. 저장 위치를 확인해 주세요.");
    } else {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "Meetly-고객명단.xlsx";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    setNotice(`고객 ${customers.length}명의 엑셀 파일을 만들었어요.`);
    setOpen(false);
  }

  return <>
    <button onClick={() => { action.clearError(); setNotice(""); setOpen(true); }}>
      <Download size={16} /> 엑셀 내보내기
    </button>
    {notice && <small role="status">{notice}</small>}
    {open && <Modal title="고객 명단 내보내기" close={close}>
      <p>{filtered ? "검색과 필터에 맞는 모든 고객" : "수첩의 모든 고객"}의 이름, 전화번호, 이메일을 엑셀 파일로 저장해요. 다른 페이지의 고객도 포함돼요.</p>
      <p>개인정보가 담긴 파일이에요. 본인만 접근할 수 있는 곳에 저장해 주세요.</p>
      {action.error && <p role="alert">{action.error}</p>}
      <div className="actions">
        <button disabled={action.busy} onClick={close}>취소</button>
        <button className="primary" disabled={action.busy} onClick={() => void action.run(save)}>
          {action.busy ? "준비 중…" : "엑셀 파일 저장"}
        </button>
      </div>
    </Modal>}
  </>;
}
