import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const countrySource = fs.readFileSync(path.join(root, "lib/checkoutCountries.ts"), "utf8");
const countryModule = { exports: {} };
vm.runInNewContext(ts.transpile(countrySource, { module: ts.ModuleKind.CommonJS }), {
  module: countryModule,
  exports: countryModule.exports,
});
const countries = countryModule.exports;

const expectedCountries = [
  ["AT", "AUT", "Austria", ["Österreich", "Oesterreich"]],
  ["BE", "BEL", "Belgium", ["Belgique", "België", "Belgie", "Belgien"]],
  ["BG", "BGR", "Bulgaria", ["Bulgaria"]],
  ["HR", "HRV", "Croatia", ["Hrvatska"]],
  ["CY", "CYP", "Cyprus", ["Kypros"]],
  ["CZ", "CZE", "Czechia", ["Czech Republic", "Czech"]],
  ["DK", "DNK", "Denmark", ["Danmark"]],
  ["EE", "EST", "Estonia", ["Eesti"]],
  ["FI", "FIN", "Finland", ["Suomi"]],
  ["FR", "FRA", "France", ["France"]],
  ["DE", "DEU", "Germany", ["GER", "Deutschland"]],
  ["GR", "GRC", "Greece", ["GRE", "Hellas", "Ellada"]],
  ["HU", "HUN", "Hungary", ["Magyarország", "Magyarorszag"]],
  ["IE", "IRL", "Ireland", ["Eire", "Éire", "Republic of Ireland"]],
  ["IT", "ITA", "Italy", ["Italia"]],
  ["LV", "LVA", "Latvia", ["LAT", "Latvija"]],
  ["LT", "LTU", "Lithuania", ["LIT", "Lietuva"]],
  ["LU", "LUX", "Luxembourg", ["Luxemburg", "Lëtzebuerg"]],
  ["MT", "MLT", "Malta", ["Malta"]],
  ["NL", "NLD", "Netherlands", ["NED", "Holland", "Nederland"]],
  ["PL", "POL", "Poland", ["Polska"]],
  ["PT", "PRT", "Portugal", ["POR", "Portugal"]],
  ["RO", "ROU", "Romania", ["ROM", "România", "Romania"]],
  ["SK", "SVK", "Slovakia", ["Slovensko", "Slovak Republic"]],
  ["SI", "SVN", "Slovenia", ["SLO", "Slovenija"]],
  ["ES", "ESP", "Spain", ["España", "Espana"]],
  ["SE", "SWE", "Sweden", ["Sverige"]],
  ["GB", "GBR", "United Kingdom", ["UK", "U.K.", "Britain", "Great Britain", "England", "Scotland", "Wales", "Northern Ireland"]],
  ["US", "USA", "United States", ["U.S.", "U.S.A.", "America", "United States of America"]],
];

const codesFor = (query) => countries.searchCheckoutCountries(query).map(({ code }) => code);

test("all 29 confirmed checkout destinations have the approved ISO and alias metadata and exclude CH, NO, MC", () => {
  assert.equal(countries.checkoutCountries.length, 29);
  assert.equal(
    JSON.stringify(countries.checkoutCountries.map(({ code, alpha3, name, aliases }) => [code, alpha3, name, [...aliases]])),
    JSON.stringify(expectedCountries),
  );
  assert.equal(new Set(countries.checkoutCountries.map(({ code }) => code)).size, 29);
  for (const removedCode of ["CH", "NO", "MC"]) {
    assert.equal(countries.getCheckoutCountryName(removedCode), "", `${removedCode} is removed from checkoutCountries`);
    assert.ok(!countries.checkoutCountries.some(({ code }) => code === removedCode), `${removedCode} is not selectable`);
  }
  for (const removedQuery of ["Switzerland", "Schweiz", "CH", "CHE", "Norway", "Norge", "NO", "NOR", "Monaco", "MC", "MCO"]) {
    assert.ok(!codesFor(removedQuery).some((code) => ["CH", "NO", "MC"].includes(code)), `${removedQuery} never resolves to CH/NO/MC`);
  }
  assert.deepEqual([...countries.checkoutCountries].map(({ name }) => name),
    [...countries.checkoutCountries].map(({ name }) => name).sort((left, right) => left.localeCompare(right)));
});

test("every full English name, ISO alpha-2 code, and ISO alpha-3 code finds the correct country", () => {
  let checks = 0;
  for (const [code, alpha3, name] of expectedCountries) {
    for (const query of [name, code, alpha3]) {
      assert.equal(codesFor(query)[0], code, `${query} should rank ${code} first`);
      checks += 1;
    }
  }
  assert.equal(checks, 87);
});

test("every configured alias resolves to its country and never creates a new destination", () => {
  let checks = 0;
  for (const [code, , , aliases] of expectedCountries) {
    for (const alias of aliases) {
      const resultCodes = codesFor(alias);
      assert.equal(resultCodes[0], code, `${alias} should rank ${code} first`);
      assert.equal(new Set(resultCodes).size, resultCodes.length, `${alias} has no duplicate country results`);
      checks += 1;
    }
  }
  assert.equal(checks, expectedCountries.reduce((total, [, , , aliases]) => total + aliases.length, 0));
  assert.equal(countries.getCheckoutCountryName("UK"), "", "aliases are not accepted as stored ISO values");
  assert.equal(countries.getCheckoutCountryName("USA"), "", "only two-letter country codes resolve for saved fields");
});

test("search is case, punctuation, and accent insensitive with exact ISO priority", () => {
  const cases = [
    [" be ", "BE"], ["BEL", "BE"], ["U.K.", "GB"], ["gb", "GB"], ["GBR", "GB"],
    ["USA", "US"], ["U.S.A.", "US"], ["America", "US"], ["GER", "DE"], ["Deutschland", "DE"],
    ["NED", "NL"], ["Holland", "NL"], ["España", "ES"], ["Espana", "ES"],
    ["CZE", "CZ"], ["Czech Republic", "CZ"], ["ÖSTERREICH", "AT"], [" Magyarorszag ", "HU"],
  ];
  for (const [query, expectedCode] of cases) assert.equal(codesFor(query)[0], expectedCode, query);
  assert.equal(countries.normaliseCountrySearch("  U.K. "), countries.normaliseCountrySearch("uk"));
  assert.equal(countries.normaliseCountrySearch("España"), countries.normaliseCountrySearch("Espana"));
  assert.equal(codesFor("belg")[0], "BE", "country-name prefixes are supported");
  assert.equal(codesFor("gium")[0], "BE", "country-name partial matches are supported");
  assert.equal(JSON.stringify(countries.searchCheckoutCountries(" ")), JSON.stringify(countries.checkoutCountries));
});

test("popular destinations are exactly the requested six and search results are unique", () => {
  assert.deepEqual([...countries.popularCheckoutCountryCodes], ["GB", "FR", "DE", "IT", "ES", "US"]);
  for (const query of ["be", "uk", "us", "holland", "Deutschland", "cze"]) {
    const results = codesFor(query);
    assert.equal(new Set(results).size, results.length, `${query} has no duplicate result rows`);
  }
});

test("country picker keeps addresses as ISO alpha-2 and implements accessible keyboard and outside-close behavior", () => {
  const component = fs.readFileSync(path.join(root, "components/CheckoutCountrySelector.tsx"), "utf8");
  const checkout = fs.readFileSync(path.join(root, "components/CheckoutFlow.tsx"), "utf8");
  assert.match(component, /onChange\(country\.code\)/);
  assert.match(component, /placeholder="Search country or code\.\.\."/);
  assert.match(component, /role="combobox"/);
  assert.match(component, /aria-activedescendant=\{activeOptionId\}/);
  assert.match(component, /event\.key === "ArrowDown"/);
  assert.match(component, /event\.key === "ArrowUp"/);
  assert.match(component, /event\.key === "Enter"/);
  assert.match(component, /event\.key === "Escape"/);
  assert.match(component, /document\.addEventListener\("pointerdown"/);
  assert.doesNotMatch(component, /scrollIntoView|onMouseMove=/);
  assert.match(component, /if \(!open \|\| !activeOptionId \|\| !keyboardScrollPendingRef\.current\) return/);
  assert.match(component, /listbox\.scrollTop [+-]=/);
  assert.match(component, /listboxRef\.current\.scrollTop = 0/);
  assert.match(component, /No matching countries found\./);
  assert.match(checkout, /<CheckoutCountrySelector[\s\S]*?value=\{shipping\.countryCode\}[\s\S]*?onChange=\{updateCountry\}/);
});
