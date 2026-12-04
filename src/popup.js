import { isActive, isValid } from "./rules.js";
import { loadAll, setEnabled, setRuleEnabled } from "./storage.js";
import { matchRegexes } from "./match.js";
import { $, setBanner, captureFocus, restoreFocus } from "./ui.js";

const list = $("#rules");
const tpl = $("#row-template");
let data = { state: { enabled: true, rules: [] }, ruleErrors: {} };
let matches = new Map(); // rule id -> true when it applies to the current tab
let tabUrl = "";

function describe(rule) {
  const op = rule.operation === "remove" ? `remove ${rule.header}` : `${rule.header}: ${rule.value}`;
  const where = rule.scope === "all" ? "all traffic" : rule.regex;
  return { title: rule.name || op, sub: rule.name ? `${op} · ${where}` : where };
}

function render() {
  const { state, ruleErrors } = data;
  const focus = captureFocus(list);
  $("#global-enabled").checked = state.enabled;
  document.body.classList.toggle("global-off", !state.enabled);
  const items = state.rules.map((rule, i) => {
    const li = tpl.content.firstElementChild.cloneNode(true);
    li.dataset.id = rule.id;
    const { title, sub } = describe(rule);
    const titleEl = li.querySelector(".title");
    titleEl.textContent = title;
    titleEl.id = `rule-title-${i}`;
    li.querySelector(".sub").textContent = sub;
    li.querySelector(".sub").title = sub;
    li.classList.toggle("off", !rule.enabled);

    const problem = !isValid(rule) ? "Invalid: not applied. Fix it in Edit rules." : Object.hasOwn(ruleErrors, rule.id) ? "Rejected by Chrome: not applied." : "";
    setBanner(li.querySelector(".problem"), rule.enabled && problem);

    const hit = matches.get(rule.id) === true;
    li.classList.toggle("matches", hit);
    li.querySelector(".match-text").textContent = hit ? "Applies to this tab" : "";

    const cb = li.querySelector("input");
    cb.checked = rule.enabled;
    cb.setAttribute("aria-labelledby", titleEl.id);
    cb.addEventListener("change", () => setRuleEnabled(rule.id, cb.checked));
    return li;
  });
  list.replaceChildren(...items);
  $("#empty").classList.toggle("hidden", state.rules.length > 0);
  restoreFocus(list, focus);
}

async function computeMatches() {
  const { state } = data;
  const next = new Map();
  const active = state.rules.filter((r) => isActive(state, r));
  const httpLike = /^(https?|wss?):/i.test(tabUrl);
  for (const r of active) if (r.scope === "all") next.set(r.id, httpLike);
  const regexRules = active.filter((r) => r.scope === "regex");
  const results = await matchRegexes(regexRules.map((r) => r.regex), tabUrl);
  for (const [i, r] of regexRules.entries()) next.set(r.id, results[i] === true);
  matches = next;
}

async function refresh() {
  data = await loadAll();
  setBanner($("#last-error"), data.lastError);
  render(); // render immediately; matching runs in a worker and may take a moment
  await computeMatches();
  render();
}

$("#global-enabled").addEventListener("change", (e) => setEnabled(e.target.checked));
$("#edit").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && ["enabled", "rules", "lastError", "ruleErrors"].some((k) => k in changes)) refresh();
});

chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  tabUrl = tab?.url || "";
  refresh();
});
