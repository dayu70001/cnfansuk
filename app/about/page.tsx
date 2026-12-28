import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { BUSINESS_POLICY } from "@/lib/businessPolicy";
import { buildGuideMetadata } from "@/lib/seoPage";
import { fetchSiteSettings } from "@/lib/siteSettings";
import { SITE_NAME, SITE_URL } from "@/lib/site";

export const revalidate = 3600;

const pageDescription =
  "Meet CNFANS UK, an independent clothing retailer with its own clothing factory, retail from one item, wholesale, custom requests and international delivery.";

export const metadata: Metadata = buildGuideMetadata({
  path: "/about",
  title: "About CNFANS UK | Clothing & Production Experience",
  description: pageDescription,
});

const trustCards = [
  {
    title: "Own clothing factory",
    text: "Our own factory focuses mainly on clothing, supported by family factories and manufacturing partners across our supply network.",
  },
  {
    title: "Retail, wholesale & custom",
    text: "Order from a single item, ask about quantity-based wholesale discounts, or discuss a custom clothing request with the team.",
  },
  {
    title: "Order preparation & support",
    text: `Normal preparation or production takes ${BUSINESS_POLICY.preparationEstimate}. ${BUSINESS_POLICY.preDispatchReviewStatement}`,
  },
];

const aboutSchemas = [
  {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    name: "About CNFANS UK",
    description: pageDescription,
    url: `${SITE_URL}/about`,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
    mainEntity: {
      "@type": "Organization",
      name: SITE_NAME,
      url: SITE_URL,
      email: "dayu70001@gmail.com",
      description: pageDescription,
      areaServed: ["GB", "EU", "US"],
    },
  },
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "About CNFANS UK", item: `${SITE_URL}/about` },
    ],
  },
];

export default async function AboutPage() {
  const { homepage } = await fetchSiteSettings();
  const showroomVisual = homepage.homeEditImage;

  return (
    <div className="about-page">
      <JsonLd data={aboutSchemas} />
      <section className="about-hero">
        <div>
          <p className="about-kicker">ABOUT CNFANS UK</p>
          <h1>Factory-Direct Clothing for the UK &amp; Europe</h1>
        </div>
        <p>
          CNFANS UK is an independent clothing retailer serving customers across the UK, Europe and the US. We operate our
          own clothing factory alongside manufacturing partners, adding new clothing styles to our catalogue each week.
        </p>
      </section>

      <section className="about-trust-grid" aria-label="CNFANS UK brand principles">
        {trustCards.map((card) => (
          <article key={card.title}>
            <h2>{card.title}</h2>
            <p>{card.text}</p>
          </article>
        ))}
      </section>

      {showroomVisual?.imageUrl ? (
        <figure className="about-editorial-figure">
          <div className="about-editorial-frame">
            <img
              src={showroomVisual.imageUrl}
              alt={showroomVisual.label || "CNFANS UK clothing range"}
              loading="lazy"
              decoding="async"
              style={{ objectFit: showroomVisual.imageFit, objectPosition: showroomVisual.imagePosition || "center center" }}
            />
          </div>
          <figcaption>Selected styles from the CNFANS UK everyday clothing range.</figcaption>
        </figure>
      ) : null}

      <section className="about-story-card">
        <h2>Production, wholesale and custom sourcing</h2>
        <div className="about-story-copy">
          <p>
            Every order can start from one item for everyday retail. Customers planning larger quantities can enquire about
            wholesale pricing and quantity-based discounts, or discuss a custom clothing request where options, pricing and
            timing are confirmed beforehand.
          </p>
          <p>
            If you are looking for a particular silhouette, you can also send a reference image through our support channels
            and ask us to check for a similar style. Available options and terms depend on the request, and an exact match
            cannot be guaranteed.
          </p>
        </div>
      </section>

      <section className="about-story-card">
        <h2>Sizing help and order preparation</h2>
        <div className="about-story-copy">
          <p>
            Before ordering, customers can discuss sizing using their height, weight, preferred fit and the flat
            measurements of a garment that already fits well. Normal preparation or production usually takes{" "}
            {BUSINESS_POLICY.preparationEstimate}. {BUSINESS_POLICY.preDispatchReviewStatement}{" "}
            {BUSINESS_POLICY.referenceImageBoundary}
          </p>
          <p>
            For step-by-step checkout guidance, see <Link href="/how-to-order" prefetch={false}>How to Order</Link>. For full shipping rates,
            carrier options and transit estimates, read <Link href="/delivery" prefetch={false}>Delivery &amp; Shipping</Link>, or use the{" "}
            <Link href="/cnfans-size-guide" prefetch={false}>CNFANS size guide</Link> and <Link href="/category/new-in" prefetch={false}>New In</Link> catalogue.
          </p>
        </div>
      </section>

      <section className="about-story-card">
        <h2>An independent clothing business</h2>
        <div className="about-story-copy">
          <p>
            CNFANS.co.uk is an independent clothing retailer, not CNFans.com or an official replacement. Orders, balances
            and account records held by CNFans.com remain with that service; we cannot access or transfer them.
          </p>
          <p>
            To compare direct retail with a purchasing-agent workflow, see our{" "}
            <Link href="/cnfans-alternative" prefetch={false}>direct-shopping overview &amp; FAQs</Link>. For help with a product or an
            existing CNFANS.co.uk order, use our <Link href="/contact" prefetch={false}>contact page</Link>.
          </p>
        </div>
      </section>
    </div>
  );
}
