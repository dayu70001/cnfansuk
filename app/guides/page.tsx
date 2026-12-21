import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { fetchSafeGuideProducts } from "@/lib/guideProducts";
import { PHASE_FOUR_GUIDES } from "@/lib/phaseFourGuides";
import { PHASE_THREE_GUIDES } from "@/lib/phaseThreeGuides";
import { PHASE_FIVE_PUBLIC_GUIDES } from "@/lib/phaseFiveGuides";
import { PHASE_SIX_GUIDES } from "@/lib/phaseSixGuides";
import { PHASE_EIGHT_GUIDES } from "@/lib/phaseEightGuides";
import { buildGuideIndexSchemas, buildGuideMetadata } from "@/lib/seoPage";

export const revalidate = 3600;

const PAGE_TITLE = "Clothing Guides & Buying Advice UK | CNFans UK";
const PAGE_DESCRIPTION =
  "Browse CNFANS UK guides covering sizing, flat measurements, pre-dispatch quality checks, outerwear, hoodies, trousers, spreadsheets and UK, European & US delivery.";

export const metadata: Metadata = buildGuideMetadata({
  path: "/guides",
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
});

const coreGuides = [
  { href: "/how-to-order", title: "How to Order", blurb: "Five clear steps from browsing to WhatsApp confirmation and tracking." },
  { href: "/cnfans-size-guide", title: "CNFans UK Size Guide", blurb: "Flat-lay measurement notes for hoodies, jackets, tops and bottoms." },
  { href: "/cnfans-qc-photos", title: "CNFans QC & Pre-Dispatch Photos", blurb: "What to check on product listings and in your pre-shipment photos." },
  { href: "/cnfans-delivery-uk", title: "CNFans UK Delivery Guide", blurb: "Timings, tracking and practical advice for receiving parcels in the UK." },
  { href: "/cnfans-alternative", title: "CNFans Alternative for UK & Europe", blurb: "Compare independent direct clothing retail against a purchasing agent." },
  { href: "/cnfans-spreadsheet", title: "CNFans Spreadsheet UK", blurb: "How shared clothing lists work alongside our live category directory." },
  { href: "/cnfans-status", title: "CNFans Website Status", blurb: "Dated status check note for CNFans.com and independent store details." },
  { href: "/cnfans-finds", title: "CNFans Finds UK", blurb: "Quick directory linking into our live Outerwear, Tops, Bottoms and Sets." },
  { href: "/cnfans-hoodie-finds", title: "CNFans Hoodie Finds UK", blurb: "Everyday pullover and zip hoodies, sweatshirts and layering picks." },
  { href: "/cnfans-jacket-finds", title: "CNFans Jacket Finds UK", blurb: "Outerwear, puffer jackets and everyday UK layering styles." },
];

type GuideCard = { href: string; title: string; blurb: string };

const allEditorialCards = new Map<string, GuideCard>([
  ...PHASE_THREE_GUIDES.map((g): [string, GuideCard] => [g.path, { href: g.path, title: g.h1, blurb: g.blurb }]),
  ...PHASE_FIVE_PUBLIC_GUIDES.map((g): [string, GuideCard] => [g.path, { href: g.path, title: g.h1, blurb: g.description }]),
  ...PHASE_SIX_GUIDES.map((g): [string, GuideCard] => [g.path, { href: g.path, title: g.h1, blurb: g.description }]),
  ...PHASE_EIGHT_GUIDES.map((g): [string, GuideCard] => [g.path, { href: g.path, title: g.h1, blurb: g.description }]),
  ...PHASE_FOUR_GUIDES.map((g): [string, GuideCard] => [g.path, { href: g.path, title: g.h1, blurb: g.description }]),
]);

const topicSections: Array<{ id: string; heading: string; intro: string; paths: string[] }> = [
  {
    id: "sizing-and-fit",
    heading: "Sizing, Fit & Fabric Guides",
    intro: "Compare flat measurements, shoulder drop, layering ease and cotton fleece weights before ordering.",
    paths: [
      "/cnfans-size-up-or-true-to-size",
      "/cnfans-hoodie-sizing",
      "/cnfans-jacket-sizing",
      "/cnfans-puffer-jacket-sizing",
      "/cnfans-tracksuit-sizing",
      "/cnfans-jeans-sizing",
      "/cnfans-size-labels-vs-measurements",
      "/cnfans-same-size-different-fit",
      "/cnfans-hoodie-fabric-weight",
    ],
  },
  {
    id: "qc-and-checks",
    heading: "Pre-Dispatch Checks & QC",
    intro: "Practical checklists for inspecting stitching, baffle loft, proportion and colour in listing and pre-shipment photos.",
    paths: [
      "/cnfans-qc-photos-fit",
      "/cnfans-hoodie-qc",
      "/cnfans-jacket-qc",
      "/cnfans-puffer-qc",
      "/cnfans-product-photos-vs-qc-photos",
    ],
  },
  {
    id: "outerwear-guides",
    heading: "Outerwear & Jacket Guides",
    intro: "Layering advice across insulated puffers, windbreakers, reversible styles, leather and denim jackets.",
    paths: [
      "/cnfans-winter-jacket-finds",
      "/cnfans-down-jacket-finds",
      "/cnfans-windbreaker-finds",
      "/cnfans-reversible-jacket-finds",
      "/cnfans-leather-jacket-finds",
      "/cnfans-denim-jacket-finds",
    ],
  },
  {
    id: "tops-guides",
    heading: "Tops, Hoodies & Knitwear Guides",
    intro: "Fabric weight, collar construction and silhouette notes for everyday tees, sweatshirts, shirts and knitwear.",
    paths: [
      "/cnfans-t-shirt-finds",
      "/cnfans-graphic-t-shirt-finds",
      "/cnfans-embroidered-t-shirt-finds",
      "/cnfans-sweatshirt-finds",
      "/cnfans-long-sleeve-finds",
      "/cnfans-polo-shirt-finds",
      "/cnfans-shirt-finds",
      "/cnfans-embroidered-shirt-finds",
      "/cnfans-sweater-finds",
      "/cnfans-cardigan-finds",
      "/cnfans-knitwear-finds",
    ],
  },
  {
    id: "bottoms-and-sets-guides",
    heading: "Trousers, Jeans, Sets & Seasonal Guides",
    intro: "Denim cuts, utility cargos, matching tracksuits and repeatable UK outfit combinations.",
    paths: [
      "/cnfans-jeans-finds",
      "/cnfans-baggy-jeans-finds",
      "/cnfans-slim-straight-jeans-finds",
      "/cnfans-trouser-finds",
      "/cnfans-cargo-pants-finds",
      "/cnfans-shorts-finds",
      "/cnfans-denim-shorts-finds",
      "/cnfans-tracksuit-finds",
      "/cnfans-co-ord-finds",
      "/cnfans-streetwear-finds",
      "/cnfans-summer-outfits",
      "/cnfans-men-clothing-finds",
      "/cnfans-uk-new-in",
    ],
  },
  {
    id: "spreadsheets-and-shipping",
    heading: "Spreadsheets, Links & Parcel Weight",
    intro: "Troubleshooting expired spreadsheet links, comparing community lists with live catalogues, and understanding parcel weights.",
    paths: [
      "/cnfans-dead-links",
      "/cnfans-spreadsheet-search-tips",
      "/cnfans-finds-vs-spreadsheet",
      "/cnfans-reddit",
      "/cnfans-estimated-weight-vs-actual-weight",
      "/cnfans-volumetric-weight",
      "/cnfans-rehearsal-shipping",
      "/cnfans-haul-weight",
      "/cnfans-puffer-weight",
      "/cnfans-packaging-weight",
    ],
  },
];

function formatVisibleBrandName(value: string) {
  return value.replaceAll("CNFans UK", "CNFANS UK").replaceAll("CNFans", "CNFANS");
}

export default async function GuidesPage() {
  const renderedPaths = new Set(topicSections.flatMap((s) => s.paths));
  const extraGuides = Array.from(allEditorialCards.values()).filter((card) => !renderedPaths.has(card.href));

  // Fetch a small set of active public catalog thumbnails (cached 1h ISR)
  // solely for the Featured Guide + 6 Selected Guides editorial showcase.
  const [hoodieSamples, pufferSamples, jeansSamples, jacketSamples, tracksuitSamples] = await Promise.all([
    fetchSafeGuideProducts({ category: "tops", subcategory: "hoodies", limit: 3 }, { limit: 3 }),
    fetchSafeGuideProducts({ category: "outerwear", subcategory: "puffers", limit: 2 }, { limit: 1 }),
    fetchSafeGuideProducts({ category: "bottoms", subcategory: "jeans", limit: 2 }, { limit: 1 }),
    fetchSafeGuideProducts({ category: "outerwear", subcategory: "jackets", limit: 2 }, { limit: 1 }),
    fetchSafeGuideProducts({ category: "co-ords-sets", subcategory: "tracksuits", limit: 2 }, { limit: 1 }),
  ]);

  const featuredImage = hoodieSamples[0]?.images?.[0] || "";
  const featuredAlt = hoodieSamples[0]?.name
    ? `${hoodieSamples[0].name} — hoodie fit reference for CNFANS UK sizing guide`
    : "Hoodie silhouette reference";

  const selectedGuides = [
    {
      href: "/cnfans-puffer-jacket-sizing",
      topic: "Outerwear Sizing",
      title: "Puffer Jacket Sizing: Leaving Room for Layers",
      blurb: "How insulated baffle loft affects internal ease over hoodies and knitwear.",
      image: pufferSamples[0]?.images?.[0] || "",
      alt: pufferSamples[0]?.name || "Puffer jacket layering reference",
    },
    {
      href: "/cnfans-jeans-sizing",
      topic: "Denim Fit",
      title: "Jeans Sizing: Flat Waist, Rise & Leg Opening",
      blurb: "Check flat waistband, front rise, thigh ease and inseam before choosing a cut.",
      image: jeansSamples[0]?.images?.[0] || "",
      alt: jeansSamples[0]?.name || "Denim jeans fit reference",
    },
    {
      href: "/cnfans-size-up-or-true-to-size",
      topic: "Fit Advice",
      title: "Should You Size Up or Buy True to Size?",
      blurb: "Why flat-lay garment measurements give a clearer answer than S/M/L labels.",
      image: hoodieSamples[1]?.images?.[0] || hoodieSamples[0]?.images?.[0] || "",
      alt: hoodieSamples[1]?.name || "Apparel sizing reference",
    },
    {
      href: "/cnfans-hoodie-fabric-weight",
      topic: "Hoodies",
      title: "Hoodie Fabric Weight & Layering Notes",
      blurb: "Match midweight and heavier fleece silhouettes to UK seasons and outerwear.",
      image: hoodieSamples[2]?.images?.[0] || hoodieSamples[0]?.images?.[0] || "",
      alt: hoodieSamples[2]?.name || "Hoodie drape reference",
    },
    {
      href: "/cnfans-jacket-finds",
      topic: "Outerwear",
      title: "CNFANS Jacket Finds UK",
      blurb: "Compare everyday jackets, overshirts, windbreakers and winter layers.",
      image: jacketSamples[0]?.images?.[0] || "",
      alt: jacketSamples[0]?.name || "Jacket styling reference",
    },
    {
      href: "/cnfans-tracksuit-sizing",
      topic: "Co-ords & Sets",
      title: "Tracksuit Sizing: Matching Top & Bottom Proportions",
      blurb: "Balance chest room and jogger rise when both pieces come under one size label.",
      image: tracksuitSamples[0]?.images?.[0] || "",
      alt: tracksuitSamples[0]?.name || "Tracksuit set reference",
    },
  ];

  return (
    <div className="seo-page guides-index">
      <JsonLd data={buildGuideIndexSchemas({ name: "CNFANS UK Clothing Guides", description: PAGE_DESCRIPTION })} />
      <header className="seo-hero">
        <p className="eyebrow">CNFANS UK editorial</p>
        <h1>CNFANS UK Clothing Guides</h1>
        <p className="seo-lead">
          Practical sizing advice, flat-lay measurement guides, pre-dispatch checklists and category buying notes —
          linked directly to our live clothing catalogue.
        </p>
        <nav className="seo-toc" aria-label="Jump to guide topics">
          <a href="#selected-guides">Selected Guides</a>
          <a href="#start-here">Start Here</a>
          {topicSections.map((section) => (
            <a href={`#${section.id}`} key={section.id}>
              {section.heading.split(" ")[0].replace(/,$/, "") === "Pre-Dispatch"
                ? "QC & Checks"
                : section.heading.split("&")[0].trim()}
            </a>
          ))}
        </nav>
      </header>

      <section className="guides-featured" aria-labelledby="featured-guide-heading">
        {featuredImage ? (
          <Link className="guides-featured-media" href="/cnfans-hoodie-sizing" prefetch={false} aria-label="Read CNFANS Hoodie Sizing guide">
            <img src={featuredImage} alt={featuredAlt} loading="eager" decoding="async" />
          </Link>
        ) : null}
        <div className="guides-featured-body">
          <span className="guides-editorial-kicker">Featured Guide · Sizing</span>
          <h2 id="featured-guide-heading">
            <Link href="/cnfans-hoodie-sizing" prefetch={false}>
              CNFANS Hoodie Sizing: What to Measure First
            </Link>
          </h2>
          <p>
            A hoodie can look roomy across the chest yet feel narrow through the shoulders or short at the sleeve. Start
            with five simple flat-lay measurements from a hoodie you already wear.
          </p>
          <Link className="guides-featured-cta" href="/cnfans-hoodie-sizing" prefetch={false}>
            Read sizing guide →
          </Link>
        </div>
      </section>

      <section className="guides-selected-section" id="selected-guides" aria-labelledby="selected-guides-heading">
        <div className="guides-selected-head">
          <h2 id="selected-guides-heading">Selected Guides</h2>
          <p>Key sizing, fabric and buying guides illustrated with styles from our live catalogue.</p>
        </div>
        <div className="guides-selected-grid">
          {selectedGuides.map((guide) => (
            <article className="guides-selected-card" key={guide.href}>
              {guide.image ? (
                <Link className="guides-selected-media" href={guide.href} prefetch={false} aria-label={guide.title}>
                  <img src={guide.image} alt={guide.alt} loading="lazy" decoding="async" />
                </Link>
              ) : null}
              <span className="guides-editorial-kicker">{guide.topic}</span>
              <h3>
                <Link href={guide.href} prefetch={false}>
                  {guide.title}
                </Link>
              </h3>
              <p>{guide.blurb}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="guides-index-section" id="start-here" aria-labelledby="start-here-heading">
        <h2 id="start-here-heading">Start Here: Core Shopping &amp; Ordering Guides</h2>
        <div className="guides-index-grid">
          {coreGuides.map((guide) => (
            <Link href={guide.href} key={guide.href} prefetch={false}>
              <strong>{formatVisibleBrandName(guide.title)}</strong>
              <span>{formatVisibleBrandName(guide.blurb)}</span>
            </Link>
          ))}
        </div>
      </section>

      {topicSections.map((section) => {
        const cards = section.paths
          .map((path) => allEditorialCards.get(path))
          .filter((card): card is GuideCard => Boolean(card));
        return (
          <section className="guides-index-section" id={section.id} aria-labelledby={`${section.id}-heading`} key={section.id}>
            <h2 id={`${section.id}-heading`}>{formatVisibleBrandName(section.heading)}</h2>
            <p className="guides-index-intro">{section.intro}</p>
            <div className="guides-index-grid guides-index-grid-compact">
              {cards.map((guide) => (
                <Link href={guide.href} key={guide.href} prefetch={false}>
                  <strong>{formatVisibleBrandName(guide.title)}</strong>
                  <span>{formatVisibleBrandName(guide.blurb)}</span>
                </Link>
              ))}
            </div>
          </section>
        );
      })}

      {extraGuides.length > 0 ? (
        <section className="guides-index-section" aria-labelledby="more-guides-heading">
          <h2 id="more-guides-heading">More Clothing Guides</h2>
          <div className="guides-index-grid guides-index-grid-compact">
            {extraGuides.map((guide) => (
              <Link href={guide.href} key={guide.href} prefetch={false}>
                <strong>{formatVisibleBrandName(guide.title)}</strong>
                <span>{formatVisibleBrandName(guide.blurb)}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <section className="guides-shop-footer" aria-label="Shop live categories">
        <span className="seo-shop-bar-label">Browse catalogue:</span>
        <Link className="seo-inline-link" href="/category/new-in">New In</Link>
        <Link className="seo-inline-link" href="/category/outerwear">Outerwear</Link>
        <Link className="seo-inline-link" href="/category/tops">Tops</Link>
        <Link className="seo-inline-link" href="/category/bottoms">Bottoms</Link>
        <Link className="seo-inline-link" href="/category/co-ords-sets">Co-ords &amp; Sets</Link>
      </section>
    </div>
  );
}
