import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { GuideCta } from "@/components/GuideCta";
import { GuideRelated } from "@/components/GuideRelated";
import { BUSINESS_POLICY } from "@/lib/businessPolicy";
import { buildGuideMetadata, buildGuidePageSchemas } from "@/lib/seoPage";
import { fetchSiteSettings } from "@/lib/siteSettings";

export const revalidate = 3600;

const pageDescription =
  "Looking for a CNFans alternative in the UK, Europe or the US? Learn how CNFANS.co.uk sells clothing directly, helps with sizing and offers retail, wholesale and custom requests.";

export const metadata: Metadata = buildGuideMetadata({
  path: "/cnfans-alternative",
  title: "CNFans Alternative for Clothing Shoppers in the UK & Europe",
  description: pageDescription,
});

const highlights = [
  { label: "Buying model", value: "Direct catalogue", note: "Shop directly without using a separate purchasing agent." },
  { label: "Minimum order", value: "From 1 item", note: "Single-item retail, plus wholesale discounts and custom enquiries." },
  { label: "Before dispatch", value: "Order-based checks", note: "Photos, videos or measurements may be shared depending on the order." },
  { label: "Delivery", value: "UK, Europe & US", note: BUSINESS_POLICY.shortDeliveryHighlight },
];

const steps = [
  {
    number: "01",
    title: "Browse & submit your order",
    body: "Choose styles from the live CNFANS.co.uk catalogue, check available options and submit your order.",
  },
  {
    number: "02",
    title: "Confirm sizing & order details",
    body: "Message our team if you want sizing help using your height, weight, fit preference and a reference garment.",
  },
  {
    number: "03",
    title: `Preparation or production (${BUSINESS_POLICY.preparationEstimate})`,
    body: "Your garment is prepared or produced through our factory and manufacturing partner network.",
  },
  {
    number: "04",
    title: "Pre-dispatch checks where applicable",
    body: `${BUSINESS_POLICY.preDispatchReviewStatement} ${BUSINESS_POLICY.referenceImageBoundary}`,
  },
  {
    number: "05",
    title: "Dispatch & tracked delivery",
    body: "Your parcel ships via the carrier you choose at Checkout (standard or FedEx Priority) with tracking updates once provided.",
  },
];

const questions = [
  {
    question: "What is CNFANS.co.uk?",
    answer:
      "CNFANS.co.uk is an independent clothing retailer serving the UK, Europe and the US with its own catalogue, ordering process and customer support. It is not CNFans.com or an official replacement.",
  },
  {
    question: "Can I shop directly without a purchasing agent?",
    answer:
      "Yes. Browse our clothing catalogue, submit your order directly on CNFANS.co.uk and contact our team for product or sizing help.",
  },
  {
    question: "Can I order just one item, or request wholesale / custom clothing?",
    answer:
      "Retail orders start from one item. Wholesale quantities with quantity-based discounts and custom clothing requests can be discussed with the team; options, pricing and lead time must be confirmed before ordering.",
  },
  {
    question: "Can I receive actual photos or measurements of my item before dispatch?",
    answer: `${BUSINESS_POLICY.preDispatchReviewStatement} Normal preparation or production takes ${BUSINESS_POLICY.preparationEstimate}, and where pre-dispatch confirmation is agreed for an order, we follow that arrangement. ${BUSINESS_POLICY.referenceImageBoundary}`,
  },
  {
    question: "Can you help me choose a clothing size?",
    answer:
      "Yes. Share your height, weight, fit preference and the flat measurements of a similar garment that fits you well. Our team can discuss available measurements, though online sizing guidance is not a guarantee of fit.",
  },
  {
    question: "Can you find a similar product from a reference photo?",
    answer:
      "You can send a reference image through our support channels. We can check our current catalogue and supply network for a similar option, but cannot guarantee an identical match or continuing availability.",
  },
  {
    question: "Can I cancel an order before it is dispatched?",
    answer:
      "Yes. If your order has not been dispatched, contact us with your order number and we will arrange cancellation and a refund. Applicable consumer rights continue to apply.",
  },
  {
    question: "Can I exchange an item for another size?",
    answer:
      "Yes—contact support before sending anything back so we can confirm the correct return address. If you selected the wrong size, you would usually cover exchange postage; if we sent the wrong size, we cover the relevant postage. Applicable consumer rights continue to apply.",
  },
  {
    question: "What if my item arrives damaged or has a quality problem?",
    answer:
      "Contact us with your order number and clear photos. Once we have reviewed and verified the issue, we will arrange a refund or another appropriate solution.",
  },
  {
    question: "What happens if the carrier confirms my parcel is lost?",
    answer:
      "Once the carrier confirms your parcel is lost, contact us with your order number. We will arrange a replacement or another appropriate solution.",
  },
];

const schemas = [
  ...buildGuidePageSchemas({
    path: "/cnfans-alternative",
    name: "A CNFans Alternative for Direct Clothing Shopping",
    description: pageDescription,
  }),
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: questions.map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  },
];

export default async function CnfansAlternativePage() {
  const { homepage } = await fetchSiteSettings();
  const { categoryImages } = homepage;
  const cataloguePreview = [
    { href: "/category/outerwear", label: "Outerwear", image: categoryImages[0] },
    { href: "/category/tops", label: "Tops", image: categoryImages[1] },
    { href: "/category/bottoms", label: "Bottoms", image: categoryImages[2] },
    { href: "/category/co-ords-sets", label: "Co-ords & Sets", image: categoryImages[3] },
  ];

  return (
    <div className="seo-page">
      <JsonLd data={schemas} />
      <header className="seo-hero">
        <p className="eyebrow">Independent UK clothing store</p>
        <h1>A CNFans Alternative for Direct Clothing Shopping</h1>
        <p className="seo-lead">
          CNFANS.co.uk is an independent direct clothing retailer—separate from CNFans.com—allowing shoppers in the UK,
          Europe and the US to buy clothing directly from one item without a purchasing agent, with personal sizing help
          and multi-carrier delivery options at Checkout.
        </p>
        <nav className="seo-toc" aria-label="Page sections">
          <a href="#direct-vs-agent">Direct vs Agent</a>
          <a href="#how-cnfans-uk-works">How it works</a>
          <a href="#supply-and-custom">Factory &amp; wholesale</a>
          <a href="#delivery-and-returns">Delivery &amp; returns</a>
          <a href="#frequently-asked-questions">FAQs</a>
        </nav>
      </header>

      <section className="seo-summary-grid" aria-label="Direct shopping highlights">
        {highlights.map((item) => (
          <article className="seo-summary-card" key={item.label}>
            <span className="seo-summary-label">{item.label}</span>
            <strong>{item.value}</strong>
            <p>{item.note}</p>
          </article>
        ))}
      </section>

      <section className="seo-section" id="direct-vs-agent">
        <h2>Direct retail vs a purchasing-agent service</h2>
        <p>
          CNFANS.co.uk is an independent clothing retailer, not CNFans.com or an official replacement. Accounts, balances
          and order history held with CNFans.com remain with that service and cannot be accessed here. If you are checking
          an access issue or old link, see the dated <Link href="/cnfans-status" prefetch={false}>CNFans status note</Link> and{" "}
          <Link href="/cnfans-dead-links" prefetch={false}>link troubleshooting guide</Link>.
        </p>
        <div className="first-party-table-wrap">
          <table className="first-party-table seo-text-table direct-shopping-comparison">
            <caption>Direct shopping and purchasing-agent services have different order processes</caption>
            <thead>
              <tr>
                <th scope="col">What you are comparing</th>
                <th scope="col">CNFANS.co.uk direct retail</th>
                <th scope="col">A purchasing-agent service</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Where you order</th>
                <td>Directly from our live clothing catalogue and checkout.</td>
                <td>By pasting third-party links into an agent platform.</td>
              </tr>
              <tr>
                <th scope="row">Product &amp; sizing help</th>
                <td>Ask our team directly about our listings and available garment measurements.</td>
                <td>Depends on the third-party seller and agent process.</td>
              </tr>
              <tr>
                <th scope="row">Pre-dispatch checks</th>
                <td>{BUSINESS_POLICY.preDispatchReviewStatement}</td>
                <td>Handled under that agent&rsquo;s warehouse inspection terms.</td>
              </tr>
              <tr>
                <th scope="row">Order history</th>
                <td>Held for orders placed with CNFANS.co.uk.</td>
                <td>Held separately by the agent service you used.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="seo-section" id="how-cnfans-uk-works">
        <h2>How CNFANS UK works</h2>
        <ol className="seo-steps">
          {steps.map((step) => (
            <li key={step.number}>
              <span>{step.number}</span>
              <div>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <p>
          Preparation ({BUSINESS_POLICY.preparationEstimate}) and transit are separate: standard transit after dispatch is
          estimated at {BUSINESS_POLICY.ukStandardTransit} for the UK and Europe, or {BUSINESS_POLICY.usStandardTransit}{" "}
          for the US, while FedEx Priority is estimated at {BUSINESS_POLICY.fedexPriorityTransit} after dispatch. All
          timings are estimates rather than guaranteed delivery dates. For sizing help, use our{" "}
          <Link href="/cnfans-size-guide" prefetch={false}>CNFANS size guide</Link> or <Link href="/size-recommender" prefetch={false}>Size Recommender</Link>.
        </p>
      </section>

      <section className="seo-section" id="supply-and-custom">
        <h2>Own factory, wholesale and reference-photo sourcing</h2>
        <p>
          CNFANS.co.uk operates its own factory (focused mainly on clothing) alongside a network of family factories and
          manufacturing partners, with new styles added weekly. Retail orders start from one item; we also offer wholesale
          with quantity-based discounts and discuss custom clothing requests (options, pricing and lead time are confirmed
          before ordering).
        </p>
        <p>
          If you have a reference photo, send it through our <Link href="/connect" prefetch={false}>customer service channels</Link>. We can
          check our live catalogue and supply network for a similar style, though we cannot guarantee an identical match or
          continuing availability. Learn more on <Link href="/about" prefetch={false}>About CNFANS UK</Link>.
        </p>
        <div className="alt-cat-showcase" aria-label="Browse main CNFANS UK clothing categories">
          {cataloguePreview.map((cat) => (
            <Link className="alt-cat-tile" href={cat.href} key={cat.href} prefetch={false}>
              {cat.image?.imageUrl ? (
                <div className="alt-cat-media">
                  <img
                    src={cat.image.imageUrl}
                    alt={cat.image.label || cat.label}
                    loading="lazy"
                    decoding="async"
                    style={{ objectFit: cat.image.imageFit, objectPosition: cat.image.imagePosition || "center center" }}
                  />
                </div>
              ) : null}
              <span>{cat.label}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="seo-section" id="delivery-and-returns">
        <h2>Delivery, customs and returns at a glance</h2>
        <div className="seo-callout-grid">
          <article className="seo-callout-card">
            <h3>UK, European &amp; US delivery</h3>
            <p>
              {BUSINESS_POLICY.alternativeDeliverySummary}{" "}
              {BUSINESS_POLICY.vatAndDutiesStatement}{" "}
              <Link href="/delivery" prefetch={false}>Check country rates &amp; carriers →</Link>
            </p>
          </article>
          <article className="seo-callout-card">
            <h3>Returns, exchanges &amp; support</h3>
            <p>
              Always contact support before sending anything back so we can confirm the correct return address and next
              steps. Change-of-mind returns follow applicable consumer law and our policy.{" "}
              <Link href="/returns" prefetch={false}>Read our full returns policy →</Link>
            </p>
          </article>
        </div>
      </section>

      <section className="seo-section" id="frequently-asked-questions">
        <h2>Frequently Asked Questions</h2>
        <div className="seo-faq-list">
          {questions.map(({ question, answer }, index) => (
            <details className="seo-faq-item" key={question} open={index === 0}>
              <summary>{question}</summary>
              <div className="seo-faq-answer">
                <p>{answer}</p>
              </div>
            </details>
          ))}
        </div>
      </section>

      <GuideCta browseHref="/category/new-in" browseLabel="Browse New In" />
      <GuideRelated
        links={[
          { href: "/cnfans-spreadsheet", title: "CNFans Spreadsheet UK", blurb: "Understand shared clothing lists and browse live categories." },
          { href: "/cnfans-finds", title: "CNFans Finds UK", blurb: "Browse clothing finds by product type." },
          { href: "/about", title: "About CNFANS UK", blurb: "Learn about our independent clothing business and factory network." },
          { href: "/delivery", title: "Delivery & Shipping", blurb: "Check country-specific shipping rates, transit times and carriers." },
        ]}
      />
    </div>
  );
}
