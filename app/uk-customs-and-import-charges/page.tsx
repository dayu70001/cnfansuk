import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { BUSINESS_POLICY } from "@/lib/businessPolicy";
import { buildGuideMetadata } from "@/lib/seoPage";
import { SITE_NAME, SITE_URL } from "@/lib/site";

const pageDescription =
  "Learn what to expect about customs and import charges on CNFans UK orders delivered in the UK under our current delivery arrangement, where VAT and customs duties are included across all available routes.";

export const metadata: Metadata = buildGuideMetadata({
  path: "/uk-customs-and-import-charges",
  title: "UK Customs & Import Charges | CNFans UK",
  description: "Learn what to expect about customs and import charges on CNFans UK orders delivered in the UK under our current delivery arrangement, where VAT and customs duties are included across all available routes.",
});

const customsSchemas = [
  {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "UK Customs & Import Charges",
    description: pageDescription,
    url: `${SITE_URL}/uk-customs-and-import-charges`,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
  },
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "UK Customs & Import Charges", item: `${SITE_URL}/uk-customs-and-import-charges` },
    ],
  },
];

export default function UkCustomsAndImportChargesPage() {
  return (
    <div className="support-page support-page-flow">
      <JsonLd data={customsSchemas} />
      <section className="support-hero support-hero-compact">
        <div className="support-hero-title">
          <p className="support-kicker">UK delivery support</p>
          <h1>UK Customs &amp; Import Charges</h1>
        </div>
        <p>
          No — under our current delivery process, customers are not asked to pay additional customs or import charges when their order is delivered.{" "}
          {BUSINESS_POLICY.vatAndDutiesStatement}
        </p>
      </section>

      <section className="delivery-flow" aria-label="UK customs and import charge information">
        <article>
          <span>01</span>
          <div>
            <h2>Do I need to pay extra customs charges on delivery?</h2>
            <p>
              Under the current CNFANS UK delivery arrangement, customers are not asked to pay an additional customs or import
              charge when their order is delivered.
            </p>
          </div>
        </article>
        <article>
          <span>02</span>
          <div>
            <h2>What does the price at checkout cover?</h2>
            <p>
              The order amount is shown before payment. This page does not break that amount down into tax or duty components;
              it explains the current UK delivery experience. Customers are not asked for a separate customs or import payment
              when the parcel is delivered under this arrangement.
            </p>
          </div>
        </article>
        <article>
          <span>03</span>
          <div>
            <h2>What if I receive an unexpected customs payment request?</h2>
            <p>
              If you are unsure, do not pay immediately. Check that the message is genuinely connected to the delivery, keep
              your CNFANS order number and <Link href="/contact" prefetch={false}>contact our support team</Link> so we can check the
              order-specific situation. Do not share passwords, bank login details or full card details.
            </p>
          </div>
        </article>
        <article>
          <span>04</span>
          <div>
            <h2>Where does this guidance apply?</h2>
            <p>
              This page explains the UK delivery experience in detail. Across all 29 confirmed UK, European and US
              checkout destinations shown on our <Link href="/delivery" prefetch={false}>delivery page</Link>,{" "}
              {BUSINESS_POLICY.vatAndDutiesStatement.toLowerCase()} {BUSINESS_POLICY.otherDestinationsNotice}
            </p>
          </div>
        </article>
      </section>

      <section className="policy-list" aria-label="Customs and import charge questions">
        <article>
          <span>UK deliveries</span>
          <div>
            <h2>Will I be charged customs when my CNFANS UK order arrives?</h2>
            <p>Under our current UK delivery arrangement, customers are not asked to pay a separate customs or import charge on delivery.</p>
          </div>
        </article>
        <article>
          <span>Courier requests</span>
          <div>
            <h2>Do I need to pay the courier extra money for customs?</h2>
            <p>A separate customs or import payment is not normally requested from customers at delivery under the current arrangement.</p>
          </div>
        </article>
        <article>
          <span>Unexpected requests</span>
          <div>
            <h2>What should I do if I receive an unexpected payment request?</h2>
            <p>Verify the delivery message, keep your order number and contact CNFANS UK through the <Link href="/contact" prefetch={false}>official contact page</Link> if you are unsure.</p>
          </div>
        </article>
        <article>
          <span>Coverage</span>
          <div>
            <h2>Does this page apply outside the UK?</h2>
            <p>
              This page focuses on the current UK delivery experience. Across all available UK, European and US delivery
              services, VAT and customs duties are included — see our <Link href="/delivery" prefetch={false}>delivery page</Link> for
              destination-specific services and rates.
            </p>
          </div>
        </article>
        <article>
          <span>Information</span>
          <div>
            <h2>Is this general UK tax advice?</h2>
            <p>No. This page describes the current CNFANS UK delivery arrangement and customer experience, not general tax or customs advice.</p>
          </div>
        </article>
      </section>

      <section className="support-notice">
        <span>More delivery information</span>
        <p>
          Read our <Link href="/delivery" prefetch={false}>delivery information</Link>, or visit{" "}
          <Link href="/how-to-order" prefetch={false}>How to Order</Link> for the steps before and after checkout.
        </p>
      </section>
    </div>
  );
}
