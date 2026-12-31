import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { SITE_NAME, SITE_URL } from "@/lib/site";

const pageDescription =
  "Current CNFans UK order and payment information, including WhatsApp confirmation and ways to protect your details.";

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
          Online payment through the website is temporarily unavailable. Submitting an order records your request but does
          not take payment. We currently accept PayPal and bank transfers, arranged after you use the WhatsApp button shown
          on the Payment step to confirm your order and payment details with our team. For step-by-step help, see{" "}
          <Link href="/bank-transfer-payment-help" prefetch={false}>Order and Payment Help</Link>.
        </p>
        <p>
          Do not send passwords, bank login information, full card details or one-time verification codes in a message.
        </p>
      </section>

      <section className="policy-section">
        <h2>Order review</h2>
        <p>
          We review order details with you on WhatsApp before processing. An order number confirms that an order request was
          recorded; it does not mean that payment was taken or that the order has been confirmed. You can check recorded
          order status on <Link href="/track-order" prefetch={false}>Track Your Order</Link>.
        </p>
      </section>

      <section className="policy-section">
        <h2>Payment issues</h2>
        <p>
          For questions about a new or existing order, contact us through the <Link href="/contact" prefetch={false}>Contact page</Link> and
          include your order number. If you have already made a payment for an existing order, contact us before making any
          further payment.
        </p>
      </section>
    </article>
  );
}
