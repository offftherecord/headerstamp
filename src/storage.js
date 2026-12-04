import { normalizeState } from "./rules.js";

const local = () => chrome.storage.local;

// Every read-modify-write of `rules` runs under this lock. Web Locks are shared
// by all pages of the extension, so a popup toggle and an options-page save
// can't interleave and overwrite each other.
export function withRulesLock(fn) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request("headerstamp-rules", fn) : fn();
}

export async function loadAll(area = local()) {
  const raw = await area.get(["enabled", "rules", "lastError", "ruleErrors"]);
  return {
    state: normalizeState(raw),
    lastError: typeof raw.lastError === "string" ? raw.lastError : null,
    ruleErrors: raw.ruleErrors && typeof raw.ruleErrors === "object" ? raw.ruleErrors : {},
  };
}

export function setEnabled(on, area = local()) {
  return area.set({ enabled: on === true });
}

// Read-modify-write of a single rule's flag, so toggling never rewrites other
// fields from a stale copy.
export function setRuleEnabled(id, on, area = local()) {
  return withRulesLock(async () => {
    const { rules } = await area.get("rules");
    const { rules: current } = normalizeState({ rules });
    const rule = current.find((r) => r.id === id);
    if (!rule) return;
    rule.enabled = on === true;
    await area.set({ rules: current });
  });
}
