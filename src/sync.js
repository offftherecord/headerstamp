import { compileRules, normalizeState, DEFAULT_RESOURCE_TYPES } from "./rules.js";

const message = (err) => String(err?.message || err);

// Applies stored rules to declarativeNetRequest. Dependencies are injected so
// this can be unit-tested with fakes.
export function createSync({ storage, dnr, action, resourceTypes = DEFAULT_RESOURCE_TYPES, log = console }) {
  let chain = Promise.resolve();
  let lastStatus;

  async function writeStatus(lastError, ruleErrors) {
    const json = JSON.stringify([lastError, ruleErrors]);
    if (json === lastStatus) return;
    await storage.set({ lastError, ruleErrors });
    lastStatus = json;
  }

  async function setBadge(text, color) {
    await action.setBadgeText({ text });
    await action.setBadgeBackgroundColor({ color });
  }

  async function removeAll() {
    const existing = await dnr.getDynamicRules();
    if (existing.length) await dnr.updateDynamicRules({ removeRuleIds: existing.map((r) => r.id) });
  }

  async function run() {
    try {
      const state = normalizeState(await storage.get(["enabled", "rules"]));
      const compiled = compileRules(state, resourceTypes);
      const existing = await dnr.getDynamicRules();
      let applied = compiled.length;
      const ruleErrors = {};
      try {
        await dnr.updateDynamicRules({
          removeRuleIds: existing.map((r) => r.id),
          addRules: compiled.map((c) => c.dnr),
        });
      } catch {
        // Chrome rejects the whole batch if any rule is bad and keeps the OLD
        // rules. Fail closed instead: clear everything, then add rules one at a
        // time so only the bad ones are left out.
        await removeAll();
        applied = 0;
        for (const c of compiled) {
          try {
            await dnr.updateDynamicRules({ addRules: [c.dnr] });
            applied++;
          } catch (err) {
            ruleErrors[c.ruleId] = message(err);
          }
        }
      }
      const failed = Object.keys(ruleErrors).length;
      await writeStatus(failed ? `${failed} rule(s) were rejected by Chrome and are not active.` : null, ruleErrors);
      if (!state.enabled) await setBadge("OFF", "#888888");
      else if (failed) await setBadge(applied ? String(applied) : "!", "#c62828");
      else await setBadge(applied ? String(applied) : "", "#2f6fde");
    } catch (err) {
      log.error("HeaderStamp: sync failed; turning all rules off", err);
      try {
        await removeAll();
      } catch {}
      try {
        await writeStatus(`Rules could not be applied, so all rules were turned off: ${message(err)}`, {});
      } catch {}
      try {
        await setBadge("ERR", "#c62828");
      } catch {}
    }
  }

  // Serialized so rapid storage changes can't interleave. run() never rejects.
  return function sync() {
    chain = chain.then(run);
    return chain;
  };
}
