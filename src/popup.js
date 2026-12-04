import { normalizeState, ruleMatchesUrl, isActive } from "./rules.js";

const $ = (sel) => document.querySelector(sel);
const tpl = $("#row-template");
let state = normalizeState();
let tabUrl = "";

function describe(rule) {
  const op = rule.operation === "remove" ? `remove ${rule.header}` : `${rule.header}: ${rule.value}`;
  return { title: rule.name || op, sub: `${rule.name ? op + " · " : ""}${rule.scope === "all" ? "all traffic" : rule.regex}` };
}

function render() {
  $("#global-enabled").checked = state.enabled;
  document.body.classList.toggle("global-off", !state.enabled);
  const items = state.rules.map((rule) => {
    const li = tpl.content.firstElementChild.cloneNode(true);
    const { title, sub } = describe(rule);
    li.querySelector(".title").textContent = title;
    li.querySelector(".sub").textContent = sub;
    li.querySelector(".sub").title = sub;
    li.classList.toggle("off", !rule.enabled);
    li.classList.toggle("matches", isActive(state, rule) && ruleMatchesUrl(rule, tabUrl));
    const cb = li.querySelector("input");
    cb.checked = rule.enabled;
    cb.addEventListener("change", async () => {
      rule.enabled = cb.checked;
      await chrome.storage.local.set({ rules: state.rules });
    });
    return li;
  });
  $("#rules").replaceChildren(...items);
  $("#empty").classList.toggle("hidden", state.rules.length > 0);
}

function showLastError(msg) {
  const el = $("#last-error");
  el.textContent = msg ? `Rules not applied: ${msg}` : "";
  el.classList.toggle("hidden", !msg);
}

async function load() {
  const [raw, [tab]] = await Promise.all([
    chrome.storage.local.get(["enabled", "rules", "lastError"]),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);
  tabUrl = tab?.url || "";
  state = normalizeState(raw);
  showLastError(raw.lastError);
  render();
}

$("#global-enabled").addEventListener("change", (e) =>
  chrome.storage.local.set({ enabled: e.target.checked })
);
$("#edit").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});
chrome.storage.onChanged.addListener((_, area) => area === "local" && load());

load();
