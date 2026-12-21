import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { SITE_NAME, SITE_URL } from "@/lib/site";

const pageDescription =
  "Find CNFANS UK customer care guides covering ordering, sizing tools, UK, European and US delivery, customs, tracking, payment confirmation, returns and direct support channels.";

export const metadata: Metadata = {
  title: "Customer Care & Help Centre",
  description: pageDescription,
  alternates: { canonical: `${SITE_URL}/customer-care` },
};

const careSchemas = [
  {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "Customer Care & Help Centre",
    description: pageDescription,
    url: `${SITE_URL}/customer-care`,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
  },
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "Customer Care", item: `${SITE_URL}/customer-care` },
    ],
  },
];

const careGroups = [
  {
    title: "Before ordering",
    items: [
      {
        title: "How to Order",
        text: "Step-by-step guidance from choosing sizes to confirming your order.",
        href: "/how-to-order",
      },
      {
        title: "Size Guide (Quick Measurements)",
        text: "Quick flat-lay measurement checklist for tops, bottoms and sets.",
        href: "/size-guide",
      },
      {
        title: "Full Clothing Size Guide",
        text: "Detailed category fit notes across hoodies, jackets, tops and trousers.",
        href: "/cnfans-size-guide",
      },
      {
        title: "Size Recommender Tool",
        text: "Free M–XXL menswear starting size calculator using chest, height and weight.",
        href: "/size-recommender",
      },
      {
        title: "Shopping FAQs",
        text: "Answers on single-item retail, pre-dispatch checks, exchanges and wholesale.",
        href: "/cnfans-alternative#frequently-asked-questions",
      },
    ],
  },
  {
    title: "After ordering",
    items: [
      {
        title: "Delivery & Shipping",
        text: "Preparation times, 29-country UK, EU & US shipping rates, carriers and free-delivery thresholds.",
        href: "/delivery",
      },
      {
        title: "UK Customs & Import Charges",
        text: "VAT and customs duties coverage across UK, European and US routes.",
        href: "/uk-customs-and-import-charges",
      },
      {
        title: "Track Your Order",
        text: "Check pre-dispatch order status or post-dispatch parcel tracking updates.",
        href: "/track-order",
      },
      {
        title: "Order & Payment Help",
        text: "Current checkout confirmation flow via WhatsApp and payment support.",
        href: "/bank-transfer-payment-help",
      },
      {
        title: "Payment & Security",
        text: "Order status boundaries and guidance on protecting personal banking details.",
        href: "/payment-security",
      },
    ],
  },
  {
    title: "After-sales & support",
    items: [
      {
        title: "Returns & Refunds",
        text: "14-day return windows, item condition and steps before sending anything back.",
        href: "/returns",
      },
      {
        title: "About CNFANS UK",
        text: "Independent retailer details, factory supply, retail from 1 item and wholesale.",
        href: "/about",
      },
      {
        title: "Contact",
        text: "Email support for product, sizing or existing order questions.",
        href: "/contact",
      },
      {
        title: "Direct Support Channels",
        text: "WhatsApp, Telegram and direct contact links.",
        href: "/connect",
      },
    ],
  },
];

export default function CustomerCarePage() {
  return (
    <div className="support-page care-page">
      <JsonLd data={careSchemas} />
      <section className="support-hero support-hero-compact">
        <div className="support-hero-title">
          <p className="support-kicker">Support</p>
          <h1>Customer Care</h1>
        </div>
        <p>
          Use the CNFANS UK Help Centre to find direct answers on ordering, sizing tools, 29-country UK, European and US
          shipping, payment confirmation, order tracking and returns.
        </p>
      </section>

      <section className="care-overview">
        <p>
          Choose the topic that matches what you need. If your question is about an existing order, include your CNFANS
          UK order number when contacting support—and note that CNFANS.co.uk is an independent clothing retailer separate
          from CNFans.com.
        </p>
      </section>

      <section className="care-groups" aria-label="Customer care sections">
        {careGroups.map((group) => (
          <article key={group.title}>
            <h2>{group.title}</h2>
            <div>
              {group.items.map((item) => (
                <Link href={item.href} key={item.href} prefetch={false}>
                  <span>{item.title}</span>
                  <p>{item.text}</p>
                </Link>
              ))}
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
