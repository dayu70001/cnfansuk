import type { Metadata } from "next";
import Link from "next/link";
import { DeliveryCountryExplorer } from "@/components/DeliveryCountryExplorer";
import { JsonLd } from "@/components/JsonLd";
import {
  BUSINESS_POLICY,
  PUBLIC_DELIVERY_COUNTRY_CODES,
  formatPolicyMoney,
  getPublicDeliveryOptionsForCountry,
  getShippingPolicySnapshot,
} from "@/lib/businessPolicy";
import { checkoutCountries } from "@/lib/checkoutCountries";
import { buildGuideMetadata } from "@/lib/seoPage";
import { getFreeShippingThreshold } from "@/lib/shipping";
import { SITE_NAME, SITE_URL } from "@/lib/site";

const shippingSnapshot = getShippingPolicySnapshot();

const pageDescription = `CNFANS UK ships to ${shippingSnapshot.confirmedCountryCount} UK, European and US destinations with VAT & duties included. Standard delivery from ${shippingSnapshot.prices.ukRoyalMail} UK (free ${shippingSnapshot.thresholds.GBP}+), ${shippingSnapshot.prices.euStandard} EU (free ${shippingSnapshot.thresholds.EUR}+) and ${shippingSnapshot.prices.usUsps} US (free ${shippingSnapshot.thresholds.USD}+).`;

export const metadata: Metadata = buildGuideMetadata({
  path: "/delivery",
  title: "Delivery & Shipping Information | CNFans UK",
  description: pageDescription,
});

const deliveryQuestions = [
  {
    question: "Which countries does CNFANS UK ship to?",
    answer: `CNFANS.co.uk publishes confirmed delivery services across 29 destinations: the United Kingdom, 27 European countries and the United States. Available services, currency and exact charges are shown at Checkout. ${BUSINESS_POLICY.otherDestinationsNotice}`,
  },
  {
    question: "How long does preparation or production take?",
    answer: `Normal preparation or production usually takes ${BUSINESS_POLICY.preparationEstimate}. This is separate from transit time, which begins after actual dispatch.`,
  },
  {
    question: "How long does delivery take after dispatch?",
    answer: `Estimated transit after dispatch is ${BUSINESS_POLICY.ukStandardTransit} for UK standard delivery, ${BUSINESS_POLICY.euStandardTransit} for European standard delivery, ${BUSINESS_POLICY.usStandardTransit} for US standard delivery (USPS), and ${BUSINESS_POLICY.fedexPriorityTransit} for FedEx Priority express delivery. Public holidays, peak periods, customs processing and local courier conditions can add delays; all timings are estimates rather than guaranteed arrival dates.`,
  },
  {
    question: "How much is shipping and which services qualify for free delivery?",
    answer: BUSINESS_POLICY.deliveryRatesFaqAnswer,
  },
  {
    question: "Are VAT and customs duties included?",
    answer: `${BUSINESS_POLICY.vatAndDutiesStatement} That covers standard delivery, optional standard carriers and FedEx Priority express services offered at Checkout.`,
  },
  {
    question: "Can I choose my preferred carrier at Checkout?",
    answer:
      "Yes. Customers may choose from all delivery services available for their shipping country at Checkout. The recommended option is highlighted for convenience and is not mandatory.",
  },
  {
    question: "Will I receive photos or measurements before dispatch?",
    answer: `${BUSINESS_POLICY.preDispatchReviewStatement} ${BUSINESS_POLICY.referenceImageBoundary}`,
  },
  {
    question: "What should I do if a parcel appears to be lost?",
    answer:
      "If the carrier confirms that your parcel is lost, contact support with your order number. We will arrange a replacement or another appropriate solution.",
  },
  {
    question: "How is the free-delivery threshold calculated?",
    answer: `Free-delivery thresholds (${shippingSnapshot.thresholds.GBP} GBP in the UK, ${shippingSnapshot.thresholds.EUR} EUR in supported Europe and ${shippingSnapshot.thresholds.USD} USD in the US) are calculated strictly on your eligible merchandise subtotal before shipping fees. Only eligible standard services qualify; FedEx Priority and Europe's optional ${shippingSnapshot.prices.euAlternativeDhl} DHL service always remain paid.`,
  },
];

const schemas = [
  {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "Delivery & Shipping Information",
    description: pageDescription,
    url: `${SITE_URL}/delivery`,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
  },
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "Delivery & Shipping", item: `${SITE_URL}/delivery` },
    ],
  },
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: deliveryQuestions.map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  },
];

const deliverySummary = [
  {
    label: "Preparation",
    value: BUSINESS_POLICY.preparationEstimate,
    note: "Production or preparation time, separate from transit.",
  },
  {
    label: "Standard transit",
    value: `${BUSINESS_POLICY.ukStandardTransit.replace(" working days", "d")} UK/EU · ${BUSINESS_POLICY.usStandardTransit.replace(" working days", "d")} US`,
    note: "Working days after dispatch (estimates, not guaranteed dates).",
  },
  {
    label: "FedEx Priority",
    value: BUSINESS_POLICY.fedexPriorityTransit,
    note: BUSINESS_POLICY.expressPricingNote,
  },
  {
    label: "VAT & duties",
    value: "Included on all routes",
    note: BUSINESS_POLICY.vatAndDutiesStatement,
  },
];

const deliverySteps = [
  {
    number: "01",
    title: "Order & address review",
    text: "We check product details, sizing and delivery details before preparation starts.",
  },
  {
    number: "02",
    title: "Preparation or production (2–3 working days)",
    text: `Your item is prepared or produced through our supply network. ${BUSINESS_POLICY.preDispatchReviewStatement}`,
  },
  {
    number: "03",
    title: "Dispatch & tracking",
    text: "Once dispatched via your chosen service, transit begins and tracking details are shared when provided by the carrier.",
  },
  {
    number: "04",
    title: "Destination delivery",
    text: "Local delivery is handled by the selected carrier (estimates vary by destination and service).",
  },
];

const COUNTRY_NAME_BY_CODE = new Map(checkoutCountries.map((country) => [country.code, country.name]));

function formatOptionInline(option: ReturnType<typeof getPublicDeliveryOptionsForCountry>[number]) {
  const price = formatPolicyMoney(option.price, option.currency);
  const freeTag = option.freeShippingEligible
    ? `free at ${formatPolicyMoney(getFreeShippingThreshold(option.currency), option.currency)}+`
    : "paid only";
  return `${option.label} ${price} (${option.estimate}, ${freeTag})`;
}

function buildRouteGroups() {
  const gb = getPublicDeliveryOptionsForCountry("GB");
  const de = getPublicDeliveryOptionsForCountry("DE");
  const fr = getPublicDeliveryOptionsForCountry("FR");
  const it = getPublicDeliveryOptionsForCountry("IT");
  const es = getPublicDeliveryOptionsForCountry("ES");
  const pl = getPublicDeliveryOptionsForCountry("PL");
  const be = getPublicDeliveryOptionsForCountry("BE");
  const at = getPublicDeliveryOptionsForCountry("AT");
  const us = getPublicDeliveryOptionsForCountry("US");

  return [
    {
      region: "United Kingdom",
      countries: "United Kingdom",
      recommended: formatOptionInline(gb[0]),
      alternative: formatOptionInline(gb[1]),
      express: formatOptionInline(gb[2]),
    },
    {
      region: "Germany, Netherlands & Ireland",
      countries: "Germany, Netherlands, Ireland",
      recommended: formatOptionInline(de[0]),
      alternative: `Not offered (DHL is the recommended ${shippingSnapshot.prices.euStandard} service)`,
      express: formatOptionInline(de[1]),
    },
    {
      region: "France",
      countries: "France",
      recommended: formatOptionInline(fr[0]),
      alternative: formatOptionInline(fr[1]),
      express: formatOptionInline(fr[2]),
    },
    {
      region: "Italy",
      countries: "Italy",
      recommended: formatOptionInline(it[0]),
      alternative: formatOptionInline(it[1]),
      express: formatOptionInline(it[2]),
    },
    {
      region: "Spain & Portugal",
      countries: "Spain, Portugal",
      recommended: formatOptionInline(es[0]),
      alternative: formatOptionInline(es[1]),
      express: formatOptionInline(es[2]),
    },
    {
      region: "Poland",
      countries: "Poland",
      recommended: formatOptionInline(pl[0]),
      alternative: formatOptionInline(pl[1]),
      express: formatOptionInline(pl[2]),
    },
    {
      region: "Belgium",
      countries: "Belgium",
      recommended: formatOptionInline(be[0]),
      alternative: formatOptionInline(be[1]),
      express: formatOptionInline(be[2]),
    },
    {
      region: "18 Specified European Countries",
      countries:
        "Austria, Bulgaria, Cyprus, Czechia, Denmark, Estonia, Finland, Greece, Croatia, Hungary, Latvia, Lithuania, Luxembourg, Malta, Romania, Slovakia, Slovenia, Sweden",
      recommended: formatOptionInline(at[0]),
      alternative: formatOptionInline(at[1]),
      express: formatOptionInline(at[2]),
    },
    {
      region: "United States",
      countries: "United States",
      recommended: formatOptionInline(us[0]),
      alternative: "Not offered",
      express: formatOptionInline(us[1]),
    },
  ];
}

export default function DeliveryPage() {
  const routeGroups = buildRouteGroups();
  const confirmedRows = PUBLIC_DELIVERY_COUNTRY_CODES.map((code) => {
    const options = getPublicDeliveryOptionsForCountry(code);
    const recommended = options.find((o) => o.recommended) || options[0];
    const altStandard = options.find((o) => !o.recommended && o.serviceType === "Standard delivery") || null;
    const express = options.find((o) => o.serviceType === "Express delivery") || null;
    return {
      code,
      name: COUNTRY_NAME_BY_CODE.get(code) || code,
      recommended,
      altStandard,
      express,
    };
  });

  return (
    <div className="support-page support-page-flow">
      <JsonLd data={schemas} />
      <section className="support-hero support-hero-compact">
        <div className="support-hero-title">
          <p className="support-kicker">Support</p>
          <h1>Delivery &amp; Shipping</h1>
        </div>
        <p>{BUSINESS_POLICY.deliveryHeroSummary}</p>
        <nav className="seo-toc" aria-label="Delivery sections">
          <a href="#country-rates">Check your country</a>
          <a href="#shipping-groups">Rates &amp; free delivery</a>
          <a href="#full-country-matrix">Services by country</a>
          <a href="#delivery-process">Order to dispatch</a>
          <a href="#delivery-troubleshooting">Tracking help</a>
          <a href="#frequently-asked-questions">Delivery FAQs</a>
        </nav>
      </section>

      <section className="seo-summary-grid" aria-label="Delivery key facts">
        {deliverySummary.map((item) => (
          <article className="seo-summary-card" key={item.label}>
            <span className="seo-summary-label">{item.label}</span>
            <strong>{item.value}</strong>
            <p>{item.note}</p>
          </article>
        ))}
      </section>

      <section className="seo-section" id="country-rates">
        <h2>Check delivery services for your destination</h2>
        <p>
          Select your shipping country to see every carrier available at Checkout, exact shipping fees, estimated transit
          after dispatch and whether free delivery applies. Customers are free to choose any available option — the
          recommended carrier is not mandatory.
        </p>
        <DeliveryCountryExplorer initialCountry="GB" />
      </section>

      <section className="seo-section" id="shipping-groups">
        <h2>Shipping rates, transit times and free-delivery eligibility</h2>
        <p>
          {BUSINESS_POLICY.freeDeliverySummary} {BUSINESS_POLICY.estimateQualification}
        </p>
        <div className="first-party-table-wrap">
          <table className="first-party-table seo-text-table delivery-groups-table">
            <caption>Standard and express delivery options by region (all prices match Checkout)</caption>
            <thead>
              <tr>
                <th scope="col">Destination group</th>
                <th scope="col">Recommended standard</th>
                <th scope="col">Optional standard</th>
                <th scope="col">Express (FedEx Priority)</th>
              </tr>
            </thead>
            <tbody>
              {routeGroups.map((group) => (
                <tr key={group.region}>
                  <th scope="row">
                    {group.region}
                    {group.countries !== group.region ? (
                      <span className="delivery-table-sub">{group.countries}</span>
                    ) : null}
                  </th>
                  <td>{group.recommended}</td>
                  <td>{group.alternative}</td>
                  <td>{group.express}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="delivery-unmapped-note">
          <strong>Other destinations:</strong> {BUSINESS_POLICY.otherDestinationsNotice}{" "}
          <Link href="/contact" prefetch={false}>Contact support</Link> for destination enquiries, or read our{" "}
          <Link href="/uk-customs-and-import-charges" prefetch={false}>UK customs and import charges guidance</Link>.
        </p>
      </section>

      <section className="seo-section" id="full-country-matrix">
        <h2>Delivery services by country</h2>
        <p>
          Each destination below shows the current carrier options, fees, transit estimates and free-delivery rules
          available at Checkout.
        </p>
        <details className="delivery-carrier-details">
          <summary>View delivery services by country</summary>
          <div className="first-party-table-wrap">
            <table className="first-party-table seo-text-table delivery-carrier-table">
              <caption>Available delivery services and fees by country</caption>
              <thead>
                <tr>
                  <th scope="col">Destination</th>
                  <th scope="col">Recommended standard</th>
                  <th scope="col">Optional standard</th>
                  <th scope="col">Express</th>
                </tr>
              </thead>
              <tbody>
                {confirmedRows.map(({ code, name, recommended, altStandard, express }) => (
                  <tr key={code}>
                    <th scope="row">{name}</th>
                    <td>{formatOptionInline(recommended)}</td>
                    <td>{altStandard ? formatOptionInline(altStandard) : "—"}</td>
                    <td>{express ? formatOptionInline(express) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <section className="seo-section" id="delivery-process">
        <h2>From order to dispatch</h2>
        <p>
          Preparation or production ({BUSINESS_POLICY.preparationEstimate}) happens before your parcel leaves, and transit
          starts once the carrier collects the shipment. {BUSINESS_POLICY.referenceImageBoundary}
        </p>
        <div className="delivery-flow" aria-label="Delivery process">
          {deliverySteps.map((step) => (
            <article key={step.number}>
              <span>{step.number}</span>
              <div>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="seo-section" id="delivery-troubleshooting">
        <h2>Tracking and delivery troubleshooting</h2>
        <div className="delivery-issues-grid">
          <article className="delivery-issue-card">
            <span className="delivery-issue-tag">Tracking</span>
            <h2>Tracking has not updated</h2>
            <p>
              International scans can take several days between handovers. Check the latest scan on{" "}
              <Link href="/track-order" prefetch={false}>Track Your Order</Link>, or contact us with your order number if tracking stalls.
            </p>
          </article>
          <article className="delivery-issue-card">
            <span className="delivery-issue-tag">Address</span>
            <h2>Address problem or returned parcel</h2>
            <p>
              Verify the name, phone number, postcode and street saved on your order. If you spot an error or a parcel is
              returning, <Link href="/contact" prefetch={false}>contact support</Link> immediately with your order number.
            </p>
          </article>
          <article className="delivery-issue-card">
            <span className="delivery-issue-tag">Delivered</span>
            <h2>Marked delivered but not received</h2>
            <p>
              Check any safe place or neighbours first, then contact us with your order number and the latest tracking
              details so we can review the delivery record.
            </p>
          </article>
        </div>
      </section>

      <section className="support-notice">
        <span>Related help</span>
        <p>
          Need help confirming an existing order or payment? Read{" "}
          <Link href="/bank-transfer-payment-help" prefetch={false}>order and payment help</Link> or our{" "}
          <Link href="/returns" prefetch={false}>returns policy</Link>.
        </p>
      </section>

      <section className="seo-section" id="frequently-asked-questions">
        <h2>Delivery FAQs</h2>
        <div className="seo-faq-list">
          {deliveryQuestions.map(({ question, answer }, index) => (
            <details className="seo-faq-item" key={question} open={index === 0}>
              <summary>{question}</summary>
              <div className="seo-faq-answer">
                <p>{answer}</p>
              </div>
            </details>
          ))}
        </div>
        <p style={{ marginTop: "14px" }}>
          For general shopping questions, see our{" "}
          <Link href="/cnfans-alternative#frequently-asked-questions" prefetch={false}>direct-shopping FAQs</Link> or reach our team
          through <Link href="/connect" prefetch={false}>customer service channels</Link>.
        </p>
      </section>
    </div>
  );
}
