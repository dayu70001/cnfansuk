import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function loadTs(relativePath, dependencies = {}, contextValues = {}) {
  const source = fs.readFileSync(path.join(root, relativePath), "utf8");
  const loaded = { exports: {} };
  vm.runInNewContext(ts.transpile(source, { module: ts.ModuleKind.CommonJS }), {
    module: loaded,
    exports: loaded.exports,
    require: (specifier) => {
      if (dependencies[specifier]) return dependencies[specifier];
      throw new Error(`Unexpected test dependency ${specifier} in ${relativePath}`);
    },
    ...contextValues,
  });
  return loaded.exports;
}

function makeWindow(initial = {}, { blocked = false } = {}) {
  const values = new Map(Object.entries(initial));
  const listeners = new Map();
  const localStorage = {
    getItem(key) { if (blocked) throw new Error("storage unavailable"); return values.get(key) ?? null; },
    setItem(key, value) { if (blocked) throw new Error("storage unavailable"); values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
  return {
    values,
    listeners,
    window: {
      localStorage,
      addEventListener(type, callback) { listeners.set(type, [...(listeners.get(type) || []), callback]); },
      dispatchEvent(event) { for (const callback of listeners.get(event.type) || []) callback(event); return true; },
      setTimeout,
      clearTimeout,
    },
    Event: class Event { constructor(type) { this.type = type; } },
  };
}

function loadPreferences(win) {
  const preferences = loadTs("lib/shoppingPreferences.ts", {
    "react": { useSyncExternalStore() { throw new Error("Hook should not run in store tests"); } },
    "./currency": { CURRENCY_STORAGE_KEY: "cnfans_currency", normaliseCurrency: (value) => value === "EUR" || value === "€" ? "EUR" : value === "USD" || value === "$" ? "USD" : "GBP" },
    "./shoppingCountries": { getShoppingCurrency: (code) => code === "GB" ? "GBP" : ["FR", "DE", "ES", "CH", "NO", "MC"].includes(code) ? "EUR" : ["US", "CA"].includes(code) ? "USD" : null, getShoppingCountry: (code) => {
      const table = { GB: { code: "GB", currency: "GBP" }, FR: { code: "FR", currency: "EUR" }, DE: { code: "DE", currency: "EUR" }, ES: { code: "ES", currency: "EUR" }, US: { code: "US", currency: "USD" }, CA: { code: "CA", currency: "USD" } };
      return table[String(code || "").toUpperCase()] || null;
    } },
  }, win);
  preferences.subscribeShoppingPreferences(() => {});
  return preferences;
}

test("legacy currency is retained without guessing a country", () => {
  const win = makeWindow({ cnfans_currency: "EUR" });
  const preferences = loadPreferences(win);
  const state = preferences.getShoppingPreferencesSnapshot();
  assert.equal(state.ready, true);
  assert.equal(state.currency, "EUR");
  assert.equal(state.countryCode, null);
  assert.equal(state.confirmedCountry, false);
  assert.equal(state.legacyCurrency, true);
  preferences.setShoppingRegionSuggestion("US");
  assert.equal(preferences.getShoppingPreferencesSnapshot().suggestedCountryCode, "US");
  assert.equal(preferences.getShoppingPreferencesSnapshot().currency, "EUR");
});

test("a confirmed country and independently selected currency persist and recover on refresh", () => {
  const win = makeWindow();
  const firstTab = loadPreferences(win);
  assert.equal(firstTab.saveShoppingCountryPreference("FR", "GBP"), true);
  const record = JSON.parse(win.values.get("cnfans_shopping_preferences_v1"));
  assert.deepEqual({ countryCode: record.countryCode, currency: record.currency, confirmedCountry: record.confirmedCountry }, {
    countryCode: "FR", currency: "GBP", confirmedCountry: true,
  });
  assert.equal(win.values.get("cnfans_currency"), "GBP", "legacy mirror follows the authoritative record");

  const refreshed = loadPreferences(win).getShoppingPreferencesSnapshot();
  assert.equal(refreshed.countryCode, "FR");
  assert.equal(refreshed.currency, "GBP");
  assert.equal(refreshed.confirmedCountry, true);
  assert.equal(refreshed.firstPromptHandled, true);
});

test("IP country recommendations never change selected currency or overwrite a saved choice", () => {
  const win = makeWindow();
  const preferences = loadPreferences(win);
  preferences.getShoppingPreferencesSnapshot();
  preferences.setShoppingRegionSuggestion("FR");
  assert.equal(preferences.getShoppingPreferencesSnapshot().currency, "GBP");
  assert.equal(preferences.saveShoppingCountryPreference("US", "GBP"), true);
  preferences.setShoppingRegionSuggestion("DE");
  const final = preferences.getShoppingPreferencesSnapshot();
  assert.equal(final.countryCode, "US");
  assert.equal(final.currency, "GBP");
  assert.equal(final.suggestedCountryCode, "US");
  assert.equal(final.confirmedCountry, true);
});

test("editing and dismissing a first prompt leaves the prior currency and country unmodified", () => {
  const win = makeWindow();
  const preferences = loadPreferences(win);
  preferences.getShoppingPreferencesSnapshot();
  preferences.setShoppingRegionSuggestion("FR");
  assert.equal(preferences.getShoppingPreferencesSnapshot().currency, "GBP");
  preferences.markShoppingRegionPromptHandled();
  const saved = JSON.parse(win.values.get("cnfans_shopping_preferences_v1"));
  assert.equal(saved.countryCode, null);
  assert.equal(saved.confirmedCountry, false);
  assert.equal(saved.currency, "GBP");
  assert.equal(saved.firstPromptHandled, true);
  const restored = loadPreferences(win).getShoppingPreferencesSnapshot();
  assert.equal(restored.confirmedCountry, false);
  assert.equal(restored.firstPromptHandled, true);
  assert.equal(restored.currency, "GBP");
  assert.equal(restored.suggestedCountryCode, "FR");
});

test("changing the browsing currency preserves the confirmed shopping country", () => {
  const win = makeWindow();
  const preferences = loadPreferences(win);
  assert.equal(preferences.saveShoppingCountryPreference("FR", "EUR"), true);
  preferences.setShoppingCurrencyPreference("GBP");
  const saved = preferences.getShoppingPreferencesSnapshot();
  assert.equal(saved.countryCode, "FR");
  assert.equal(saved.currency, "GBP");
  assert.equal(saved.confirmedCountry, true);
  assert.equal(JSON.parse(win.values.get("cnfans_shopping_preferences_v1")).currency, "GBP");
});

test("persisted France plus GBP is not normalized back to France's EUR recommendation", () => {
  const win = makeWindow({
    cnfans_shopping_preferences_v1: JSON.stringify({ version: 1, countryCode: "FR", currency: "GBP", confirmedCountry: true, firstPromptHandled: true }),
    cnfans_currency: "GBP",
  });
  const preferences = loadPreferences(win).getShoppingPreferencesSnapshot();
  assert.equal(preferences.countryCode, "FR");
  assert.equal(preferences.currency, "GBP");
});

test("country and currency preferences reopen immediately while only the WhatsApp cooldown is active", () => {
  const classes = new Set();
  const document = {
    visibilityState: "visible",
    documentElement: {
      classList: {
        contains: (name) => classes.has(name),
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        toggle: (name, force) => {
          if (force) classes.add(name);
          else classes.delete(name);
        },
      },
    },
    querySelector: () => null,
    activeElement: null,
  };
  const win = makeWindow();
  let timeoutId = 0;
  win.document = document;
  win.HTMLElement = class HTMLElement {};
  win.HTMLInputElement = class HTMLInputElement extends win.HTMLElement {};
  win.HTMLTextAreaElement = class HTMLTextAreaElement extends win.HTMLElement {};
  win.HTMLSelectElement = class HTMLSelectElement extends win.HTMLElement {};
  win.window.setTimeout = () => ++timeoutId;
  win.window.clearTimeout = () => {};
  const preferences = loadPreferences(win);

  const savedChoices = [
    ["GB", "GBP"], ["FR", "EUR"], ["ES", "EUR"], ["US", "USD"], ["US", "GBP"],
    null, null, null, ["FR", "GBP"], null,
  ];

  for (let round = 1; round <= 10; round += 1) {
    preferences.announceShoppingPreferencesModal(false);
    assert.equal(classes.has("country-currency-modal-open"), false, `round ${round} closed the modal`);
    assert.equal(classes.has("country-currency-modal-cooldown"), true, `round ${round} starts WhatsApp coordination cooldown`);
    assert.equal(preferences.hasBlockingShoppingOverlay(), false, `round ${round} cooldown does not block the next user open`);

    preferences.announceShoppingPreferencesModal(true);
    assert.equal(classes.has("country-currency-modal-cooldown"), false, `round ${round} clears stale cooldown when reopened`);
    assert.equal(classes.has("country-currency-modal-open"), true, `round ${round} opens the preferences modal`);
    assert.equal(preferences.hasBlockingShoppingOverlay(), true, `round ${round} an actually open modal still blocks competing overlays`);

    const choice = savedChoices[round - 1];
    if (choice) assert.equal(preferences.saveShoppingCountryPreference(choice[0], choice[1]), true, `round ${round} saves its country and currency`);
    if (round === 5) preferences.setShoppingCurrencyPreference("EUR");
    // Empty choice rounds model dismiss/cancel/restore: absent an explicit save,
    // the previously persisted values remain authoritative.
    preferences.announceShoppingPreferencesModal(false);
    assert.equal(preferences.hasBlockingShoppingOverlay(), false, `round ${round} closes without leaving an active overlay`);
  }

  const final = preferences.getShoppingPreferencesSnapshot();
  assert.equal(final.countryCode, "FR", "the last saved country survives ten open/close cycles");
  assert.equal(final.currency, "GBP", "a non-default currency survives the final reopen and dismiss");
  assert.equal(JSON.parse(win.values.get("cnfans_shopping_preferences_v1")).countryCode, "FR");
  assert.equal(JSON.parse(win.values.get("cnfans_shopping_preferences_v1")).currency, "GBP");
});

test("cross-tab storage changes synchronize the unified preference snapshot", () => {
  const win = makeWindow();
  const preferences = loadPreferences(win);
  preferences.getShoppingPreferencesSnapshot();
  win.values.set("cnfans_shopping_preferences_v1", JSON.stringify({ version: 1, countryCode: "US", currency: "USD", confirmedCountry: true, firstPromptHandled: true }));
  for (const callback of win.listeners.get("storage") || []) callback({ key: "cnfans_shopping_preferences_v1" });
  const next = preferences.getShoppingPreferencesSnapshot();
  assert.equal(next.countryCode, "US");
  assert.equal(next.currency, "USD");
  assert.equal(next.confirmedCountry, true);
});

test("blocked localStorage does not block browsing and preference updates remain in memory", () => {
  const win = makeWindow({}, { blocked: true });
  const preferences = loadPreferences(win);
  assert.equal(preferences.getShoppingPreferencesSnapshot().ready, true);
  assert.equal(preferences.saveShoppingCountryPreference("FR", "GBP"), true);
  const current = preferences.getShoppingPreferencesSnapshot();
  assert.equal(current.countryCode, "FR");
  assert.equal(current.currency, "GBP");
});
