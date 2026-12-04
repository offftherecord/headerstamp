import { createSync } from "./sync.js";
import { DEFAULT_RESOURCE_TYPES } from "./rules.js";

const dnr = chrome.declarativeNetRequest;
const enumTypes = dnr.ResourceType ? Object.values(dnr.ResourceType) : [];

const sync = createSync({
  storage: chrome.storage.local,
  dnr,
  action: chrome.action,
  resourceTypes: enumTypes.length ? enumTypes : DEFAULT_RESOURCE_TYPES,
});

chrome.runtime.onInstalled.addListener(() => sync());
// Dynamic rules persist across restarts, but the badge doesn't.
chrome.runtime.onStartup.addListener(() => sync());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && ("rules" in changes || "enabled" in changes)) sync();
});
