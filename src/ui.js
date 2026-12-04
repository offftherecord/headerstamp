export const $ = (sel, root = document) => root.querySelector(sel);

export function setBanner(el, msg) {
  el.textContent = msg || "";
  el.classList.toggle("hidden", !msg);
}

// Remembers which control inside a [data-id] row has focus, so it can be
// restored after the list is re-rendered.
export function captureFocus(container) {
  const a = document.activeElement;
  if (!a || !container.contains(a)) return null;
  const row = a.closest("[data-id]");
  if (!row) return null;
  let sel = null;
  if (a.dataset.field) sel = `[data-field="${a.dataset.field}"]${a.type === "radio" ? `[value="${a.value}"]` : ""}`;
  else if (a.dataset.act) sel = `[data-act="${a.dataset.act}"]`;
  else if (a.hasAttribute("data-test-url")) sel = "[data-test-url]";
  return sel && { id: row.dataset.id, sel };
}

export function restoreFocus(container, f) {
  if (!f) return;
  const row = container.querySelector(`[data-id="${CSS.escape(f.id)}"]`);
  const target = row?.querySelector(f.sel);
  if (target && !target.disabled) target.focus();
  else row?.querySelector("button:not(:disabled), input")?.focus();
}

// Resolves with the button value used to close a <dialog>, or "" on Escape.
export function askDialog(dialog) {
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true });
    dialog.returnValue = "";
    dialog.showModal();
  });
}
