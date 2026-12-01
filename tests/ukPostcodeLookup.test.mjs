import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { consumeFixedWindowRateLimit, isUsableUkPostcodeQuery, mapIdealPostcodeResults, normalizeUkPostcode } from "../lib/ukPostcodeLookup.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("UK postcode normalisation formats common full postcodes without rejecting special forms", () => {
  assert.equal(normalizeUkPostcode(" sw1a1aa "), "SW1A 1AA");
  assert.equal(normalizeUkPostcode("EC1A 1BB"), "EC1A 1BB");
  assert.equal(normalizeUkPostcode("gir0aa"), "GIR 0AA");
  assert.equal(normalizeUkPostcode("BFPO123"), "BFPO 123");
  assert.equal(normalizeUkPostcode("BFPO 123"), "BFPO 123");
  assert.equal(normalizeUkPostcode("SW1A"), "SW1A");
  assert.equal(isUsableUkPostcodeQuery("BFPO 123"), true);
  assert.equal(isUsableUkPostcodeQuery("SW1A<script>"), false);
});
test("Ideal Postcodes responses are reduced to GB address fields and merge all address lines", () => {
  const mapped = mapIdealPostcodeResults({
    code: 2000,
    page: 0,
    limit: 100,
    total: 3,
    result: [
      {
        id: "paf_1",
        line_1: "10 Downing Street",
        line_2: "Cabinet Office",
        line_3: "Westminster",
        post_town: "London",
        postcode: "SW1A 2AA",
        country_iso_2: "GB",
        county: "Greater London",
        latitude: 51.5,
        customer_note: "must not pass through",
      },
      {
        id: "paf_2",
        line_1: "11 Downing Street",
        line_2: "",
        line_3: "",
        post_town: "London",
        postcode: "SW1A 2AA",
        country_iso_2: "gb",
        county: "Greater London",
      },
      {
        id: "outside-uk",
        line_1: "Foreign address",
        post_town: "Paris",
        postcode: "75001",
        country_iso_2: "FR",
      },
    ],
  });
  assert.equal(mapped.ok, true);
  assert.deepEqual(mapped.result, [
    {
      id: "paf_1",
      line1: "10 Downing Street",
      line2: "Cabinet Office, Westminster",
      city: "London",
      county: "Greater London",
      postcode: "SW1A 2AA",
      selectable: true,
      display: "10 Downing Street, Cabinet Office, Westminster, London, SW1A 2AA",
    },
    {
      id: "paf_2",
      line1: "11 Downing Street",
      line2: "",
      city: "London",
      county: "Greater London",
      postcode: "SW1A 2AA",
      selectable: true,
      display: "11 Downing Street, London, SW1A 2AA",
    },
  ]);
});

test("over-limit address values are never silently truncated", () => {
  const longLine = "A".repeat(201);
  const mapped = mapIdealPostcodeResults({
    code: 2000,
    page: 0,
    limit: 100,
    total: 1,
    result: [{ id: "long", line_1: longLine, line_2: "", line_3: "", post_town: "London", postcode: "SW1A 1AA", country_iso_2: "GB", county: "" }],
  });
  assert.equal(mapped.ok, true);
  assert.equal(mapped.result[0].line1.length, 201);
  assert.equal(mapped.result[0].selectable, false);
});

test("multiple-residence result pages remain explicit and are never auto-selected", () => {
  const makeResult = (id) => ({ id, line_1: `Flat ${id}`, line_2: "Building", line_3: "", post_town: "London", postcode: "SW1A 1AA", country_iso_2: "GB" });
  const firstPage = mapIdealPostcodeResults({ code: 2000, page: 0, limit: 100, total: 101, result: Array.from({ length: 100 }, (_, index) => makeResult(`paf-${index}`)) });
  const secondPage = mapIdealPostcodeResults({ code: 2000, page: 1, limit: 100, total: 101, result: [makeResult("paf-last")] });
  assert.equal(firstPage.ok && firstPage.result.length, 100);
  assert.equal(secondPage.ok && secondPage.page, 1);
  assert.equal(secondPage.ok && secondPage.result[0].id, "paf-last");

  const component = fs.readFileSync(path.join(root, "components/UkPostcodeLookup.tsx"), "utf8");
  assert.match(component, /Load more addresses/);
  assert.match(component, /aria-selected=\{selectedAddressId === address\.id\}/);
  assert.doesNotMatch(component, /onAddressSelect\(addresses\[0\]\)/);
});

test("malformed payloads and invalid pagination are rejected", () => {
  assert.equal(mapIdealPostcodeResults({ code: 4040 }).ok, false);
  assert.equal(mapIdealPostcodeResults({ code: 2000, page: 0, limit: 101, total: 1, result: [] }).ok, false);
  assert.equal(mapIdealPostcodeResults({ code: 2000, page: 0, limit: 100, total: 1, result: "bad" }).ok, false);
});

test("lookup rate guard allows five requests per minute and releases at the next window", () => {
  const buckets = new Map();
  for (let index = 0; index < 5; index += 1) {
    assert.equal(consumeFixedWindowRateLimit(buckets, "test-client", 1_000 + index).allowed, true);
  }
  const limited = consumeFixedWindowRateLimit(buckets, "test-client", 1_500);
  assert.equal(limited.allowed, false);
  assert.ok(limited.retryAfter > 0);
  assert.equal(consumeFixedWindowRateLimit(buckets, "test-client", 60_000).allowed, true);
});

test("lookup route keeps the API credential server-side and disables all caching", () => {
  const route = fs.readFileSync(path.join(root, "app/api/address/uk-postcode/route.ts"), "utf8");
  assert.match(route, /process\.env\.IDEAL_POSTCODES_API_KEY/);
  assert.ok(route.includes('Authorization: `api_key="${apiKey}"`'));
  assert.match(route, /https:\/\/api\.ideal-postcodes\.co\.uk\/v1\/postcodes/);
  assert.match(route, /context.*GBR/);
  assert.match(route, /private, no-store/);
  assert.match(route, /Vercel-CDN-Cache-Control.*no-store/);
  assert.match(route, /AbortSignal\.timeout\(8_000\)/);
  assert.doesNotMatch(route, /console\.(?:log|warn|error)/);
  assert.match(route, /LOOKUPS_PER_MINUTE = 5/);
  assert.match(route, /isSameOriginBrowserRequest\(request\)/);
  assert.match(route, /sec-fetch-site.*cross-site/);
  assert.doesNotMatch(route, /NEXT_PUBLIC_IDEAL_POSTCODES_API_KEY/);
});

test("UK checkout lookup is explicit, page-cached only in memory, and preserves Mapbox elsewhere", () => {
  const flow = fs.readFileSync(path.join(root, "components/CheckoutFlow.tsx"), "utf8");
  const lookup = fs.readFileSync(path.join(root, "components/UkPostcodeLookup.tsx"), "utf8");
  assert.match(flow, /shipping\.countryCode\.toUpperCase\(\) === "GB"\s*\?\s*\(/);
  assert.match(flow, /onAddressSelect=\{selectUkAddress\}/);
  assert.match(flow, /country: shipping\.countryCode\.toLowerCase\(\)/);
  assert.match(flow, /<div hidden=\{step !== "details"\}>[\s\S]*?<DetailsStep/);
  assert.match(lookup, /onClick=\{\(\) => void lookupPage\(0\)\}/);
  assert.match(lookup, /onKeyDown=\{handlePostcodeKeyDown\}/);
  assert.match(lookup, /Load more addresses/);
  assert.match(lookup, /placeholder="Enter your postcode"/);
  assert.match(lookup, /Find address/);
  assert.match(lookup, /setResultsOpen\(false\)/);
  assert.match(lookup, /new Map<string, CachedPage>\(\)/);
  assert.doesNotMatch(lookup, /sessionStorage|localStorage/);
  assert.match(lookup, /abortRef\.current\?\.abort\(\)/);
  assert.match(lookup, /Enter address manually/);
  assert.match(flow, /addressLine1:\s*200,[\s\S]*addressLine2:\s*200,[\s\S]*city:\s*100,[\s\S]*county:\s*100,[\s\S]*postcode:\s*30/);
  assert.match(flow, /shipping\[field\]\.length > maxLength/);
  assert.doesNotMatch(flow, /shipping\.(?:addressLine1|addressLine2|city|county|postcode)\s*=\s*shipping\.[^;]*\.slice\(/);
});
