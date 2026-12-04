import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toDnrRules, compileRules, validateRule, validateHeaderName, validateLimits, newRule, sanitizeRule,
  normalizeState, ruleMatchesUrl, regexMatches, riskWarnings, mergeEnabled, sameExceptEnabled,
  rulesEqual, looksSecret, DEFAULT_RESOURCE_TYPES, LIMITS,
} from "../src/rules.js";

const base = (o = {}) => newRule({ header: "X-Test", value: "hello", ...o });

test("all-scope rule has no URL filter and lists every resource type", () => {
  const [r] = toDnrRules({ enabled: true, rules: [base()] });
  assert.equal(r.id, 1);
  assert.equal(r.condition.regexFilter, undefined);
  assert.equal(r.condition.urlFilter, undefined);
  assert.deepEqual(r.condition.resourceTypes, DEFAULT_RESOURCE_TYPES);
  assert.ok(r.condition.resourceTypes.includes("main_frame"));
  assert.deepEqual(r.action, {
    type: "modifyHeaders",
    requestHeaders: [{ header: "X-Test", operation: "set", value: "hello" }],
  });
});

test("regex-scope rule uses regexFilter and pins case-insensitivity", () => {
  const [r] = toDnrRules({ rules: [base({ scope: "regex", regex: "^https://a\\.com/" })] });
  assert.equal(r.condition.regexFilter, "^https://a\\.com/");
  assert.equal(r.condition.isUrlFilterCaseSensitive, false);
});

test("compileRules links DNR rules back to rule ids", () => {
  const a = base({ name: "A" });
  const [c] = compileRules({ rules: [a] });
  assert.equal(c.ruleId, a.id);
  assert.equal(c.name, "A");
  assert.equal(c.dnr.id, 1);
});

test("disabled rules and global-off produce nothing", () => {
  assert.deepEqual(toDnrRules({ enabled: true, rules: [base({ enabled: false })] }), []);
  assert.deepEqual(toDnrRules({ enabled: false, rules: [base()] }), []);
});

test("invalid rules are skipped, ids stay sequential", () => {
  const out = toDnrRules({ rules: [base(), base({ header: "" }), base({ header: "X-B" })] });
  assert.deepEqual(out.map((r) => r.id), [1, 2]);
  assert.equal(out[1].action.requestHeaders[0].header, "X-B");
});

test("earlier rules get higher priority", () => {
  const out = toDnrRules({ rules: [base(), base({ header: "X-B" })] });
  assert.ok(out[0].priority > out[1].priority);
});

test("remove operation omits value", () => {
  const [r] = toDnrRules({ rules: [base({ operation: "remove", value: "" })] });
  assert.deepEqual(r.action.requestHeaders[0], { header: "X-Test", operation: "remove" });
});

test("custom resource types are passed through", () => {
  const [r] = toDnrRules({ rules: [base()] }, ["main_frame"]);
  assert.deepEqual(r.condition.resourceTypes, ["main_frame"]);
});

test("header name validation", () => {
  assert.equal(validateHeaderName("X-Debug_Id.1"), null);
  assert.ok(validateHeaderName(""));
  assert.ok(validateHeaderName("Bad Header"));
  assert.ok(validateHeaderName("X:Y"));
  assert.ok(validateHeaderName(["X-A"]), "arrays must not pass");
  assert.ok(validateHeaderName("X".repeat(LIMITS.header + 1)));
});

test("rule validation", () => {
  assert.deepEqual(validateRule(base()), {});
  assert.ok(validateRule(base({ value: "" })).value);
  assert.ok(validateRule(base({ value: "a\r\nInjected: 1" })).value);
  assert.deepEqual(validateRule(base({ operation: "remove", value: "" })), {});
  assert.ok(validateRule(base({ scope: "regex", regex: "" })).regex);
});

test("control characters other than tab are rejected in values", () => {
  for (const c of ["\0", "\x01", "\x1b", "\x7f", "\n"]) assert.ok(validateRule(base({ value: `a${c}b` })).value, JSON.stringify(c));
  assert.deepEqual(validateRule(base({ value: "a\tb" })), {});
});

test("sanitizeRule forces types and drops unknown keys", () => {
  // JSON.parse, like a real import, creates "__proto__" as an own key.
  const r = sanitizeRule(JSON.parse(`{
    "id": "x", "header": ["X-A"], "value": 123, "regex": {"a": 1}, "enabled": "false",
    "operation": "nope", "scope": "evil", "extra": "dropped", "__proto__": {"polluted": true}
  }`));
  assert.deepEqual(r, {
    id: "x", enabled: false, name: "", header: "", value: "", operation: "set", scope: "all", regex: "",
  });
  assert.equal({}.polluted, undefined);
  assert.equal(sanitizeRule("x"), null);
  assert.equal(sanitizeRule([1]), null);
  assert.equal(sanitizeRule(null), null);
});

test("wrongly typed imports never reach DNR", () => {
  const state = normalizeState({ rules: [{ header: ["X-A"], value: 123 }, { header: "X-B", value: { a: 1 } }] });
  assert.deepEqual(toDnrRules(state), []);
});

test("normalizeState handles garbage and duplicate ids", () => {
  assert.deepEqual(normalizeState(undefined), { enabled: true, rules: [] });
  assert.deepEqual(normalizeState({ rules: "x" }).rules, []);
  assert.deepEqual(normalizeState({ rules: ["x", 1, null] }).rules, []);
  assert.equal(normalizeState({ enabled: "no" }).enabled, true);
  assert.equal(normalizeState({ enabled: false }).enabled, false);
  const { rules } = normalizeState({ rules: [{ id: "a" }, { id: "a" }] });
  assert.notEqual(rules[0].id, rules[1].id);
  assert.equal(normalizeState({ lastError: "x" }).lastError, undefined);
});

test("validateLimits enforces Chrome's rule counts", () => {
  assert.equal(validateLimits({ rules: [base()] }), null);
  const many = Array.from({ length: LIMITS.regexRules + 1 }, () => base({ scope: "regex", regex: "^https://a/" }));
  assert.match(validateLimits({ rules: many }), /regex rules/);
  const disabled = many.map((r) => ({ ...r, enabled: false }));
  assert.equal(validateLimits({ rules: disabled }), null);
});

test("ruleMatchesUrl and regexMatches", () => {
  assert.ok(ruleMatchesUrl(base(), "https://x.com/"));
  assert.ok(!ruleMatchesUrl(base(), "chrome://extensions"));
  const re = base({ scope: "regex", regex: "^https://httpbin\\.org/anything" });
  assert.ok(ruleMatchesUrl(re, "https://httpbin.org/anything/1"));
  assert.ok(ruleMatchesUrl(re, "HTTPS://HTTPBIN.ORG/ANYTHING"), "case-insensitive like Chrome");
  assert.ok(!ruleMatchesUrl(re, "https://httpbin.org/headers"));
  assert.ok(!ruleMatchesUrl(base({ scope: "regex", regex: "(" }), "https://x"));
  assert.ok(!regexMatches("^.{3000}$", "a".repeat(3000)), "URLs are capped");
});

test("riskWarnings flags sensitive headers, secrets on all traffic and loose regexes", () => {
  assert.deepEqual(riskWarnings(base({ scope: "regex", regex: "^https://api\\.example\\.com/" })), []);
  assert.equal(riskWarnings(base()).length, 0);
  assert.ok(riskWarnings(base({ header: "Cookie", value: "a=b" })).length >= 2);
  assert.ok(riskWarnings(base({ value: "Bearer abc" })).some((w) => /every site/.test(w)));
  assert.ok(riskWarnings(base({ header: "Origin", operation: "remove", value: "" })).some((w) => /every site/.test(w)));
  assert.ok(riskWarnings(base({ header: "Sec-Fetch-Site" })).length >= 1);
  assert.ok(riskWarnings(base({ header: "X-Forwarded-Port" })).length >= 1);
});

test("rulesEqual / sameExceptEnabled", () => {
  const a = [base(), base({ header: "X-B" })];
  const toggled = a.map((r, i) => (i === 0 ? { ...r, enabled: false } : { ...r }));
  assert.ok(rulesEqual(a, a.map((r) => ({ ...r }))));
  assert.ok(!rulesEqual(a, toggled));
  assert.ok(sameExceptEnabled(a, toggled));
  assert.ok(!sameExceptEnabled(a, [a[0], { ...a[1], value: "changed" }]));
  assert.ok(!sameExceptEnabled(a, [a[0]]));
});

test("mergeEnabled keeps local toggles and takes remote ones", () => {
  const baseline = [base({ id: "a" }), base({ id: "b" }), base({ id: "c" })];
  // Locally: renamed a, toggled b off. Remotely (popup): toggled a off, b stays on.
  const local = [{ ...baseline[0], name: "renamed" }, { ...baseline[1], enabled: false }, newRule({ id: "new" })];
  const stored = [{ ...baseline[0], enabled: false }, baseline[1], baseline[2]];
  const merged = mergeEnabled(baseline, local, stored);
  assert.equal(merged[0].enabled, false, "remote toggle applied");
  assert.equal(merged[0].name, "renamed", "local edit kept");
  assert.equal(merged[1].enabled, false, "local toggle kept");
  assert.equal(merged[2].id, "new");
  assert.equal(merged.length, 3);
});

const regexWarns = (regex, o = {}) => riskWarnings(base({ scope: "regex", regex, ...o }));

test("regex warnings: anything not verifiably limited to one host warns", () => {
  const overBroad = [
    "example\\.com",
    "^.*",
    "^.*example\\.com",
    "^https://api\\.example\\.com/|.*",
    "^(https://api\\.example\\.com/|.*)",
    "^https://api.example.com/", // unescaped dots match api-example.com
    "^https://example\\.com", // matches example.com.evil.net
    "^https://[^/]*example\\.com/",
    "^https://([^/]+\\.)?example\\.com/",
    "^https?://\\S*\\.example\\.com/",
    "^https://.*\\.example\\.com/",
    "^https://example\\.com[/.]",
    "^https://example\\.com(/|.*)",
    "^https://example\\.com:.*",
  ];
  for (const re of overBroad) assert.ok(regexWarns(re).length > 0, re);
  assert.match(regexWarns("^https://a\\.com/|.*")[0], /top-level \|/);
  assert.match(regexWarns("example\\.com")[0], /anchored/);
});

test("regex warnings: single-host forms stay quiet", () => {
  const safe = [
    "^https://api\\.example\\.com/",
    "^https://example\\.com$",
    "^https:\\/\\/example\\.com\\/",
    "^https?://([a-z0-9-]+\\.)*example\\.com(:\\d+)?/",
    "^https://(?:[a-z0-9-]+\\.)*example\\.com/",
    "^(https|wss)://api\\.example\\.com(/|$)",
    "^http://127\\.0\\.0\\.1:[0-9]+/x",
    "^https://localhost:8080/",
  ];
  for (const re of safe) assert.deepEqual(regexWarns(re), [], re);
});

test("regex warnings: secrets over plain http", () => {
  assert.match(regexWarns("^http://api\\.example\\.com/", { value: "Bearer abc" })[0], /unencrypted/);
  assert.match(regexWarns("^https?://api\\.example\\.com/", { header: "Authorization", value: "x" }).at(-1), /unencrypted/);
  assert.deepEqual(regexWarns("^https://api\\.example\\.com/", { value: "Bearer abc" }), []);
});

test("looksSecret", () => {
  for (const v of ["Bearer x", "sk_live_abc", "ghp_abc", "user:hunter22", "eyJhbGci.eyJzdWIi", "a1b2c3d4e5f6g7h8"]) {
    assert.ok(looksSecret(v), v);
  }
  for (const v of ["hello", "debug", "no-cache", "staging-build", "1"]) assert.ok(!looksSecret(v), v);
});

test("invisible formatting characters are rejected", () => {
  assert.ok(validateRule(base({ value: "abc\u202Edef" })).value);
  assert.ok(validateRule(base({ name: "a\u200Bb" })).name);
  assert.ok(validateRule(base({ scope: "regex", regex: "^https://a\u202E\\.com/" })).regex);
  assert.ok(validateRule(base({ scope: "regex", regex: "^https://a\n/" })).regex);
});
