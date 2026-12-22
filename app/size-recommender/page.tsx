import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { SizeRecommenderClient } from "./SizeRecommenderClient";
import { SIZE_REFERENCE } from "@/lib/sizeRecommender";
import { buildGuideMetadata } from "@/lib/seoPage";
import { SITE_NAME, SITE_URL } from "@/lib/site";

const pageDescription =
  "Free browser-based CNFans UK menswear size calculator: enter height (140–210 cm), weight (40–160 kg), body chest (70–150 cm) and fit preference for an approximate M–XXL starting size with no signup.";

export const metadata: Metadata = buildGuideMetadata({
  path: "/size-recommender",
  title: "CNFans Size Recommender | M–XXL Men's Clothing",
  description: pageDescription,
});

const recommenderSchemas = [
  {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "CNFans Size Recommender",
    description: pageDescription,
    url: `${SITE_URL}/size-recommender`,
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Any",
    isAccessibleForFree: true,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
  },
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "Size Recommender", item: `${SITE_URL}/size-recommender` },
    ],
  },
];

export default function SizeRecommenderPage() {
  return (
    <div className="seo-page size-recommender-page">
      <JsonLd data={recommenderSchemas} />
      <nav className="category-breadcrumb" aria-label="Breadcrumb">
        <Link href="/" prefetch={false}>Home</Link><span aria-hidden="true">/</span><span>Size Recommender</span>
      </nav>
      <header className="seo-hero">
        <p className="eyebrow">CNFANS UK sizing tool</p>
        <h1>CNFANS Size Recommender</h1>
        <p className="seo-lead">
          The CNFANS UK Size Recommender is a free, no-signup calculator that uses body chest first (70–150 cm), with
          height (140–210 cm), weight (40–160 kg) and preferred fit (Slim, Regular or Relaxed), to estimate an
          approximate M–XXL menswear starting size. All calculations run locally in your browser without saving your
          measurements; treat the output as a starting reference, not a promise of fit.
        </p>
      </header>

      <section className="seo-section" aria-labelledby="size-tool-heading">
        <h2 id="size-tool-heading">Get a general size recommendation</h2>
        <p>
          Measure your body chest, rather than using a garment measurement. The figures below are general references;
          individual product measurements should take priority when available.
        </p>
        <SizeRecommenderClient />
      </section>

      <section className="seo-section" aria-labelledby="size-reference-heading">
        <h2 id="size-reference-heading">General Chinese Menswear Reference</h2>
        <p>
          These are approximate general reference measurements; individual garments and cuts can differ. Garment chest is the
          full circumference of a finished garment; flat chest is the width measured across the garment under the arms.
        </p>
        <p className="size-recommender-table-hint">On a small screen, scroll the table horizontally to compare all measurements.</p>
        <div className="first-party-table-wrap size-recommender-table-wrap" role="region" aria-label="Approximate general size reference table" tabIndex={0}>
          <table className="first-party-table size-recommender-table">
            <caption>Approximate general reference — measurements in centimetres unless stated otherwise.</caption>
            <thead>
              <tr>
                <th scope="col">Size</th>
                <th scope="col">Chinese reference</th>
                <th scope="col">Garment chest</th>
                <th scope="col">Flat chest</th>
                <th scope="col">Shoulder</th>
                <th scope="col">Length</th>
                <th scope="col">Sleeve</th>
                <th scope="col">Height</th>
                <th scope="col">Weight</th>
              </tr>
            </thead>
            <tbody>
              {SIZE_REFERENCE.map((row) => (
                <tr key={row.size}>
                  <th scope="row">{row.size}</th>
                  <td>{row.chineseReference}</td>
                  <td>{row.garmentChest} cm <span className="size-recommender-range">({row.garmentChestRange})</span></td>
                  <td>{row.flatChest} cm</td>
                  <td>{row.shoulder}</td>
                  <td>{row.length}</td>
                  <td>{row.sleeve}</td>
                  <td>{row.heightRange}</td>
                  <td>{row.weightRange}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="seo-section">
        <h2>How the recommendation works</h2>
        <p>
          Your body chest measurement is the primary input. The tool adds 8 cm for a slim fit, 12 cm for regular or 16 cm
          for relaxed, then starts with the smallest available garment chest that meets that target. Height and weight are
          secondary checks and can move the result up by no more than one size when both point higher. They will not lower
          a size required by the chest calculation.
        </p>
        <p>
          If your target is above the XXL reference, the tool shows XXL as the closest available size and advises checking
          the item measurements. When height, weight and chest suggest different ranges, the result is marked low confidence
          rather than presented as exact.
        </p>
      </section>

      <section className="seo-section">
        <h2>Check the individual style</h2>
        <p>
          Different brands and styles can fit differently. Puffer jackets, down jackets, oversized cuts and drop-shoulder
          pieces may measure larger than this general reference. Always compare the product&rsquo;s own measurements when
          they are available.
        </p>
      </section>

      <section className="seo-section size-recommender-related-links" aria-label="Related sizing and ordering guides">
        <p>For measuring advice and broader fit notes, visit the <Link href="/cnfans-size-guide" prefetch={false}>CNFANS size guide</Link> or our <Link href="/size-guide" prefetch={false}>quick Size Guide</Link>.</p>
        <p>Ready to browse? See <Link href="/how-to-order" prefetch={false}>how to order from CNFANS UK</Link>.</p>
      </section>
    </div>
  );
}
