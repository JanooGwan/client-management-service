import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  FolderOpen,
  LoaderCircle,
  X,
  Search,
} from "lucide-react";
export function Brand() {
  return (
    <span className="brand">
      <i className="brand-icon" aria-hidden="true">
        <b />
        <b />
        <b />
      </i>
      Meetly<span>.</span>
    </span>
  );
}
export function SearchBox({
  value,
  change,
  label = "이름 또는 전화번호 검색",
}: {
  value: string;
  change: (v: string) => void;
  label?: string;
}) {
  return (
    <label className="search">
      <Search size={18} />
      <input
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      {value && (
        <button
          type="button"
          aria-label="검색어 지우기"
          onClick={() => change("")}
        >
          <X size={16} />
        </button>
      )}
    </label>
  );
}
export function Pages({
  page,
  more,
  change,
}: {
  page: number;
  more: boolean;
  change: (p: number) => void;
}) {
  if (!page && !more) return null;
  return (
    <div className="pager">
      <button
        type="button"
        disabled={!page}
        onClick={() => change(page - 1)}
        aria-label="이전 페이지"
      >
        <ArrowLeft size={16} />
      </button>
      {page + 1}쪽
      <button
        type="button"
        disabled={!more}
        onClick={() => change(page + 1)}
        aria-label="다음 페이지"
      >
        <ArrowRight size={16} />
      </button>
    </div>
  );
}
export function Status({
  error,
  retry,
}: {
  error?: string;
  retry: () => void;
}) {
  return error ? (
    <div role="alert" className="empty">
      {error}
      <button type="button" onClick={retry}>
        다시 시도
      </button>
    </div>
  ) : (
    <div className="empty" role="status">
      <LoaderCircle className="spin" />
      불러오는 중…
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <FolderOpen size={28} />
      {children}
    </div>
  );
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-labelledby="dialog-title"
    >
      <div className="modal-head">
        <h2 id="dialog-title">{title}</h2>
        <button className="icon" aria-label="닫기" onClick={close}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "처리에 실패했습니다.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { run, busy, error, clearError: () => setError("") };
}
