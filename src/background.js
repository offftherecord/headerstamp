import { normalizeState, toDnrRules, DEFAULT_RESOURCE_TYPES } from "./rules.js";

const dnr = chrome.declarativeNetRequest;

function resourceTypes() {
  const enumValues = dnr.ResourceType ? Object.values(dnr.ResourceType) : [];
  return enumValues.length ? enumValues : DEFAULT_RESOURCE_TYPES;
}

let syncChain = Promise.resolve();

// Serialize syncs so rapid storage changes can't interleave.
function syncRules() {
  syncChain = syncChain.then(doSync, doSync);
  return syncChain;
}

async function doSync() {
  const raw = await chrome.storage.local.get(["enabled", "rules"]);
  const state = normalizeState(raw);
  const addRules = toDnrRules(state, resourceTypes());
  const existing = await dnr.getDynamicRules();
  try {
    await dnr.updateDynamicRules({
      removeRuleIds: existing.map((r) => r.id),
      addRules,
    });
    await chrome.storage.local.set({ lastError: null });
  } catch (err) {
    console.error("HeaderStamp: failed to apply rules", err);
    await chrome.storage.local.set({ lastError: String(err?.message || err) });
  }
  await updateBadge(state, addRules.length);
}

async function updateBadge(state, count) {
  if (!state.enabled) {
    await chrome.action.setBadgeText({ text: "OFF" });
    await chrome.action.setBadgeBackgroundColor({ color: "#888888" });
  } else {
    await chrome.action.setBadgeText({ text: count ? String(count) : "" });
    await chrome.action.setBadgeBackgroundColor({ color: "#2f6fde" });
  }
}

chrome.runtime.onInstalled.addListener(syncRules);
chrome.runtime.onStartup.addListener(syncRules);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && ("rules" in changes || "enabled" in changes)) syncRules();
});

// Development aid (unpacked only): log every rule match.
if (dnr.onRuleMatchedDebug) {
  dnr.onRuleMatchedDebug.addListener((info) => {
    console.debug("HeaderStamp match", info.rule.ruleId, info.request.url);
  });
}
