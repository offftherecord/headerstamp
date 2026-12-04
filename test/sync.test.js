import { test } from "node:test";
import assert from "node:assert/strict";
import { createSync } from "../src/sync.js";
import { newRule } from "../src/rules.js";

// Minimal fakes for chrome.storage.local, chrome.declarativeNetRequest and chrome.action.
function fakes({ rules = [], enabled = true, reject = () => null, failGet = false } = {}) {
  const store = { rules, enabled };
  const writes = [];
  let dynamic = [];
  const storage = {
    async get(keys) {
      return Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]]));
    },
    async set(obj) {
      writes.push(obj);
      Object.assign(store, obj);
    },
  };
  const dnr = {
    async getDynamicRules() {
      if (failGet) throw new Error("boom");
      return dynamic.map((r) => ({ ...r }));
    },
    async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
      for (const r of addRules) {
        const msg = reject(r);
        if (msg) throw new Error(msg); // atomic: nothing changes
      }
      dynamic = dynamic.filter((r) => !removeRuleIds.includes(r.id)).concat(addRules);
    },
  };
  const badge = {};
  const action = {
    async setBadgeText({ text }) { badge.text = text; },
    async setBadgeBackgroundColor({ color }) { badge.color = color; },
  };
  return { store, writes, storage, dnr, action, badge, dynamic: () => dynamic };
}

const quiet = { error() {} };
const rule = (o) => newRule({ header: "X-Test", value: "v", ...o });

test("applies rules, clears errors and shows the count", async () => {
  const f = fakes({ rules: [rule(), rule({ header: "X-B" })] });
  await createSync({ ...f, log: quiet })();
  assert.equal(f.dynamic().length, 2);
  assert.equal(f.badge.text, "2");
  assert.equal(f.store.lastError, null);
  assert.deepEqual(f.store.ruleErrors, {});
});

test("replaces old rules instead of accumulating", async () => {
  const f = fakes({ rules: [rule()] });
  const sync = createSync({ ...f, log: quiet });
  await sync();
  f.store.rules = [rule({ header: "X-New" })];
  await sync();
  assert.deepEqual(f.dynamic().map((r) => r.action.requestHeaders[0].header), ["X-New"]);
});

test("a rejected rule is isolated: others apply, old rules are gone, error is recorded", async () => {
  const good = rule({ header: "X-Good" });
  const bad = rule({ header: "X-Bad" });
  const f = fakes({ rules: [rule({ header: "X-Old" })] });
  const sync = createSync({ ...f, log: quiet });
  await sync();
  f.store.rules = [good, bad];
  f.dnr.updateDynamicRules = ((orig) => (arg) => {
    if (arg.addRules?.some((r) => r.action.requestHeaders[0].header === "X-Bad")) {
      return Promise.reject(new Error("bad rule"));
    }
    return orig(arg);
  })(f.dnr.updateDynamicRules);
  await sync();
  assert.deepEqual(f.dynamic().map((r) => r.action.requestHeaders[0].header), ["X-Good"]);
  assert.deepEqual(f.store.ruleErrors, { [bad.id]: "bad rule" });
  assert.match(f.store.lastError, /1 rule/);
  assert.equal(f.badge.text, "1");
  assert.equal(f.badge.color, "#c62828");
});

test("a total failure fails closed with an ERR badge", async () => {
  const f = fakes({ rules: [rule()] });
  const sync = createSync({ ...f, log: quiet });
  await sync();
  assert.equal(f.dynamic().length, 1);
  f.store.rules = [rule({ header: "X-Other" })];
  let calls = 0;
  const realGet = f.dnr.getDynamicRules;
  f.dnr.getDynamicRules = () => (++calls === 1 ? Promise.reject(new Error("boom")) : realGet());
  await sync();
  assert.equal(f.dynamic().length, 0, "old rules removed");
  assert.equal(f.badge.text, "ERR");
  assert.match(f.store.lastError, /turned off: boom/);
});

test("global off shows OFF and removes rules", async () => {
  const f = fakes({ rules: [rule()], enabled: false });
  await createSync({ ...f, log: quiet })();
  assert.equal(f.dynamic().length, 0);
  assert.equal(f.badge.text, "OFF");
});

test("status is only written when it changes", async () => {
  const f = fakes({ rules: [rule()] });
  const sync = createSync({ ...f, log: quiet });
  await sync();
  await sync();
  await sync();
  assert.equal(f.writes.length, 1);
});

test("concurrent syncs run one at a time, in order", async () => {
  const f = fakes({ rules: [rule()] });
  let running = 0;
  let maxRunning = 0;
  const realUpdate = f.dnr.updateDynamicRules;
  f.dnr.updateDynamicRules = async (arg) => {
    running++;
    maxRunning = Math.max(maxRunning, running);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    return realUpdate(arg);
  };
  const sync = createSync({ ...f, log: quiet });
  await Promise.all([sync(), sync(), sync()]);
  assert.equal(maxRunning, 1);
  assert.equal(f.dynamic().length, 1);
});
