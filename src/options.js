import { newRule, normalizeState, validateRule, regexMatches } from "./rules.js";

const $ = (sel) => document.querySelector(sel);
const rulesEl = $("#rules");
const tpl = $("#rule-template");
const statusEl = $("#status");

let state = normalizeState();
let dirty = false;

function setDirty(v) {
  dirty = v;
  statusEl.textContent = v ? "Unsaved changes." : "";
}

async function load() {
  const raw = await chrome.storage.local.get(["enabled", "rules", "lastError"]);
  state = normalizeState(raw);
  showLastError(raw.lastError);
  render();
  setDirty(false);
}

function showLastError(msg) {
  const el = $("#last-error");
  el.textContent = msg ? `Chrome rejected the rules: ${msg}` : "";
  el.classList.toggle("hidden", !msg);
}

function render() {
  $("#global-enabled").checked = state.enabled;
  rulesEl.replaceChildren(...state.rules.map(renderRule));
  $("#empty").classList.toggle("hidden", state.rules.length > 0);
}

function renderRule(rule, index) {
  const el = tpl.content.firstElementChild.cloneNode(true);
  el.dataset.id = rule.id;
  el.classList.toggle("disabled", !rule.enabled);

  for (const input of el.querySelectorAll("[data-field]")) {
    const field = input.dataset.field;
    if (input.type === "checkbox") input.checked = !!rule[field];
    else if (input.type === "radio") {
      input.name = `scope-${rule.id}`;
      input.checked = rule[field] === input.value;
    } else input.value = rule[field] ?? "";

    const evt = input.tagName === "SELECT" || input.type !== "text" ? "change" : "input";
    input.addEventListener(evt, () => {
      if (input.type === "radio" && !input.checked) return;
      rule[field] = input.type === "checkbox" ? input.checked : input.value;
      setDirty(true);
      clearErr(el, field);
      updateVisibility(el, rule);
      if (field === "regex") runTester(el, rule);
    });
  }

  el.querySelector("[data-test-url]").addEventListener("input", () => runTester(el, rule));

  el.querySelector('[data-act="del"]').addEventListener("click", () => {
    state.rules.splice(index, 1);
    setDirty(true);
    render();
  });
  el.querySelector('[data-act="dup"]').addEventListener("click", () => {
    const { id, ...rest } = rule;
    state.rules.splice(index + 1, 0, newRule({ ...rest, name: rest.name ? `${rest.name} (copy)` : "" }));
    setDirty(true);
    render();
  });
  el.querySelector('[data-act="up"]').addEventListener("click", () => move(index, -1));
  el.querySelector('[data-act="down"]').addEventListener("click", () => move(index, 1));
  el.querySelector('[data-act="up"]').disabled = index === 0;
  el.querySelector('[data-act="down"]').disabled = index === state.rules.length - 1;

  updateVisibility(el, rule);
  return el;
}

function move(index, delta) {
  const j = index + delta;
  if (j < 0 || j >= state.rules.length) return;
  [state.rules[index], state.rules[j]] = [state.rules[j], state.rules[index]];
  setDirty(true);
  render();
}

function updateVisibility(el, rule) {
  el.classList.toggle("disabled", !rule.enabled);
  el.querySelector(".regex-block").classList.toggle("hidden", rule.scope !== "regex");
  el.querySelector(".value-field").classList.toggle("hidden", rule.operation === "remove");
}

function runTester(el, rule) {
  const url = el.querySelector("[data-test-url]").value.trim();
  const out = el.querySelector("[data-test-result]");
  out.className = "muted";
  if (!url || !rule.regex) return void (out.textContent = "");
  const ok = regexMatches(rule.regex, url);
  out.textContent = ok ? "✓ matches" : "✗ no match";
  out.className = ok ? "yes" : "no";
}

function clearErr(el, field) {
  const e = el.querySelector(`[data-err="${field}"]`);
  if (e) e.textContent = "";
}

async function validateAll() {
  let ok = true;
  for (const rule of state.rules) {
    const el = rulesEl.querySelector(`[data-id="${CSS.escape(rule.id)}"]`);
    const errors = validateRule(rule);
    if (rule.scope === "regex" && rule.regex && !errors.regex) {
      const res = await chrome.declarativeNetRequest.isRegexSupported({ regex: rule.regex });
      if (!res.isSupported) errors.regex = `Not supported by Chrome (RE2): ${res.reason}`;
    }
    for (const errEl of el.querySelectorAll("[data-err]")) {
      errEl.textContent = errors[errEl.dataset.err] || "";
    }
    if (Object.keys(errors).length) ok = false;
  }
  return ok;
}

async function save() {
  if (!(await validateAll())) {
    statusEl.textContent = "Fix the highlighted errors before saving.";
    return;
  }
  await chrome.storage.local.set({ enabled: state.enabled, rules: state.rules });
  setDirty(false);
  statusEl.textContent = "Saved.";
}

function exportJson() {
  const data = JSON.stringify({ enabled: state.enabled, rules: state.rules }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: "headerstamp-rules.json" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importJson(file) {
  try {
    const parsed = JSON.parse(await file.text());
    const incoming = normalizeState(Array.isArray(parsed) ? { rules: parsed } : parsed);
    // Fresh ids avoid collisions with existing rules.
    incoming.rules = incoming.rules.map(({ id, ...r }) => newRule(r));
    state = incoming;
    render();
    setDirty(true);
    statusEl.textContent = `Imported ${state.rules.length} rule(s). Review and click Save.`;
  } catch (err) {
    statusEl.textContent = `Import failed: ${err.message}`;
  }
}

$("#add").addEventListener("click", () => {
  state.rules.push(newRule());
  setDirty(true);
  render();
  rulesEl.lastElementChild?.querySelector('[data-field="header"]').focus();
});
$("#save").addEventListener("click", save);
$("#export").addEventListener("click", exportJson);
$("#import").addEventListener("click", () => $("#import-file").click());
$("#import-file").addEventListener("change", (e) => {
  const f = e.target.files[0];
  if (f) importJson(f);
  e.target.value = "";
});
$("#global-enabled").addEventListener("change", async (e) => {
  state.enabled = e.target.checked;
  // The master switch applies immediately, like in the popup.
  await chrome.storage.local.set({ enabled: state.enabled });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if ("lastError" in changes) showLastError(changes.lastError.newValue);
  if ("enabled" in changes) {
    state.enabled = changes.enabled.newValue !== false;
    $("#global-enabled").checked = state.enabled;
  }
  // Pick up toggles made from the popup, unless the user is mid-edit.
  if ("rules" in changes && !dirty) load();
});

window.addEventListener("beforeunload", (e) => {
  if (dirty) e.preventDefault();
});

load();
