// Shared model, validation and DNR compilation. No chrome.* usage at module
// scope so this file can be unit-tested under Node.

export const OPERATIONS = ["set", "append", "remove"];
export const SCOPES = ["all", "regex"];

// Fallback list; background.js prefers chrome.declarativeNetRequest.ResourceType.
// resourceTypes MUST be explicit: when omitted, DNR excludes main_frame.
export const DEFAULT_RESOURCE_TYPES = [
  "main_frame", "sub_frame", "stylesheet", "script", "image", "font", "object",
  "xmlhttprequest", "ping", "csp_report", "media", "websocket", "webtransport",
  "webbundle", "other",
];

export const DEFAULT_STATE = Object.freeze({ enabled: true, rules: [] });

const HEADER_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export function newRule(overrides = {}) {
  return {
    id: globalThis.crypto?.randomUUID?.() ?? String(Date.now() + Math.random()),
    enabled: true,
    name: "",
    header: "",
    value: "",
    operation: "set",
    scope: "all",
    regex: "",
    ...overrides,
  };
}

export function normalizeState(raw) {
  const state = { ...DEFAULT_STATE, ...(raw || {}) };
  state.enabled = state.enabled !== false;
  state.rules = Array.isArray(state.rules) ? state.rules.map((r) => newRule(r)) : [];
  return state;
}

export function validateHeaderName(name) {
  if (!name) return "Header name is required.";
  if (!HEADER_TOKEN.test(name)) return "Header name contains invalid characters.";
  return null;
}

// Synchronous checks. RE2 support is checked separately via
// chrome.declarativeNetRequest.isRegexSupported (async, browser only).
export function validateRule(rule) {
  const errors = {};
  const headerErr = validateHeaderName(rule.header);
  if (headerErr) errors.header = headerErr;
  if (!OPERATIONS.includes(rule.operation)) errors.operation = "Unknown operation.";
  if (rule.operation !== "remove") {
    if (!rule.value) errors.value = "Value is required.";
    else if (/[\r\n\0]/.test(rule.value)) errors.value = "Value must not contain line breaks or NUL.";
  }
  if (!SCOPES.includes(rule.scope)) errors.scope = "Unknown scope.";
  if (rule.scope === "regex" && !rule.regex) errors.regex = "Regex is required.";
  return errors;
}

export function isActive(state, rule) {
  return state.enabled && rule.enabled && Object.keys(validateRule(rule)).length === 0;
}

export function toDnrRules(state, resourceTypes = DEFAULT_RESOURCE_TYPES) {
  const s = normalizeState(state);
  if (!s.enabled) return [];
  const active = s.rules.filter((r) => isActive(s, r));
  const n = active.length;
  return active.map((rule, i) => {
    const requestHeader = { header: rule.header, operation: rule.operation };
    if (rule.operation !== "remove") requestHeader.value = rule.value;
    const condition = { resourceTypes: [...resourceTypes] };
    if (rule.scope === "regex") condition.regexFilter = rule.regex;
    return {
      id: i + 1,
      // Earlier rules in the list win when two rules touch the same header.
      priority: n - i,
      action: { type: "modifyHeaders", requestHeaders: [requestHeader] },
      condition,
    };
  });
}

// Best-effort JS approximation of RE2 matching, for UI hints only.
export function regexMatches(regex, url) {
  try {
    return new RegExp(regex).test(url);
  } catch {
    return false;
  }
}

export function ruleMatchesUrl(rule, url) {
  if (rule.scope === "all") return /^(https?|wss?):/.test(url || "");
  return regexMatches(rule.regex, url || "");
}
