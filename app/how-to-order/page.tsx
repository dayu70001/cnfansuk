import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { GuideCta } from "@/components/GuideCta";
import { GuideRelated } from "@/components/GuideRelated";
import { BUSINESS_POLICY } from "@/lib/businessPolicy";
import { buildGuideMetadata, buildGuidePageSchemas } from "@/lib/seoPage";

export const metadata: Metadata = buildGuideMetadata({
  path: "/how-to-order",
  title: "How to Order from CNFans UK | Simple Step-by-Step Guide",
  description:
    "Learn how to order from CNFans UK, choose clothing styles, check size information and contact the team before placing an order.",
});

const steps = [
  {
    number: "01",
    title: "Browse the live catalogue",
    body: "Start with New In or a category like Outerwear, Tops, Bottoms or Co-ords & Sets. Open any product to check photos, options and pricing.",
  },
  {
    number: "02",
    title: "Check measurements & sizing",
    body: "Compare the fit with a similar garment you already own using our size guide. Checking chest, shoulder, waist or inside leg saves most exchanges.",
  },
  {
    number: "03",
    title: "Ask before ordering if unsure",
    body: "Between sizes or checking how a piece layers? Message our team via WhatsApp or email with your height, weight, usual size and preferred fit.",
  },
  {
    number: "04",
    title: "Choose delivery & submit at checkout",
    body: "Add items to your bag, enter your delivery address, choose from the available shipping services for your country and submit your order.",
  },
  {
    number: "05",
    title: "Confirm via WhatsApp & follow updates",
    body: `Keep your order number and use the WhatsApp button on the Payment step. Normal preparation takes ${BUSINESS_POLICY.preparationEstimate}. ${BUSINESS_POLICY.preDispatchReviewStatement}`,
  },
];

const orderFaqs = [
  {
    q: "Can I change my order after checkout?",
    a: "If you spot a mistake in your size or address, message us straight away with your order number. Once preparation has started we cannot guarantee a change, so catching it early helps.",
  },
  {
    q: "What if the size is not right when it arrives?",
    a: "Contact support before sending anything back so we can confirm return or exchange steps. See our Returns page for details.",
  },
  {
    q: "How do I track my order progress?",
    a: "Keep your order number from checkout and check updates on the Track Order page. Tracking links are shared once the carrier provides them.",
  },
  {
    q: "Can I order a single item or ask about wholesale?",
    a: "Yes — retail orders start from one item. For larger quantities or custom requests, contact the team before submitting your order.",
  },
];

export default function HowToOrderPage() {
  return (
    <div className="seo-page how-to-order-page">
      <JsonLd
        data={buildGuidePageSchemas({
          path: "/how-to-order",
          name: "How to Order from CNFans UK",
          description:
            "Learn how to browse products, check sizing, place an order and follow delivery updates with CNFans UK.",
        })}
      />
      <header className="seo-hero">
        <p className="eyebrow">CNFANS UK guide</p>
        <h1>How to Order from CNFANS UK</h1>
        <p className="seo-lead">
          Five clear steps from browsing the catalogue to choosing delivery, confirming via WhatsApp and tracking your parcel.
        </p>
      </header>

      <section className="seo-section">
        <ol className="seo-steps">
          {steps.map((step) => (
            <li key={step.number}>
              <span>{step.number}</span>
              <div>
                <h2>{step.title}</h2>
                <p>{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="seo-section">
        <h2>Two quick checks before checkout</h2>
        <div className="seo-callout-grid">
          <article className="seo-callout-card">
            <h3>1. Confirm your measurements</h3>
            <p>
              Relaxed hoodies, outerwear and trousers vary by cut. Measure a favourite garment laid flat with our{" "}
              <Link href="/cnfans-size-guide" prefetch={false}>CNFANS size guide</Link> or get an approximate starting point in the{" "}
              <Link href="/size-recommender" prefetch={false}>Size Recommender</Link>.
            </p>
          </article>
          <article className="seo-callout-card">
            <h3>2. Double-check delivery details</h3>
            <p>
              Confirm your street address, postcode, country and a phone number the courier can reach. A small typo is the
              most common cause of avoidable delivery delays.
            </p>
          </article>
        </div>
      </section>

      <section className="seo-section">
        <h2>Confirming your order</h2>
        <p>
          Checkout displays your order total before submission. Online payment is temporarily unavailable, so no payment is
          taken when the order is created. We currently accept PayPal and bank transfers — keep your order number and use the
          WhatsApp button on the Payment step so our team can confirm your order details and arrange payment. An order
          request is not a payment confirmation. Read our{" "}
          <Link href="/bank-transfer-payment-help" prefetch={false}>order and payment help</Link> for full details.
        </p>
      </section>

      <section className="seo-section">
        <h2>After you order</h2>
        <p>
          Normal preparation or production takes {BUSINESS_POLICY.preparationEstimate}.{" "}
          {BUSINESS_POLICY.preDispatchReviewStatement} For country-specific shipping rates, transit estimates after
          dispatch and carrier choices, visit <Link href="/delivery" prefetch={false}>Delivery &amp; Shipping</Link>, or check updates
          anytime on <Link href="/track-order" prefetch={false}>Track Order</Link>.
        </p>
      </section>

      <section className="seo-section">
        <h2>Common questions before ordering</h2>
        <div className="seo-faq-list">
          {orderFaqs.map((item, index) => (
            <details className="seo-faq-item" key={item.q} open={index === 0}>
              <summary>{item.q}</summary>
              <div className="seo-faq-answer">
                <p>{item.a}</p>
              </div>
            </details>
          ))}
        </div>
      </section>

      <GuideCta browseLabel="Start browsing" />

      <GuideRelated
        links={[
          { href: "/cnfans-size-guide", title: "CNFANS UK Size Guide", blurb: "Fit notes for hoodies, jackets, tops and bottoms." },
          { href: "/delivery", title: "Delivery & Shipping", blurb: "Country-specific carriers, shipping rates and transit estimates." },
          { href: "/bank-transfer-payment-help", title: "Order & Payment Help", blurb: "How order confirmation and payment support work." },
          { href: "/contact", title: "Contact CNFANS UK", blurb: "Ask about sizing or an existing order." },
        ]}
      />
    </div>
  );
}
