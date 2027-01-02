import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import ts from "typescript";

const rootDirectory = path.resolve(import.meta.dirname, "..");
const componentPath = path.join(rootDirectory, "components", "ProductDetailClient.tsx");

function loadProductDetailClient() {
  const source = fs.readFileSync(componentPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: componentPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });

  const mocks = {
    react: React,
    "react/jsx-runtime": Module.createRequire(import.meta.url)("react/jsx-runtime"),
    "next/link": ({ href, children, ...props }) => React.createElement("a", { href, ...props }, children),
    "next/navigation": { useRouter: () => ({ push() {} }) },
    "@/lib/formatMoney": { formatMoney: (amount) => `£${amount}` },
    "@/lib/productPrice": { getProductPrice: (product) => product.priceGbp },
    "@/lib/googleAnalytics": { productToGoogleAnalyticsItem: () => ({}), trackGoogleAnalyticsEvent: () => {} },
    "@/lib/metaPixel": { trackAddToCart: () => {}, trackInitiateCheckout: () => {}, trackViewContent: () => {} },
    "@/lib/useCurrency": { useCurrency: () => ({ currency: "GBP" }) },
    "@/lib/shoppingPreferences": {
      useShoppingPreferences: () => ({
        hydrated: true,
        confirmed: true,
        countryCode: "GB",
        currency: "GBP",
      }),
      requestShoppingPreferencesModal: () => {},
    },
    "@/lib/pdpDelivery": {
      buildPdpDeliveryView: () => ({
        status: "unconfirmed",
        preparationEstimate: "2–3 working days",
      }),
    },
    "@/lib/productSizes": { getCustomerPurchaseSizes: (_category, sizes) => sizes },
    "@/lib/productGallery": {
      clampGalleryIndex: (index) => index,
      getAdjacentGalleryIndex: (index) => index,
      getNearestGalleryIndex: () => 0,
    },
    "@/lib/productCategoryLabel": { getProductCategoryLabel: () => "Sweaters" },
    "@/lib/whatsappChannelPopup": { CHANNEL_POPUP_CART_ADD_EVENT: "cnfans:whatsapp-channel-cart-add" },
    "./CartProvider": { useCart: () => ({ addItem: () => {} }) },
  };

  const loadedModule = { exports: {} };
  const evaluator = new Function("require", "module", "exports", outputText);
  evaluator(
    (name) => {
      assert.ok(Object.hasOwn(mocks, name), `Unexpected ProductDetailClient dependency: ${name}`);
      return mocks[name];
    },
    loadedModule,
    loadedModule.exports,
  );
  return loadedModule.exports.ProductDetailClient;
}

const collectorFixture = {
  id: "5181",
  productCode: "CF-6592E67F",
  slug: "chanel-apricot-wool-half-zip-jumper-cf-6592e67f",
  name: "Chanel Logo Half-Zip Jumper",
  category: "tops",
  style: "sweaters",
  brand: "Chanel",
  price: 112,
  priceGbp: 112,
  priceEur: 132,
  priceUsd: 147,
  sizes: ["42", "44", "46", "48"],
  colors: ["Apricot"],
  images: ["https://media.cnfans.co.uk/collector/img/sample.webp"],
  description: [
    "Soft, densely woven worsted wool with a relaxed, dropped-shoulder fit.",
    "Metal half-zip with a wide turn-down collar.",
    "Metal double-C emblem at the back of the neck, secured using a riveted fixing technique.",
    "Ribbed cuffs and hem.",
    "Washed and softened for a comfortable feel.",
  ].join("\n\n"),
  isCollectorProduct: true,
  productSpecs: {
    Material: "Worsted wool",
    Craftsmanship: "Riveted fixing technique",
    Color: "Apricot",
    Fit: "Relaxed",
    Weight: "Approx. 540g",
    Gender: "Unisex",
    "Available Sizes": "42, 44, 46, 48",
  },
  mediaPresence: {
    size_chart: 1,
    detail: 4,
    model: 2,
    product_video: 1,
    manufacturing: 3,
  },
};

test("V2.0.1 Collector Product Details renders independent bulleted <li> items and canonical Construction/Colour specs without Gender or Sizes", () => {
  const ProductDetailClient = loadProductDetailClient();
  const html = renderToString(React.createElement(ProductDetailClient, { product: collectorFixture }));

  assert.match(html, /<ul class="pdp-fact-list pdp-collector-description">/);
  const liMatches = html.match(/<li>[^<]+<\/li>/g) || [];
  assert.equal(liMatches.length, 5, `Expected 5 independent <li> bullet items, got ${liMatches.length}`);
  assert.ok(html.includes("<li>Soft, densely woven worsted wool with a relaxed, dropped-shoulder fit.</li>"));
  assert.ok(html.includes("<li>Washed and softened for a comfortable feel.</li>"));

  // Spec hygiene: Craftsmanship -> Construction, Color -> Colour, Gender & Available Sizes hidden
  assert.ok(html.includes("<dt>Material</dt><dd>Worsted wool</dd>"));
  assert.ok(html.includes("<dt>Construction</dt><dd>Riveted fixing technique</dd>"));
  assert.ok(html.includes("<dt>Colour</dt><dd>Apricot</dd>"));
  assert.ok(html.includes("<dt>Fit</dt><dd>Relaxed</dd>"));
  assert.ok(html.includes("<dt>Weight</dt><dd>Approx. 540g</dd>"));
  assert.equal(html.includes("<dt>Craftsmanship</dt>"), false);
  assert.equal(html.includes("<dt>Gender</dt>"), false);
  assert.equal(html.includes("<dt>Available Sizes</dt>"), false);
  assert.ok(html.includes("Product Code:"));
  assert.ok(html.includes("CF-6592E67F"));
});

test("V2.0.1 Historical non-collector products keep original accordion layout unchanged", () => {
  const ProductDetailClient = loadProductDetailClient();
  const legacyFixture = {
    ...collectorFixture,
    id: "5180",
    productCode: "CF-LEGACY",
    isCollectorProduct: false,
    productSpecs: undefined,
    mediaPresence: undefined,
    description: "Relaxed wool knit jumper.\nRibbed collar, cuffs and hem.",
    sizeFit: "Relaxed silhouette.",
  };
  const html = renderToString(React.createElement(ProductDetailClient, { product: legacyFixture }));
  assert.equal(html.includes("pdp-collector-minimal"), false);
  assert.equal(html.includes("pdp-collector-description"), false);
  assert.ok(html.includes("Size &amp; fit"));
  assert.ok(html.includes("Delivery"));
  assert.ok(html.includes("Returns"));
});
