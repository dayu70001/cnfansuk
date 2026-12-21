import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { SITE_NAME, SITE_URL } from "@/lib/site";

const pageDescription =
  "Online website payment is temporarily unavailable on CNFans UK: checkout records an order request without taking payment, orders are confirmed via WhatsApp, and sensitive banking details are never requested.";

export const metadata: Metadata = {
  title: { absolute: "Payment & Security | CNFans UK" },
  description: pageDescription,
  alternates: { canonical: `${SITE_URL}/payment-security` },
};

const paymentSecuritySchemas = [
  {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "Payment & Security",
    description: pageDescription,
    url: `${SITE_URL}/payment-security`,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
  },
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "Payment & Security", item: `${SITE_URL}/payment-security` },
    ],
  },
];

export default function PaymentSecurityPage() {
  return (
    <article className="policy-page" aria-labelledby="payment-security-title">
      <JsonLd data={paymentSecuritySchemas} />
      <header className="policy-header">
        <p className="eyebrow">Payment information</p>
        <h1 id="payment-security-title">Payment &amp; Security</h1>
      </header>

      <section className="policy-section">
        <h2>Current payment arrangements</h2>
        <p>
          Online payment through the website is temporarily unavailable, so submitting a CNFANS UK order records your
          request without taking payment. Use the WhatsApp button shown on the Payment step to confirm your order and
          receive the next steps—for step-by-step confirmation help, see{" "}
          <Link href="/bank-transfer-payment-help" prefetch={false}>Order and Payment Help</Link>.
        </p>
        <p>
          Never send passwords, bank login information, full card details or one-time verification codes in any message.
        </p>
      </section>

      <section className="policy-section">
        <h2>Order review &amp; status boundaries</h2>
        <p>
          An order number confirms only that your order request was recorded—it does not mean payment has been taken or
          that processing has started. We review order details with you on WhatsApp before processing, and you can check
          recorded order status anytime on <Link href="/track-order" prefetch={false}>Track Your Order</Link>.
        </p>
      </section>

      <section className="policy-section">
        <h2>Payment issues &amp; verification</h2>
        <p>
          For questions about a new or existing order, contact us through the <Link href="/contact" prefetch={false}>Contact page</Link> and
          include your CNFANS UK order number. If you have already made a payment for an existing order, contact us first
          and do not send a duplicate payment while we check it.
        </p>
      </section>
    </article>
  );
}
