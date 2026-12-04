// End-to-end tests: load the real extension into Chromium and check what a
// local server actually receives. Run with `npm run test:e2e`.
// Set CHROMIUM_PATH to use a system Chromium instead of Playwright's build.
// (Branded Google Chrome 137+ ignores --load-extension; use Chromium.)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startServer } from "./server.js";
import { toDnrRules, newRule } from "../../src/rules.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
let ctx, sw, extId, srv;

const rule = (o) => newRule({ header: "X-Test", value: "hello", ...o });

async function waitFor(fn, { timeout = 5000, message = "condition" } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${message}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const dnrKey = (rules) =>
  JSON.stringify(rules.map((r) => [r.action.requestHeaders, r.condition.regexFilter ?? null]));

// Writes state to storage and waits until the service worker has applied it.
async function setState(state, expected = toDnrRules(state)) {
  await sw.evaluate((s) => chrome.storage.local.set(s), state);
  await waitFor(
    async () => dnrKey(await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules())) === dnrKey(expected),
    { message: "DNR rules to update" },
  );
}

const storage = () => sw.evaluate(() => chrome.storage.local.get(null));

before(async () => {
  srv = await startServer();
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  ctx = await chromium.launchPersistentContext("", {
    headless: true,
    ...(executablePath ? { executablePath } : { channel: "chromium" }),
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--disable-extensions-except=${root}`,
      `--load-extension=${root}`,
      "--disable-features=DisableLoadExtensionCommandLineSwitch",
    ],
  });
  sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  extId = new URL(sw.url()).host;
});

after(async () => {
  await ctx?.close();
  await srv?.close();
});

beforeEach(async () => {
  await sw.evaluate(() => chrome.storage.local.clear());
  await setState({ enabled: true, rules: [] });
  for (const p of ctx.pages()) await p.close();
  srv.clear();
});

test("all-traffic rule reaches navigation, cross-origin fetch, its preflight and websockets", async () => {
  await setState({ enabled: true, rules: [rule()] });
  const page = await ctx.newPage();
  await page.goto(`${srv.origin}/page`);
  const status = await page.evaluate(async (cross) => {
    const r = await fetch(`${cross}/api`, { headers: { "X-Page": "1" } });
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${cross.replace("http", "ws")}/ws`);
      ws.onopen = () => {
        ws.close();
        resolve();
      };
      ws.onerror = reject;
    });
    return r.status;
  }, srv.cross);
  assert.equal(status, 200);
  const nav = srv.find((r) => r.path === "/page")[0];
  assert.equal(nav.headers["x-test"], "hello", "main_frame");
  const [preflight] = srv.find((r) => r.path === "/api" && r.kind === "preflight");
  assert.equal(preflight.headers["x-test"], "hello", "preflight");
  assert.equal(preflight.headers["access-control-request-headers"], "x-page", "added header does not join the preflight");
  const [get] = srv.find((r) => r.path === "/api" && r.kind === "http");
  assert.equal(get.headers["x-test"], "hello", "cross-origin fetch");
  const [ws] = srv.find((r) => r.kind === "websocket");
  assert.equal(ws.headers["x-test"], "hello", "websocket handshake");
});

test("regex scope matches case-insensitively and leaves other URLs alone", async () => {
  await setState({ enabled: true, rules: [rule({ scope: "regex", regex: "^http://127\\.0\\.0\\.1:[0-9]+/ANYTHING" })] });
  const page = await ctx.newPage();
  await page.goto(`${srv.origin}/page`);
  await page.evaluate(async (cross) => {
    await fetch(`${cross}/anything/1`);
    await fetch(`${cross}/other`);
  }, srv.cross);
  assert.equal(srv.find((r) => r.path === "/anything/1")[0].headers["x-test"], "hello");
  assert.equal(srv.find((r) => r.path === "/other")[0].headers["x-test"], undefined);
  assert.equal(srv.find((r) => r.path === "/page")[0].headers["x-test"], undefined);
});

test("remove operation strips a header the page set", async () => {
  await setState({ enabled: true, rules: [rule({ header: "X-Page", operation: "remove", value: "" })] });
  const page = await ctx.newPage();
  await page.goto(`${srv.origin}/page`);
  await page.evaluate(() => fetch("/same", { headers: { "X-Page": "1" } }));
  assert.equal(srv.find((r) => r.path === "/same")[0].headers["x-page"], undefined);
});

test("master switch off removes every rule and shows OFF", async () => {
  await setState({ enabled: false, rules: [rule()] }, []);
  const page = await ctx.newPage();
  await page.goto(`${srv.origin}/page`);
  assert.equal(srv.find((r) => r.path === "/page")[0].headers["x-test"], undefined);
  assert.equal(await sw.evaluate(() => chrome.action.getBadgeText({})), "OFF");
});

test("a rule Chrome rejects is isolated; the others still apply", async () => {
  const good = rule({ header: "X-Good" });
  // Valid in JS but not in RE2, written straight to storage to bypass the UI check.
  const bad = rule({ header: "X-Bad", scope: "regex", regex: "^http://(?=x)" });
  await setState({ enabled: true, rules: [good, bad] }, toDnrRules({ rules: [good] }));
  const s = await waitFor(async () => {
    const st = await storage();
    return st.ruleErrors?.[bad.id] && st;
  }, { message: "ruleErrors" });
  assert.match(s.lastError, /1 rule/);
  const page = await ctx.newPage();
  await page.goto(`${srv.origin}/page`);
  assert.equal(srv.find((r) => r.path === "/page")[0].headers["x-good"], "hello");
});

test("saving the options page keeps a toggle made in the popup meanwhile", async () => {
  await setState({ enabled: true, rules: [rule({ id: "a" }), rule({ id: "b", header: "X-B" })] });
  const options = await ctx.newPage();
  await options.goto(`chrome-extension://${extId}/src/options.html`);
  await options.locator('[data-id="a"] [data-field="name"]').fill("renamed"); // unsaved edit

  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/src/popup.html`);
  await popup.locator('li[data-id="b"] label.switch').click();
  await waitFor(async () => (await storage()).rules.find((r) => r.id === "b").enabled === false, { message: "popup toggle" });

  await options.locator("#save").click();
  await options.locator("#status", { hasText: "Saved." }).waitFor();
  const { rules } = await storage();
  assert.equal(rules.find((r) => r.id === "a").name, "renamed");
  assert.equal(rules.find((r) => r.id === "b").enabled, false, "popup toggle survived the save");
});

test("import shows a preview, adds rules disabled and leaves the master switch alone", async () => {
  await setState({ enabled: false, rules: [] }, []);
  const options = await ctx.newPage();
  await options.goto(`chrome-extension://${extId}/src/options.html`);
  const file = { enabled: true, rules: [{ header: "Cookie", value: "session=x", enabled: true, scope: "all" }] };
  await options.locator("#import-file").setInputFiles({
    name: "rules.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)),
  });
  const dialog = options.locator("#import-dialog");
  await dialog.waitFor();
  assert.match(await dialog.locator("td.notes").textContent(), /sensitive header/);
  await dialog.getByRole("button", { name: "Add to my rules" }).click();
  assert.equal(await options.locator('[data-field="enabled"]').isChecked(), false);
  await options.locator("#save").click();
  await options.locator("#status", { hasText: "Saved." }).waitFor();
  const st = await storage();
  assert.equal(st.enabled, false, "master switch untouched");
  assert.equal(st.rules[0].enabled, false);
  assert.equal(st.rules[0].header, "Cookie");
});

test("export can leave out header values", async () => {
  await setState({ enabled: true, rules: [rule({ value: "secret-token" })] });
  const options = await ctx.newPage();
  await options.goto(`chrome-extension://${extId}/src/options.html`);
  await options.locator("#export").click();
  const [download] = await Promise.all([
    options.waitForEvent("download"),
    options.getByRole("button", { name: "Export without values" }).click(),
  ]);
  const chunks = [];
  for await (const c of await download.createReadStream()) chunks.push(c);
  const json = JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(json.rules[0].header, "X-Test");
  assert.equal(json.rules[0].value, "");
});

test("a catastrophic regex in the tester times out without freezing the page", async () => {
  await setState({ enabled: true, rules: [rule({ id: "r", scope: "regex", regex: "^http://x/(a+)+$" })] });
  const options = await ctx.newPage();
  await options.goto(`chrome-extension://${extId}/src/options.html`);
  await options.locator('[data-id="r"] [data-test-url]').fill(`http://x/${"a".repeat(40)}!`);
  await options.locator('[data-id="r"] [data-test-result]', { hasText: "timed out" }).waitFor({ timeout: 3000 });
  const t = Date.now();
  assert.equal(await options.evaluate(() => 1 + 1), 2);
  assert.ok(Date.now() - t < 1000, "page stays responsive");
});
