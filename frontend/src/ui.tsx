import { useEffect, useId, useRef, useState, type ReactNode } from "react";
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
      <svg className="brand-mark" viewBox="0 0 32 28" fill="none" aria-hidden="true">
        <path d="M2 4.5c5.1-1 9.6.2 14 3.6v17c-4.4-3.4-8.9-4.6-14-3.6z" fill="currentColor" />
        <path d="M16 8.1c4.4-3.4 8.9-4.6 14-3.6v17c-5.1-1-9.6.2-14 3.6z"
          stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M22 4.7c1.2-.5 2.5-.8 3.8-1v8l-1.9-1-1.9 2z" fill="currentColor" />
      </svg>
      Meetly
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
  className,
  children,
}: {
  title: string;
  /** Leave out when the dialog must be answered. */
  close?: () => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      onCancel={(e) => {
        e.preventDefault();
        close?.();
      }}
      aria-labelledby={titleId}
    >
      <div className="modal-head">
        <h2 id={titleId}>{title}</h2>
        {close && (
          <button className="icon" aria-label="닫기" onClick={close}>
            <X size={20} />
          </button>
        )}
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
