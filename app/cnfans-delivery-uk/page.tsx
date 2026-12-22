import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { GuideCta } from "@/components/GuideCta";
import { GuideRelated } from "@/components/GuideRelated";
import { BUSINESS_POLICY, formatPolicyMoney, getShippingPolicySnapshot } from "@/lib/businessPolicy";
import { buildGuideMetadata, buildGuidePageSchemas } from "@/lib/seoPage";

const ukShipping = getShippingPolicySnapshot();

export const metadata: Metadata = buildGuideMetadata({
  path: "/cnfans-delivery-uk",
  title: "CNFans UK Delivery Guide | Shipping, Tracking & Order Updates",
  description:
    "Read the CNFans UK delivery guide covering UK carrier choices, preparation and transit estimates, tracking updates and receiving your parcel smoothly.",
});

export default function CnfansDeliveryUkPage() {
  return (
    <div className="seo-page">
      <JsonLd
        data={buildGuidePageSchemas({
          path: "/cnfans-delivery-uk",
          name: "CNFans UK Delivery Guide",
          description: "A practical guide to UK delivery timings, carrier options, tracking and parcel updates for CNFans UK shoppers.",
        })}
      />
      <header className="seo-hero">
        <p className="eyebrow">CNFANS UK guide</p>
        <h1>CNFANS UK Delivery Guide</h1>
        <p className="seo-lead">
          Practical guidance for UK shoppers covering preparation time, UK carrier choices, tracking updates and what to do
          if a parcel is delayed. For live multi-country rates (including Europe and the US), see our{" "}
          <Link href="/delivery" prefetch={false}>Delivery &amp; Shipping page</Link>.
        </p>
      </header>

      <section className="seo-section">
        <h2>UK carrier options and estimated transit</h2>
        <p>
          Preparation or production ({BUSINESS_POLICY.preparationEstimate}) and transit after dispatch are separate stages.
          At Checkout, UK shoppers can choose between:
        </p>
        <ul>
          {ukShipping.ukOptions.map((option) => {
            const fee = formatPolicyMoney(option.price, option.currency);
            const qualifier = option.freeShippingEligible
              ? `free on eligible UK orders of ${ukShipping.thresholds.GBP}+ GBP`
              : "does not qualify for free delivery";
            const badge = option.recommended ? "Recommended standard" : option.serviceType;
            return (
              <li key={option.id}>
                <strong>
                  {option.label} ({badge})
                </strong>{" "}
                — {fee}, {qualifier}; estimated {option.estimate} after dispatch.
              </li>
            );
          })}
        </ul>
        <p>
          {BUSINESS_POLICY.vatAndDutiesStatement} {BUSINESS_POLICY.estimateQualification} Ordering to Europe or the United
          States? Check exact country services on <Link href="/delivery" prefetch={false}>Delivery &amp; Shipping</Link>.
        </p>
      </section>

      <section className="seo-section">
        <h2>Order processing and pre-dispatch updates</h2>
        <p>
          After checkout we review your order details and prepare or produce your item ({BUSINESS_POLICY.preparationEstimate}).{" "}
          {BUSINESS_POLICY.preDispatchReviewStatement} Keep your order number safe — it is the fastest way for our team to
          locate your order.
        </p>
      </section>

      <section className="seo-section">
        <h2>Tracking updates and delays</h2>
        <p>
          Tracking details are shared once provided by the carrier. International tracking can pause briefly between
          handover scans, which is normal. You can check status anytime on <Link href="/track-order" prefetch={false}>Track Your Order</Link>.
          If your parcel is running late:
        </p>
        <ul>
          <li>Check your tracking link for the latest handover or local courier scan.</li>
          <li>Allow extra time around bank holidays, seasonal peaks or customs processing.</li>
          <li>Check safe places, neighbours or courier redelivery cards if a delivery attempt was missed.</li>
          <li>If tracking stalls or marks delivered without arrival, <Link href="/contact" prefetch={false}>contact support</Link> with your order number.</li>
        </ul>
      </section>

      <section className="seo-section">
        <h2>Getting your UK address right</h2>
        <p>
          Double-check your house number, street name, UK postcode and reachable mobile number at Checkout. A small
          postcode or phone typo is one of the most common reasons a parcel is delayed or returned. If you notice an error
          right after submitting your order, message us immediately with your order number.
        </p>
      </section>

      <GuideCta browseLabel="Browse New In" />

      <GuideRelated
        links={[
          { href: "/delivery", title: "Delivery & Shipping Rates", blurb: "Interactive country lookup for UK, Europe and US shipping." },
          { href: "/track-order", title: "Track Order", blurb: "Follow your order once it has been dispatched." },
          { href: "/uk-customs-and-import-charges", title: "UK Customs & Import Charges", blurb: "What to expect for UK deliveries." },
          { href: "/how-to-order", title: "How to Order", blurb: "A simple step-by-step ordering guide." },
        ]}
      />
    </div>
  );
}
