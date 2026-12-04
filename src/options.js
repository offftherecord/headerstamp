import {
  LIMITS, newRule, normalizeState, sanitizeRule, validateRule, validateLimits, riskWarnings,
  rulesEqual, sameExceptEnabled, mergeEnabled,
} from "./rules.js";
import { loadAll, setEnabled, withRulesLock } from "./storage.js";
import { matchRegexes } from "./match.js";
import { $, setBanner, captureFocus, restoreFocus, askDialog } from "./ui.js";

const rulesEl = $("#rules");
const tpl = $("#rule-template");
const statusEl = $("#status");
const saveBtn = $("#save");

let state = normalizeState();
let baseline = []; // rules as last loaded from / saved to storage
let ruleErrors = {}; // rule id -> Chrome's rejection message
let dirty = false;
let saving = false;
const testUrls = new Map(); // rule id -> tester input, kept across re-renders
const clone = (rules) => rules.map((r) => ({ ...r }));

const showConflict = (on) => $("#conflict").classList.toggle("hidden", !on);

function setDirty(v) {
  dirty = v;
  statusEl.textContent = v ? "Unsaved changes." : "";
}

async function load() {
  const all = await loadAll();
  state = all.state;
  baseline = clone(state.rules);
  ruleErrors = all.ruleErrors;
  setBanner($("#last-error"), all.lastError);
  showConflict(false);
  render();
  setDirty(false);
}

function render() {
  const focus = captureFocus(rulesEl);
  $("#global-enabled").checked = state.enabled;
  rulesEl.replaceChildren(...state.rules.map(renderRule));
  $("#empty").classList.toggle("hidden", state.rules.length > 0);
  restoreFocus(rulesEl, focus);
}

function renderRule(rule, index) {
  const el = tpl.content.firstElementChild.cloneNode(true);
  el.dataset.id = rule.id;
  el.setAttribute("aria-label", `Rule ${index + 1}${rule.name ? `: ${rule.name}` : ""}`);

  for (const input of el.querySelectorAll("[data-field]")) {
    const field = input.dataset.field;
    if (input.type === "checkbox") input.checked = rule[field] === true;
    else if (input.type === "radio") {
      input.name = `scope-${rule.id}`;
      input.checked = rule[field] === input.value;
    } else input.value = rule[field];

    const err = el.querySelector(`[data-err="${field}"]`);
    if (err) {
      err.id = `err-${field}-${rule.id}`;
      input.setAttribute("aria-describedby", err.id);
    }

    const evt = input.tagName === "SELECT" || input.type !== "text" ? "change" : "input";
    input.addEventListener(evt, () => {
      if (input.type === "radio" && !input.checked) return;
      rule[field] = input.type === "checkbox" ? input.checked : input.value;
      setDirty(true);
      showErrors(el, { ...collectErrors(el), [field]: undefined });
      updateRuleView(el, rule);
      if (field === "regex") runTester(el, rule);
    });
  }

  const tester = el.querySelector("[data-test-url]");
  tester.value = testUrls.get(rule.id) || "";
  tester.addEventListener("input", () => {
    testUrls.set(rule.id, tester.value);
    runTester(el, rule);
  });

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

  updateRuleView(el, rule);
  if (tester.value) runTester(el, rule);
  return el;
}

function move(index, delta) {
  const j = index + delta;
  if (j < 0 || j >= state.rules.length) return;
  [state.rules[index], state.rules[j]] = [state.rules[j], state.rules[index]];
  setDirty(true);
  render();
}

function updateRuleView(el, rule) {
  el.classList.toggle("disabled", !rule.enabled);
  el.querySelector(".regex-block").classList.toggle("hidden", rule.scope !== "regex");
  el.querySelector(".value-field").classList.toggle("hidden", rule.operation === "remove");
  const warnings = el.querySelector(".warnings");
  warnings.replaceChildren(
    ...riskWarnings(rule).map((w) => Object.assign(document.createElement("li"), { textContent: w })),
  );
  const rejected = Object.hasOwn(ruleErrors, rule.id) ? ruleErrors[rule.id] : null;
  setBanner(el.querySelector(".rule-error"), rejected && `Chrome rejected this rule, so it is not active: ${rejected}`);
}

let testerSeq = 0;
async function runTester(el, rule) {
  const out = el.querySelector("[data-test-result]");
  const url = el.querySelector("[data-test-url]").value.trim();
  out.className = "muted";
  if (!url || !rule.regex) {
    out.textContent = "";
    return;
  }
  const seq = ++testerSeq;
  out.textContent = "…";
  const [result] = await matchRegexes([rule.regex], url);
  if (seq !== testerSeq) return;
  if (result === null) {
    out.textContent = "⚠ timed out (pattern is too slow to test)";
    return;
  }
  out.textContent = result ? "✓ matches" : "✗ no match";
  out.className = result ? "yes" : "no";
}

function collectErrors(el) {
  const errors = {};
  for (const e of el.querySelectorAll("[data-err]")) if (e.textContent) errors[e.dataset.err] = e.textContent;
  return errors;
}

function showErrors(el, errors) {
  for (const errEl of el.querySelectorAll("[data-err]")) {
    const msg = errors[errEl.dataset.err] || "";
    errEl.textContent = msg;
    el.querySelector(`[data-field="${errEl.dataset.err}"]`)?.setAttribute("aria-invalid", msg ? "true" : "false");
  }
}

async function validateAll(rules) {
  let ok = true;
  let firstBad = null;
  for (const rule of rules) {
    const errors = validateRule(rule);
    if (rule.scope === "regex" && rule.regex && !errors.regex) {
      try {
        const res = await chrome.declarativeNetRequest.isRegexSupported({ regex: rule.regex, isCaseSensitive: false });
        if (!res.isSupported) errors.regex = `Not supported by Chrome (RE2): ${res.reason}`;
      } catch (err) {
        errors.regex = `Could not check this regex: ${err.message}`;
      }
    }
    const el = rulesEl.querySelector(`[data-id="${CSS.escape(rule.id)}"]`);
    if (el) showErrors(el, errors);
    if (Object.keys(errors).length) {
      ok = false;
      firstBad ??= el;
    }
  }
  firstBad?.querySelector('[aria-invalid="true"]')?.focus();
  return ok;
}

async function save({ overwrite = false } = {}) {
  if (saving) return;
  saving = true;
  saveBtn.disabled = true;
  rulesEl.inert = true; // no edits while validating, so what we validate is what we save
  try {
    for (const r of state.rules) {
      r.header = r.header.trim();
      r.regex = r.regex.trim();
    }
    render();
    const rules = clone(state.rules);
    if (!(await validateAll(rules))) {
      statusEl.textContent = "Fix the highlighted errors before saving.";
      return;
    }
    const limitErr = validateLimits({ enabled: true, rules });
    if (limitErr) {
      statusEl.textContent = limitErr;
      return;
    }
    const saved = await withRulesLock(async () => {
      let toSave = rules;
      const { state: stored } = await loadAll();
      if (!overwrite && !rulesEqual(stored.rules, baseline)) {
        if (!sameExceptEnabled(stored.rules, baseline)) return null;
        // Only on/off toggles changed elsewhere (e.g. the popup): keep them.
        toSave = mergeEnabled(baseline, rules, stored.rules);
      }
      baseline = clone(toSave);
      await chrome.storage.local.set({ rules: toSave });
      return toSave;
    });
    if (!saved) {
      showConflict(true);
      statusEl.textContent = "Not saved: rules were changed in another tab.";
      return;
    }
    state.rules = clone(saved);
    showConflict(false);
    render();
    setDirty(false);
    statusEl.textContent = "Saved.";
  } catch (err) {
    statusEl.textContent = `Save failed: ${err.message}`;
  } finally {
    saving = false;
    saveBtn.disabled = false;
    rulesEl.inert = false;
  }
}

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportJson() {
  const choice = await askDialog($("#export-dialog"));
  if (!choice) return;
  const rules = state.rules.map(({ id, ...r }) => (choice === "with" ? r : { ...r, value: "" }));
  download("headerstamp-rules.json", JSON.stringify({ rules }, null, 2));
}

function importRow(rule) {
  const tr = document.createElement("tr");
  const cell = (text, cls) => Object.assign(document.createElement("td"), { textContent: text, className: cls || "" });
  const errors = Object.values(validateRule(rule));
  const notes = errors.length ? `Invalid: ${errors.join(" ")}` : riskWarnings(rule).join(" ");
  tr.append(
    cell(rule.name || "—"),
    cell(rule.header || "(none)", "mono"),
    cell(rule.operation),
    cell(rule.operation === "remove" ? "—" : rule.value, "mono"),
    cell(rule.scope === "all" ? "All traffic" : rule.regex, "mono"),
    cell(notes || "—", `notes${errors.length ? " bad" : ""}`),
  );
  return tr;
}

async function importJson(file) {
  try {
    if (file.size > LIMITS.importBytes) throw new Error(`File is larger than ${LIMITS.importBytes / 1e6} MB.`);
    const parsed = JSON.parse(await file.text());
    const raw = Array.isArray(parsed) ? parsed : parsed?.rules;
    if (!Array.isArray(raw)) throw new Error("No rules array found.");
    if (raw.length > LIMITS.rules) throw new Error(`File has more than ${LIMITS.rules} rules.`);
    // Fresh ids, and always disabled: the user must review and enable each rule.
    const incoming = raw.map(sanitizeRule).filter(Boolean).map(({ id, ...r }) => newRule({ ...r, enabled: false }));
    if (!incoming.length) throw new Error("The file contains no rules.");
    $("#import-rows").replaceChildren(...incoming.map(importRow));
    const choice = await askDialog($("#import-dialog"));
    if (!choice) return;
    state.rules = choice === "replace" ? incoming : [...state.rules, ...incoming];
    render();
    setDirty(true);
    statusEl.textContent = `Imported ${incoming.length} rule(s), all disabled. Review, enable the ones you want, then Save.`;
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
saveBtn.addEventListener("click", () => save());
$("#conflict-reload").addEventListener("click", () => load());
$("#conflict-overwrite").addEventListener("click", () => save({ overwrite: true }));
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
  await setEnabled(state.enabled);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if ("lastError" in changes) setBanner($("#last-error"), changes.lastError.newValue);
  if ("ruleErrors" in changes) {
    ruleErrors = changes.ruleErrors.newValue || {};
    for (const el of rulesEl.querySelectorAll("[data-id]")) {
      const rule = state.rules.find((r) => r.id === el.dataset.id);
      if (rule) updateRuleView(el, rule);
    }
  }
  if ("enabled" in changes) {
    state.enabled = changes.enabled.newValue !== false;
    $("#global-enabled").checked = state.enabled;
  }
  if ("rules" in changes) {
    const incoming = normalizeState({ rules: changes.rules.newValue }).rules;
    if (rulesEqual(incoming, baseline)) return; // our own save
    if (!dirty) {
      state.rules = incoming;
      baseline = clone(incoming);
      render();
    } else if (sameExceptEnabled(incoming, baseline)) {
      // A toggle from the popup while we have unsaved edits: take it on board.
      state.rules = mergeEnabled(baseline, state.rules, incoming);
      baseline = clone(incoming);
      render();
    } else {
      showConflict(true);
    }
  }
});

window.addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});

load();
