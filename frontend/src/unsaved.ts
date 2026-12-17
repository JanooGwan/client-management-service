import { useEffect, useRef } from "react";

const entry = "meetlyDialog";
const open: (() => void)[] = [];
const ours = () => history.state?.[entry] === true;
let returning = false;

// Open dialogs share one history entry, so the phone's back button closes the
// dialog instead of leaving the page behind it.
function settle() {
  if (returning) return;
  if (open.length && !ours()) history.pushState({ [entry]: true }, "");
  else if (!open.length && ours()) {
    returning = true;
    history.back();
  }
}
if (typeof window !== "undefined") window.addEventListener("popstate", () => {
  if (returning) returning = false;
  else if (!ours()) open.at(-1)?.();
  setTimeout(settle);
});

/** Calls `back` instead of changing the page while the dialog is mounted. */
export function useDialogBack(back: () => void) {
  const latest = useRef(back);
  latest.current = back;
  useEffect(() => {
    const call = () => latest.current();
    open.push(call);
    settle();
    return () => {
      open.splice(open.indexOf(call), 1);
      setTimeout(settle);
    };
  }, []);
}

/** Asks the browser to confirm before a reload or closed tab loses input. */
export function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}
