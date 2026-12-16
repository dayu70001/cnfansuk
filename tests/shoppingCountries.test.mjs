import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function loadTs(relativePath, dependencies = {}) {
  const source = fs.readFileSync(path.join(root, relativePath), "utf8");
  const loaded = { exports: {} };
  vm.runInNewContext(ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }), {
    module: loaded,
    exports: loaded.exports,
    require: (specifier) => {
      if (dependencies[specifier]) return dependencies[specifier];
      throw new Error(`Unexpected test dependency ${specifier} in ${relativePath}`);
    },
  });
  return loaded.exports;
}

const checkoutCountries = loadTs("lib/checkoutCountries.ts");
const shoppingCountries = loadTs("lib/shoppingCountries.ts", { "./checkoutCountries": checkoutCountries });

test("the worldwide shopping catalogue contains unique ISO alpha-2 and alpha-3 records", () => {
  assert.equal(shoppingCountries.shoppingCountries.length, 249);
  assert.equal(new Set(shoppingCountries.shoppingCountries.map(({ code }) => code)).size, 249);
  assert.equal(new Set(shoppingCountries.shoppingCountries.map(({ alpha3 }) => alpha3)).size, 249);
  assert.equal(JSON.stringify(shoppingCountries.shoppingCountries.map(({ name }) => name)), JSON.stringify([...shoppingCountries.shoppingCountries].map(({ name }) => name).sort((left, right) => left.localeCompare(right))));
  for (const country of shoppingCountries.shoppingCountries) {
    assert.match(country.code, /^[A-Z]{2}$/);
    assert.match(country.alpha3, /^[A-Z]{3}$/);
    assert.ok(country.name);
    assert.ok(["GBP", "EUR", "USD"].includes(country.currency));
  }
});

test("all 249 country names and ISO codes search to exactly one correct shopping region", () => {
  let checks = 0;
  for (const country of shoppingCountries.shoppingCountries) {
    for (const query of [country.name, country.code, country.alpha3]) {
      const result = shoppingCountries.searchShoppingCountries(query);
      assert.equal(result[0]?.code, country.code, `${query} ranks ${country.code} first`);
      assert.equal(new Set(result.map(({ code }) => code)).size, result.length, `${query} has unique country results`);
      checks += 1;
    }
  }
  assert.equal(checks, 747);
});

test("all configured global shopping-country aliases resolve without expanding Checkout destinations", () => {
  let aliasChecks = 0;
  for (const country of shoppingCountries.shoppingCountries) {
    for (const alias of country.aliases) {
      const results = shoppingCountries.searchShoppingCountries(alias);
      assert.equal(results[0]?.code, country.code, `${alias} ranks ${country.code} first`);
      assert.equal(new Set(results.map(({ code }) => code)).size, results.length, `${alias} has no duplicate countries`);
      aliasChecks += 1;
    }
  }
  assert.ok(aliasChecks >= 85, `expected broad alias coverage, saw ${aliasChecks}`);
  assert.equal(checkoutCountries.checkoutCountries.length, 29);
  assert.equal(JSON.stringify(checkoutCountries.checkoutCountries.map(({ code }) => code).filter((code) => !shoppingCountries.getShoppingCountry(code))), "[]");
  assert.equal(checkoutCountries.getCheckoutCountryName("CA"), "", "Canada remains outside online Checkout destinations");
  for (const code of checkoutCountries.checkoutCountries.map(({ code }) => code)) {
    assert.equal(shoppingCountries.getShoppingCountryCheckoutPrefill(code, true)?.code, code, `${code} can prefill only when confirmed`);
    assert.equal(shoppingCountries.getShoppingCountryCheckoutPrefill(code, false), null, `${code} IP recommendation cannot prefill delivery`);
  }
  for (const code of ["CH", "NO", "MC", "CA", "AU", "JP"]) assert.equal(shoppingCountries.getShoppingCountryCheckoutPrefill(code, true), null, `${code} stays outside Checkout`);
});

test("explicit country and region policy maps UK to GBP, Europe to EUR and all other ISO locations to USD", () => {
  assert.equal(shoppingCountries.getShoppingCurrency("GB"), "GBP");
  for (const code of ["FR", "DE", "IT", "ES", "PL", "SE", "DK", "CH", "NO", "MC", "AX", "FO", "GI", "GG", "IM", "JE", "SJ", "AD", "AL", "AM", "AZ", "BA", "BY", "GE", "IS", "LI", "MD", "ME", "MK", "RU", "SM", "TR", "UA", "VA"]) {
    assert.equal(shoppingCountries.getShoppingCurrency(code), "EUR", `${code} is explicitly mapped to EUR`);
  }
  for (const code of ["US", "CA", "AU", "JP", "GL", "HK"]) assert.equal(shoppingCountries.getShoppingCurrency(code), "USD", `${code} is USD`);
  for (const code of ["", "ZZ", "UK", "XK"]) assert.equal(shoppingCountries.getShoppingCurrency(code), null, `${code} is not an ISO shopping country`);
});

test("accent and punctuation normalization and local flag rendering are deterministic", () => {
  assert.equal(shoppingCountries.searchShoppingCountries("  CÔTE D’IVOIRE ")[0]?.code, "CI");
  assert.equal(shoppingCountries.searchShoppingCountries("U.S.A.")[0]?.code, "US");
  assert.equal(shoppingCountries.searchShoppingCountries("Deutschland")[0]?.code, "DE");
  assert.equal(shoppingCountries.getCountryFlagEmoji("GB"), "🇬🇧");
  assert.equal(shoppingCountries.getCountryFlagEmoji(null), "🌐");
});
