import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { buildGuideMetadata } from "@/lib/seoPage";
import { SITE_NAME, SITE_URL } from "@/lib/site";

const pageDescription =
  "Online website payment is temporarily unavailable on CNFans UK—submitting checkout records your order request without taking payment. Confirm details via WhatsApp from the Payment step.";

export const metadata: Metadata = buildGuideMetadata({
  path: "/bank-transfer-payment-help",
  title: "Order and Payment Help | CNFans UK",
  description: "Online website payment is temporarily unavailable on CNFans UK—submitting checkout records your order request without taking payment. Confirm details via WhatsApp from the Payment step.",
});

const paymentHelpSchemas = [
  {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "Order and Payment Help",
    description: pageDescription,
    url: `${SITE_URL}/bank-transfer-payment-help`,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
  },
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "Order and Payment Help", item: `${SITE_URL}/bank-transfer-payment-help` },
    ],
  },
];

export default function BankTransferPaymentHelpPage() {
  return (
    <div className="support-page support-page-flow">
      <JsonLd data={paymentHelpSchemas} />
      <section className="support-hero support-hero-compact">
        <div className="support-hero-title">
          <p className="support-kicker">Order support</p>
          <h1>Order and Payment Help</h1>
        </div>
        <p>
          Online payment through the website is temporarily unavailable. Placing an order records your request but does not
          take payment. Contact us on WhatsApp from the Payment step to confirm your order and receive the next steps.
        </p>
      </section>

      <section className="support-notice">
        <span>Keep your order number</span>
        <p>
          Your order number helps us find the right order. Do not send full card details, bank login information, passwords
          or one-time verification codes when asking for help.
        </p>
      </section>

      <section className="delivery-flow" aria-label="Order and payment guidance">
        <article>
          <span>01</span>
          <div>
            <h2>When you place an order</h2>
            <p>
              Review your items, delivery details and total in checkout before submitting. The website currently does not
              take online payment when an order is created.
            </p>
          </div>
        </article>
        <article>
          <span>02</span>
          <div>
            <h2>After your order is created</h2>
            <p>
              Keep the order number shown in checkout, then use the WhatsApp button on the Payment step. We will confirm
              your order details with you and provide the next steps.
            </p>
          </div>
        </article>
        <article>
          <span>03</span>
          <div>
            <h2>For an existing order</h2>
            <p>
              If you have a question about an order or a payment made previously, contact us with the order number so we can
              check its recorded status. Do not send another payment while you are waiting for us to review it.
            </p>
          </div>
        </article>
        <article>
          <span>04</span>
          <div>
            <h2>Protect your information</h2>
            <p>
              Share your order number and a short description of the issue. Never send passwords, bank logins, full card
              details or verification codes. You can also use our <Link href="/contact" prefetch={false}>Contact page</Link>.
            </p>
          </div>
        </article>
      </section>

      <section className="policy-list" aria-label="Order and payment questions">
        <article>
          <span>Order payment</span>
          <div>
            <h2>Does placing an order take payment?</h2>
            <p>No. Online payment is temporarily unavailable, so no payment is taken by the website when you submit an order.</p>
          </div>
        </article>
        <article>
          <span>Contacting us</span>
          <div>
            <h2>How do I confirm my order?</h2>
            <p>Use the WhatsApp button shown on the Payment step after checkout. Your order number is included in the pre-filled message.</p>
          </div>
        </article>
        <article>
          <span>Existing orders</span>
          <div>
            <h2>What if I have already made a payment?</h2>
            <p>Contact us with the order number so we can review the order record. Do not send another payment while we check it.</p>
          </div>
        </article>
      </section>

      <section className="support-notice">
        <span>More order help</span>
        <p>
          For security rules and order status boundaries, read{" "}
          <Link href="/payment-security" prefetch={false}>Payment &amp; Security</Link>. For the full order flow, read{" "}
          <Link href="/how-to-order" prefetch={false}>How to Order</Link>, use <Link href="/track-order" prefetch={false}>Track Your Order</Link> or read
          the <Link href="/delivery" prefetch={false}>delivery guidance</Link>.
        </p>
      </section>
    </div>
  );
}
