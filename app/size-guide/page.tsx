import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { MetaPixelEventLink } from "@/components/MetaPixelEventLink";
import { SITE_NAME, SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Clothing Size Guide",
  description: "Find sizing guidance and learn how to compare garment measurements with clothing you already own.",
  alternates: { canonical: `${SITE_URL}/size-guide` },
};

const sizeGuideSchemas = [
  {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "Clothing Size Guide",
    description: "Quick flat-lay garment measurement guide for tops, bottoms and sets on CNFans UK.",
    url: `${SITE_URL}/size-guide`,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
  },
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "Size Guide", item: `${SITE_URL}/size-guide` },
    ],
  },
];

const measureGroups = [
  {
    title: "Tops",
    points: ["Flat Chest Width (pit-to-pit, not full chest circumference)", "Shoulder", "Body Length", "Sleeve Length"],
  },
  {
    title: "Bottoms",
    points: ["Flat Waist Width (across waistband, not full waist circumference)", "Hip", "Inseam", "Trouser Length"],
  },
  {
    title: "Co-ords & Sets",
    points: ["Check both top (chest, length, sleeve) and bottom (waist, length) flat measurements separately"],
  },
];

const fitNotes = [
  "Sizing can vary by style, cut and fabric.",
  "Use the measurements on each product page as the main reference.",
  "Compare with a similar item you already own, measured laid flat.",
  "Do not choose size by height and weight alone.",
];

export default function SizeGuidePage() {
  return (
    <div className="support-page size-page">
      <JsonLd data={sizeGuideSchemas} />
      <section className="support-hero support-hero-compact">
        <div className="support-hero-title">
          <p className="support-kicker">Quick measurement checklist</p>
          <h1>Size Guide</h1>
        </div>
        <p>
          Use flat garment measurements in centimetres as your main sizing reference before ordering. For category-by-category
          fit notes, read our <Link href="/cnfans-size-guide" prefetch={false}>full CNFANS UK Size Guide</Link>, or calculate an M–XXL
          menswear starting size in the <Link href="/size-recommender" prefetch={false}>Size Recommender</Link>.
        </p>
      </section>

      <section className="size-intro">
        <h2>How to measure</h2>
        <p>
          Compare the product measurements with a similar item you already own, measured laid flat. Different styles may fit relaxed, oversized or slim.
        </p>
      </section>

      <section className="measure-grid" aria-label="Measurement guide">
        {measureGroups.map((group) => (
          <article key={group.title}>
            <h2>{group.title}</h2>
            <ul>
              {group.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </article>
        ))}
      </section>

      <section className="fit-note-list" aria-label="Fit notes">
        {fitNotes.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </section>

      <section className="size-help-panel">
        <div>
          <span>Need Help?</span>
          <p>If you are between sizes or unsure about the fit, email us with your height, weight, usual size, item name or link and preferred fit.</p>
        </div>
        <MetaPixelEventLink
          href="mailto:dayu70001@gmail.com"
          eventName="ContactEmail"
          eventParams={{
            source_page: "size_guide",
            placement: "size_guide_email",
            button_label: "Email support",
            destination: "email",
          }}
        >
          dayu70001@gmail.com
        </MetaPixelEventLink>
      </section>
    </div>
  );
}
