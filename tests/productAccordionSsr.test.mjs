import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const componentPath = path.join(rootDirectory, "components", "ProductDetailClient.tsx");
const componentSource = fs.readFileSync(componentPath, "utf8");
const cssSource = fs.readFileSync(path.join(rootDirectory, "app", "globals.css"), "utf8");
const React = require("react");
const { renderToString } = require("react-dom/server");

function loadProductDetailClient() {
  const compiled = ts.transpileModule(componentSource, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  });
  const link = ({ children, ...props }) => React.createElement("a", Object.fromEntries(Object.entries(props).filter(([key]) => key !== "prefetch")), children);
  const mocks = {
    react: React,
    "react/jsx-runtime": require("react/jsx-runtime"),
    "next/link": { __esModule: true, default: link },
    "next/navigation": { useRouter: () => ({ push() {} }) },
    "@/lib/formatMoney": { formatMoney: (value) => `£${value}` },
    "@/lib/productPrice": { getProductPrice: (product) => product.priceGBP },
    "@/lib/personalWhatsAppLink": { buildPersonalWhatsAppLink: () => "https://api.whatsapp.com/send?phone=85251200580" },
    "@/lib/googleAnalytics": {
      productToGoogleAnalyticsItem: () => ({}),
      trackGoogleAnalyticsEvent() {},
    },
    "@/lib/metaPixel": {
      trackAddToCart() {},
      trackContactWhatsApp() {},
      trackInitiateCheckout() {},
      trackViewContent() {},
    },
    "@/lib/useCurrency": { useCurrency: () => ({ currency: "GBP" }) },
    "@/lib/pdpDelivery": {
      buildPdpDeliveryView: () => ({ status: "unconfirmed", preparationEstimate: "2–3 working days" }),
    },
    "@/lib/shoppingPreferences": {
      requestShoppingPreferencesModal() {},
      useShoppingPreferences: () => ({
        version: 1,
        countryCode: null,
        currency: "GBP",
        confirmedCountry: false,
        firstPromptHandled: false,
        ready: false,
        legacyCurrency: false,
        suggestedCountryCode: null,
      }),
    },
    "@/lib/productSizes": { getCustomerPurchaseSizes: () => ["M", "L", "XL", "XXL"] },
    "@/lib/productCategoryLabel": { getProductCategoryLabel: (category, subcategory) => `${category.toUpperCase()} / ${subcategory.toUpperCase()}` },
    "@/lib/productGallery": {
      clampGalleryIndex: (index, count) => count <= 0 ? 0 : Math.max(0, Math.min(Math.trunc(index), count - 1)),
      getAdjacentGalleryIndex: (index, direction, count) => count <= 0 ? 0 : Math.max(0, Math.min(index + direction, count - 1)),
      getNearestGalleryIndex: (position, offsets) => offsets.reduce((nearest, offset, index) => Math.abs(offset - position) < Math.abs(offsets[nearest] - position) ? index : nearest, 0),
    },
    "@/lib/whatsappChannelPopup": { CHANNEL_POPUP_CART_ADD_EVENT: "cnfans:channel-popup-cart-add" },
    "./CartProvider": { useCart: () => ({ addItem() {} }) },
  };
  const loadedModule = { exports: {} };
  const localRequire = (name) => {
    assert.ok(Object.hasOwn(mocks, name), `Unexpected ProductDetailClient dependency: ${name}`);
    return mocks[name];
  };
  new Function("require", "module", "exports", compiled.outputText)(localRequire, loadedModule, loadedModule.exports);
  return loadedModule.exports.ProductDetailClient;
}

const fixtureProduct = {
  id: "test-product",
  productCode: "CNF-SSR-000001",
  slug: "test-product",
  name: "SSR Accordion Test Product",
  category: "Outerwear",
  style: "jackets",
  priceGBP: 25,
  priceEUR: 30,
  priceUSD: 35,
  colors: [],
  sizes: ["M", "L", "XL", "XXL"],
  images: ["https://example.test/product.jpg"],
  description: "Description fallback copy.",
  productDetails: ["SSR Product Details fixture text."],
  sizeFit: ["SSR Size & Fit fixture text."],
  material: "SSR Material fixture text.",
};

test("Product page accordion content is present in initial server HTML while all sections start closed", () => {
  const ProductDetailClient = loadProductDetailClient();
  const html = renderToString(React.createElement(ProductDetailClient, { product: fixtureProduct }));

  assert.match(html, /SSR Product Details fixture text\./);
  assert.match(html, /Product details/);
  assert.match(html, /Size &amp; fit/);
  assert.match(html, /<strong>Product Code:<\/strong> <!-- -->CNF-SSR-000001/);
  assert.match(html, /SSR Size &amp; Fit fixture text\./);
  assert.match(html, /Not sure which size to choose\?/);
  assert.match(html, /<p class="eyebrow">OUTERWEAR \/ JACKETS<\/p>\s*<h1>SSR Accordion Test Product<\/h1>/);
  assert.match(html, /<a class="pdp-accordion-link" href="\/size-recommender">Use our Size Recommender →<\/a>/);
  assert.match(html, /SSR Material fixture text\./);
  assert.match(html, /Tracked delivery across 29 UK, European and US destinations with VAT and customs duties included\./);
  assert.match(html, /View returns information/);
  assert.equal((html.match(/aria-expanded="false"/g) || []).length, 5);
  assert.equal((html.match(/class="pdp-accordion-content" hidden=""/g) || []).length, 5);
  assert.doesNotMatch(html, /pdp-gallery-arrow|class="pdp-count"|class="pdp-thumbs"|pdp-dots/);
  assert.ok(html.indexOf("SSR Product Details fixture text.") < html.indexOf("Product Code:", html.indexOf("Product details")));

  const sizeFitStart = componentSource.indexOf('title="Size & fit"');
  const materialStart = componentSource.indexOf('title="Material"', sizeFitStart);
  const sizeFitSource = componentSource.slice(sizeFitStart, materialStart);
  assert.match(sizeFitSource, /Not sure which size to choose\?/);
  assert.match(sizeFitSource, /href="\/size-recommender"/);
});

test("Product Code stays tied to catalog identity, not title or selected size", () => {
  const ProductDetailClient = loadProductDetailClient();
  const titleChanged = { ...fixtureProduct, name: "Renamed title, same catalog identity" };
  const sizeChanged = { ...fixtureProduct, sizes: ["XXL"] };
  const renamedHtml = renderToString(React.createElement(ProductDetailClient, { product: titleChanged }));
  const sizedHtml = renderToString(React.createElement(ProductDetailClient, { product: sizeChanged }));

  assert.match(renamedHtml, /<strong>Product Code:<\/strong> <!-- -->CNF-SSR-000001/);
  assert.match(sizedHtml, /<strong>Product Code:<\/strong> <!-- -->CNF-SSR-000001/);
});

test("independent products with identical titles render their distinct stored codes", () => {
  const ProductDetailClient = loadProductDetailClient();
  const repeatedTitleProducts = [
    { ...fixtureProduct, id: "same-title-1", productCode: "CNF-SSR-000011" },
    { ...fixtureProduct, id: "same-title-2", productCode: "CNF-SSR-000012" },
  ];
  const html = renderToString(React.createElement(
    "div",
    null,
    ...repeatedTitleProducts.map((product) => React.createElement(ProductDetailClient, { key: product.id, product })),
  ));

  assert.match(html, /<strong>Product Code:<\/strong> <!-- -->CNF-SSR-000011/);
  assert.match(html, /<strong>Product Code:<\/strong> <!-- -->CNF-SSR-000012/);
  assert.equal(new Set(repeatedTitleProducts.map((product) => product.productCode)).size, 2);
});

test("accordion keeps children mounted and uses native hidden for closed content", () => {
  assert.match(componentSource, /useState<AccordionKey\s*\|\s*null>\(null\)/);
  assert.match(componentSource, /aria-expanded=\{open\}/);
  assert.match(componentSource, /<div className="pdp-accordion-content" hidden=\{!open\}>\{children\}<\/div>/);
  assert.doesNotMatch(componentSource, /\{\s*open\s*\?\s*\([\s\S]*?\{children\}[\s\S]*?:\s*null\s*\}/);
  assert.doesNotMatch(componentSource, /open\s*&&\s*<[^>]*>\s*\{children\}/);
  assert.doesNotMatch(componentSource, /aria-hidden=\{!open\}/);
  const accordionRules = Array.from(cssSource.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    .filter(([, selector]) => selector.includes(".pdp-accordion-content"));
  assert.ok(accordionRules.length > 0);
  assert.doesNotMatch(accordionRules.map(([, , declarations]) => declarations).join("\n"), /display\s*:/);
  assert.doesNotMatch(cssSource, /\.pdp-accordion-panel/);
  assert.doesNotMatch(cssSource, /\.pdp-accordion-content\s*\[hidden\]\s*\{[^}]*display\s*:/s);
  assert.doesNotMatch(accordionRules.map(([, , declarations]) => declarations).join("\n"), /grid-template-rows|max-height|visibility|opacity|overflow|pointer-events/);
});

test("product-detail informational links disable prefetch without changing their routes", () => {
  for (const route of ["/size-recommender", "/cnfans-size-guide", "/delivery", "/returns"]) {
    const routePattern = new RegExp(`<Link className="pdp-accordion-link" href="${route}" prefetch=\\{false\\}>`);
    assert.match(componentSource, routePattern, `${route} remains a Next Link with prefetch disabled`);
  }
});
