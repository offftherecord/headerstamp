// Shared model, validation, risk checks and DNR compilation. No chrome.* usage
// here so this file can be unit-tested under Node.

export const OPERATIONS = ["set", "append", "remove"];
export const SCOPES = ["all", "regex"];

// Fallback list; background.js prefers chrome.declarativeNetRequest.ResourceType.
// resourceTypes MUST be explicit: when omitted, DNR excludes main_frame.
export const DEFAULT_RESOURCE_TYPES = [
  "main_frame", "sub_frame", "stylesheet", "script", "image", "font", "object",
  "xmlhttprequest", "ping", "csp_report", "media", "websocket", "webtransport",
  "webbundle", "other",
];

// Chrome's dynamic-rule limits, plus sanity caps on field sizes and imports.
export const LIMITS = Object.freeze({
  rules: 5000,
  regexRules: 1000,
  name: 200,
  header: 256,
  value: 8192,
  regex: 2000,
  url: 2048,
  importBytes: 1_000_000,
});

export const DEFAULT_STATE = Object.freeze({ enabled: true, rules: [] });

const HEADER_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// Control characters other than horizontal tab are never valid in a header value.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const BAD_VALUE_CHARS = /[\x00-\x08\x0A-\x1F\x7F]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const ANY_CONTROL_CHARS = /[\x00-\x1F\x7F]/;

// Invisible formatting characters (bidi overrides, zero-width) can make a value
// or regex look different from what is actually sent or matched.
const FORMAT_CHARS = /\p{Cf}/u;

const SENSITIVE_HEADERS = new Set([
  "authorization", "proxy-authorization", "cookie", "cookie2", "origin", "host", "referer",
  "forwarded", "x-real-ip", "true-client-ip", "x-client-ip", "x-original-url", "x-rewrite-url",
  "x-http-method-override", "x-csrf-token", "x-xsrf-token", "x-api-key", "api-key", "x-auth-token",
]);
const SENSITIVE_PREFIXES = ["sec-", "proxy-", "x-forwarded-"];

const uuid = () => globalThis.crypto.randomUUID();
const str = (v) => (typeof v === "string" ? v : "");

// Builds a rule from untrusted input (storage, imported JSON). Only known keys
// survive, each forced to its expected type; wrong types become "" so they fail
// validation visibly instead of reaching Chrome.
export function sanitizeRule(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : uuid(),
    enabled: raw.enabled === undefined ? true : raw.enabled === true,
    name: str(raw.name),
    header: str(raw.header),
    value: str(raw.value),
    operation: OPERATIONS.includes(raw.operation) ? raw.operation : "set",
    scope: SCOPES.includes(raw.scope) ? raw.scope : "all",
    regex: str(raw.regex),
  };
}

export function newRule(overrides = {}) {
  const { id, ...rest } = overrides;
  return sanitizeRule({ ...rest, id: id ?? uuid() });
}

export function normalizeState(raw) {
  const rules = Array.isArray(raw?.rules) ? raw.rules.map(sanitizeRule).filter(Boolean) : [];
  const seen = new Set();
  for (const r of rules) {
    if (seen.has(r.id)) r.id = uuid();
    seen.add(r.id);
  }
  return { enabled: raw?.enabled !== false, rules };
}

export function validateHeaderName(name) {
  if (typeof name !== "string" || !name) return "Header name is required.";
  if (name.length > LIMITS.header) return `Header name is longer than ${LIMITS.header} characters.`;
  if (!HEADER_TOKEN.test(name)) return "Header name contains invalid characters.";
  return null;
}

// Synchronous checks. RE2 support is checked separately via
// chrome.declarativeNetRequest.isRegexSupported (async, browser only).
export function validateRule(rule) {
  const errors = {};
  const headerErr = validateHeaderName(rule.header);
  if (headerErr) errors.header = headerErr;
  if (typeof rule.name !== "string" || rule.name.length > LIMITS.name) {
    errors.name = `Name must be text of at most ${LIMITS.name} characters.`;
  } else if (FORMAT_CHARS.test(rule.name) || BAD_VALUE_CHARS.test(rule.name)) {
    errors.name = "Name must not contain control or invisible formatting characters.";
  }
  if (!OPERATIONS.includes(rule.operation)) errors.operation = "Unknown operation.";
  if (rule.operation !== "remove") {
    if (typeof rule.value !== "string" || !rule.value) errors.value = "Value is required.";
    else if (rule.value.length > LIMITS.value) errors.value = `Value is longer than ${LIMITS.value} characters.`;
    else if (BAD_VALUE_CHARS.test(rule.value)) errors.value = "Value must not contain line breaks or control characters.";
    else if (FORMAT_CHARS.test(rule.value)) errors.value = "Value must not contain invisible formatting characters.";
  }
  if (!SCOPES.includes(rule.scope)) errors.scope = "Unknown scope.";
  if (rule.scope === "regex") {
    if (typeof rule.regex !== "string" || !rule.regex) errors.regex = "Regex is required.";
    else if (rule.regex.length > LIMITS.regex) errors.regex = `Regex is longer than ${LIMITS.regex} characters.`;
    else if (ANY_CONTROL_CHARS.test(rule.regex) || FORMAT_CHARS.test(rule.regex)) {
      errors.regex = "Regex must not contain control or invisible formatting characters.";
    }
  }
  return errors;
}

export function isValid(rule) {
  return Object.keys(validateRule(rule)).length === 0;
}

export function isActive(state, rule) {
  return state.enabled && rule.enabled && isValid(rule);
}

// Returns an error message when the active rules exceed Chrome's limits.
export function validateLimits(state) {
  const active = state.rules.filter((r) => isActive({ enabled: true }, r));
  if (active.length > LIMITS.rules) return `Chrome allows at most ${LIMITS.rules} rules; ${active.length} are enabled.`;
  const regexCount = active.filter((r) => r.scope === "regex").length;
  if (regexCount > LIMITS.regexRules) {
    return `Chrome allows at most ${LIMITS.regexRules} regex rules; ${regexCount} are enabled.`;
  }
  return null;
}

export function isSensitiveHeader(name) {
  const n = String(name).toLowerCase();
  return SENSITIVE_HEADERS.has(n) || SENSITIVE_PREFIXES.some((p) => n.startsWith(p));
}

export function looksSecret(value) {
  if (typeof value !== "string") return false;
  return (
    /^(bearer|basic|token|apikey|digest)\s+\S/i.test(value) ||
    /^(sk|pk|rk)_(live|test)_|^gh[pousr]_|^xox[abprs]-|^AKIA[0-9A-Z]{12}|^eyJ[\w-]+\.[\w-]+/.test(value) ||
    /^[^\s:]{3,}:[^\s]{3,}$/.test(value) || // user:password
    (/^[A-Za-z0-9+/=_\-.~]{16,}$/.test(value) && /[0-9]/.test(value) && /[A-Za-z]/.test(value))
  );
}

// True if the regex has a "|" outside any group or character class, which lets
// one alternative match any URL.
function hasTopLevelAlternation(regex) {
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < regex.length; i++) {
    const c = regex[i];
    if (c === "\\") i++;
    else if (inClass) inClass = c !== "]";
    else if (c === "[") inClass = true;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "|" && depth === 0) return true;
  }
  return false;
}

// A regex counts as limited to one host only if it starts with this shape:
//   ^ scheme :// [optional subdomain wildcard] literal.host [optional port] then / or $
// Anything else (unescaped dots, wildcards or classes that can cross into the
// path, alternation) can't be verified and gets a warning.
const SCHEME = String.raw`(?:https?|wss?|https\?|wss\?|\((?:\?:)?(?:https\??|wss\??|http|ws)(?:\|(?:https\??|wss\??|http|ws))+\))`;
const SAFE_CLASS = String.raw`\[[A-Za-z0-9_-]+(?:\\\.|\.)?[A-Za-z0-9_-]*\][+*]`; // e.g. [a-z0-9-]+ (no / ? # @ :)
const SUBDOMAINS = String.raw`(?:\((?:\?:)?${SAFE_CLASS}\\\.\)[*?])?`; // e.g. ([a-z0-9-]+\.)*
const HOST = String.raw`[A-Za-z0-9-]+(?:\\\.[A-Za-z0-9-]+)*`; // literal labels, escaped dots
const PORT = String.raw`(?::[0-9]+|:\[0-9\][+*]|:\\d[+*]|\((?:\?:)?:(?:\[0-9\]|\\d)\+\)\?)?`;
const HOST_END = String.raw`(?:\\?\/|\$|\((?:\?:)?(?:\\?\/\|\$|\$\|\\?\/)\))`;
const SAFE_PREFIX = new RegExp(String.raw`^\^${SCHEME}:(?:\\?\/){2}${SUBDOMAINS}${HOST}${PORT}${HOST_END}`);
const ALLOWS_PLAIN_TEXT = /^\^(?:https?\?|http:|wss?\?|ws:|\((?:\?:)?[^)]*\b(?:http|ws)(?:\||\)))/;

function regexWarnings(rule) {
  const { regex } = rule;
  if (!regex) return [];
  if (hasTopLevelAlternation(regex)) {
    return ["The regex has a top-level |, so one alternative can match any site. Wrap alternatives in a group after the host."];
  }
  if (!regex.startsWith("^")) {
    return ["The regex isn't anchored with ^, so it can match other sites (for example via a query string)."];
  }
  if (!SAFE_PREFIX.test(regex)) {
    return [
      "HeaderStamp can't confirm this regex is limited to one host. Use the form ^https://api\\.example\\.com/ : " +
        "escape every dot, avoid wildcards in the host, and end the host with / or $.",
    ];
  }
  if (ALLOWS_PLAIN_TEXT.test(regex) && (isSensitiveHeader(rule.header) || looksSecret(rule.value))) {
    return ["This rule can send its value over unencrypted http:// or ws://. Use https:// only."];
  }
  return [];
}

// Warnings about rules that are valid but risky. Shown in the UI; never blocking.
export function riskWarnings(rule) {
  const warnings = [];
  if (rule.header && isSensitiveHeader(rule.header)) {
    warnings.push(`${rule.header} is a sensitive header: changing it can affect logins, CSRF protection or proxy routing.`);
  }
  if (rule.scope === "all") {
    if (rule.operation === "remove") warnings.push("Removing a header on all traffic affects every site you visit.");
    else if (isSensitiveHeader(rule.header) || looksSecret(rule.value)) {
      warnings.push("This value is sent to every site, including over unencrypted http://. Limit it with a regex scope.");
    }
  } else if (rule.scope === "regex") {
    warnings.push(...regexWarnings(rule));
  }
  return warnings;
}

// Compiles active rules to DNR rules, keeping the link back to each rule's id.
export function compileRules(state, resourceTypes = DEFAULT_RESOURCE_TYPES) {
  const s = normalizeState(state);
  if (!s.enabled) return [];
  const active = s.rules.filter((r) => isActive(s, r));
  const n = active.length;
  return active.map((rule, i) => {
    const requestHeader = { header: rule.header, operation: rule.operation };
    if (rule.operation !== "remove") requestHeader.value = rule.value;
    const condition = { resourceTypes: [...resourceTypes] };
    if (rule.scope === "regex") {
      condition.regexFilter = rule.regex;
      // Chrome's default changed in v118; pin it so behaviour doesn't depend on the version.
      condition.isUrlFilterCaseSensitive = false;
    }
    return {
      ruleId: rule.id,
      name: rule.name || rule.header,
      dnr: {
        id: i + 1,
        // Earlier rules in the list win when two rules touch the same header.
        priority: n - i,
        action: { type: "modifyHeaders", requestHeaders: [requestHeader] },
        condition,
      },
    };
  });
}

export function toDnrRules(state, resourceTypes) {
  return compileRules(state, resourceTypes).map((c) => c.dnr);
}

// JS approximation of Chrome's RE2 matching, for UI hints only. Case-insensitive
// to match compileRules. Run it off the main thread (see match.js): a user regex
// can backtrack catastrophically in JS even though RE2 accepts it.
export function regexMatches(regex, url) {
  try {
    return new RegExp(regex, "i").test(String(url).slice(0, LIMITS.url));
  } catch {
    return false;
  }
}

export function ruleMatchesUrl(rule, url) {
  if (rule.scope === "all") return /^(https?|wss?):/i.test(url || "");
  return regexMatches(rule.regex, url || "");
}

const ruleKey = (r) => JSON.stringify([r.id, r.name, r.header, r.value, r.operation, r.scope, r.regex]);

export function rulesEqual(a, b) {
  return a.length === b.length && a.every((r, i) => ruleKey(r) === ruleKey(b[i]) && r.enabled === b[i].enabled);
}

// True when b differs from a only in rules' enabled flags (e.g. a popup toggle).
export function sameExceptEnabled(a, b) {
  return a.length === b.length && a.every((r, i) => ruleKey(r) === ruleKey(b[i]));
}

// Three-way merge of enabled flags: keep the local value where the user changed
// it since `baseline`, otherwise take the value from `stored`.
export function mergeEnabled(baseline, local, stored) {
  const base = new Map(baseline.map((r) => [r.id, r]));
  const now = new Map(stored.map((r) => [r.id, r]));
  return local.map((r) => {
    const b = base.get(r.id);
    const s = now.get(r.id);
    return b && s && r.enabled === b.enabled ? { ...r, enabled: s.enabled } : { ...r };
  });
}
