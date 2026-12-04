import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toDnrRules, validateRule, validateHeaderName, newRule, normalizeState,
  ruleMatchesUrl, DEFAULT_RESOURCE_TYPES,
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

test("regex-scope rule uses regexFilter", () => {
  const [r] = toDnrRules({ rules: [base({ scope: "regex", regex: "^https://a\\.com/" })] });
  assert.equal(r.condition.regexFilter, "^https://a\\.com/");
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
});

test("rule validation", () => {
  assert.deepEqual(validateRule(base()), {});
  assert.ok(validateRule(base({ value: "" })).value);
  assert.ok(validateRule(base({ value: "a\r\nInjected: 1" })).value);
  assert.deepEqual(validateRule(base({ operation: "remove", value: "" })), {});
  assert.ok(validateRule(base({ scope: "regex", regex: "" })).regex);
  assert.ok(validateRule(base({ operation: "nope" })).operation);
});

test("normalizeState handles garbage", () => {
  assert.deepEqual(normalizeState(undefined), { enabled: true, rules: [] });
  assert.deepEqual(normalizeState({ rules: "x" }).rules, []);
});

test("ruleMatchesUrl", () => {
  assert.ok(ruleMatchesUrl(base(), "https://x.com/"));
  assert.ok(!ruleMatchesUrl(base(), "chrome://extensions"));
  const re = base({ scope: "regex", regex: "^https://httpbin\\.org/anything" });
  assert.ok(ruleMatchesUrl(re, "https://httpbin.org/anything/1"));
  assert.ok(!ruleMatchesUrl(re, "https://httpbin.org/headers"));
  assert.ok(!ruleMatchesUrl(base({ scope: "regex", regex: "(" }), "https://x"));
});
