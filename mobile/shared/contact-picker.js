// Used only in the main Meetly document. Contact data stays in the current import dialog.
(() => {
  if (location.origin !== "https://meetly.r-e.kr" || window !== window.top || navigator.contacts?.select) return;
  let pending;
  const select = () => new Promise((resolve, reject) => {
    if (!navigator.userActivation?.isActive || pending) {
      reject(new DOMException("Select contacts from the import dialog", "NotAllowedError"));
      return;
    }
    const id = crypto.randomUUID();
    pending = { id, resolve, reject };
    location.href = "meetly-app://contacts/" + id;
  });
  window.meetlyContactResult = (id, records) => {
    if (!pending || pending.id !== id) return;
    const request = pending;
    pending = undefined;
    if (records === null) request.reject(new DOMException("Cancelled", "AbortError"));
    else request.resolve(records);
  };
  Object.defineProperty(navigator, "contacts", { value: { select }, configurable: true });
})();
