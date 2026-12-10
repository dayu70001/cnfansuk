import type { Metadata } from "next";
import Link from "next/link";
import { SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Customer Care & Help Centre",
  description:
    "Find CNFANS UK customer care guides covering ordering, sizing, UK and European delivery, tracking, returns and direct support channels.",
  alternates: { canonical: `${SITE_URL}/customer-care` },
};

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
        title: "Size Guide",
        text: "Flat-lay measurement notes to help you choose the right fit.",
        href: "/size-guide",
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
        text: "Preparation times, shipping rates, last-mile carriers and delivery FAQs.",
        href: "/delivery",
      },
      {
        title: "Track Your Order",
        text: "Check order status updates and parcel tracking progress.",
        href: "/track-order",
      },
      {
        title: "Order & Payment Help",
        text: "Current checkout confirmation flow and payment support.",
        href: "/bank-transfer-payment-help",
      },
    ],
  },
  {
    title: "After-sales & support",
    items: [
      {
        title: "Returns",
        text: "Return windows, item condition and steps before sending anything back.",
        href: "/returns",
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
      <section className="support-hero support-hero-compact">
        <div className="support-hero-title">
          <p className="support-kicker">Support</p>
          <h1>Customer Care</h1>
        </div>
        <p>Find help before and after placing a CNFANS UK order.</p>
      </section>

      <section className="care-overview">
        <p>
          Choose the topic that matches what you need. If your question is about an existing order, please include your
          CNFANS UK order number when contacting support.
        </p>
      </section>

      <section className="care-groups" aria-label="Customer care sections">
        {careGroups.map((group) => (
          <article key={group.title}>
            <h2>{group.title}</h2>
            <div>
              {group.items.map((item) => (
                <Link href={item.href} key={item.href}>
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
