import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { GuideCta } from "@/components/GuideCta";
import { GuideRelated } from "@/components/GuideRelated";
import { FirstPartyCatalogueSnapshot } from "@/components/FirstPartyCatalogueSnapshot";
import { buildGuideMetadata, buildGuidePageSchemas } from "@/lib/seoPage";
import { fetchFirstPartyCatalogueData } from "@/lib/firstPartyData";

export const revalidate = 3600;

export const metadata: Metadata = buildGuideMetadata({
  path: "/cnfans-spreadsheet",
  title: "CNFans Spreadsheet 2026 UK | Clothing Finds & Product Links",
  description:
    "Looking for a CNFans spreadsheet in 2026? Understand shared clothing lists, check product links and browse the independent CNFANS UK clothing catalogue.",
});

export default async function CnfansSpreadsheetPage() {
  const catalogueData = await fetchFirstPartyCatalogueData();

  return (
    <div className="seo-page">
      <JsonLd
        data={buildGuidePageSchemas({
          path: "/cnfans-spreadsheet",
          name: "CNFans Spreadsheet UK",
          description:
            "A practical guide to shared CNFans clothing spreadsheets, product links and the independent CNFANS UK catalogue.",
        })}
      />
      <header className="seo-hero">
        <p className="eyebrow">CNFANS UK guide</p>
        <h1>CNFANS Spreadsheet UK</h1>
        <p className="seo-lead">
          Shared clothing spreadsheets can go out of date quickly. Here is how they work, why saved rows break, and a live
          directory of our independent UK &amp; European clothing catalogue.
        </p>
        <nav className="seo-toc" aria-label="Spreadsheet page sections">
          <a href="#what-is-spreadsheet">What it is</a>
          <a href="#catalogue-snapshot-heading">Live catalogue directory</a>
          <a href="#product-links">Broken links &amp; sourcing</a>
          <a href="#sizing-and-delivery">Sizing &amp; delivery</a>
        </nav>
      </header>

      <section className="seo-section" id="what-is-spreadsheet">
        <h2>Spreadsheet vs browsing a live catalogue</h2>
        <p>
          A &ldquo;CNFANS spreadsheet&rdquo; usually refers to a community-shared list of clothing finds with a thumbnail,
          short note and product URL. While useful for collecting ideas, copied rows often lag behind real stock — items
          move, prices change and old links stop opening.
        </p>
        <p>
          CNFANS.co.uk is an independent clothing retailer — separate from CNFans.com — selling directly through our own
          live product pages with new arrivals added weekly. We do not control third-party spreadsheets and cannot access
          CNFans.com accounts, orders or balances. Compare the two workflows on our{" "}
          <Link href="/cnfans-alternative" prefetch={false}>direct-shopping alternative page</Link>, or jump straight into{" "}
          <Link href="/category/new-in" prefetch={false}>New In</Link>.
        </p>
      </section>

      <FirstPartyCatalogueSnapshot data={catalogueData} />

      <section className="seo-section" id="product-links">
        <h2>Checking product links and broken URLs</h2>
        <p>
          Always confirm size options, photos and pricing on the live product page rather than relying on an older
          spreadsheet row. If a third-party link fails, check whether the listing moved or expired before assuming an entire
          website is down — see our <Link href="/cnfans-dead-links" prefetch={false}>dead-links troubleshooting guide</Link> and dated{" "}
          <Link href="/cnfans-status" prefetch={false}>CNFans website status note</Link>.
        </p>
        <p>
          Looking for a style you saved from a spreadsheet? Browse our <Link href="/cnfans-finds" prefetch={false}>clothing finds hub</Link>{" "}
          or send a reference image via our support channels; we can check our live catalogue for a similar option, though
          we cannot guarantee an exact match.
        </p>
      </section>

      <section className="seo-section" id="sizing-and-delivery">
        <h2>Before you order: sizing and delivery</h2>
        <div className="seo-callout-grid">
          <article className="seo-callout-card">
            <h3>Check flat measurements first</h3>
            <p>
              Relaxed hoodies, puffers and trousers vary by cut. Compare a garment you already wear using our{" "}
              <Link href="/cnfans-size-guide" prefetch={false}>CNFANS size guide</Link> or try the{" "}
              <Link href="/size-recommender" prefetch={false}>Size Recommender</Link>.
            </p>
          </article>
          <article className="seo-callout-card">
            <h3>UK, European &amp; US shipping</h3>
            <p>
              Check preparation time, country-specific carriers, shipping fees and transit estimates on our{" "}
              <Link href="/delivery" prefetch={false}>Delivery &amp; Shipping</Link> page, or read <Link href="/about" prefetch={false}>About CNFANS UK</Link>.
            </p>
          </article>
        </div>
      </section>

      <GuideCta browseHref="/category/new-in" browseLabel="Browse New In" />

      <GuideRelated
        links={[
          { href: "/cnfans-finds", title: "CNFans Finds UK", blurb: "Browse finds across hoodies, jackets, tops and sets." },
          { href: "/cnfans-spreadsheet-search-tips", title: "Spreadsheet Search Tips", blurb: "How to filter sizes, categories and working links faster." },
          { href: "/cnfans-dead-links", title: "CNFans Dead Links", blurb: "Troubleshoot a moved or unavailable spreadsheet link." },
          { href: "/cnfans-alternative", title: "CNFans Alternative", blurb: "How direct clothing shopping with an independent UK store works." },
        ]}
      />
    </div>
  );
}
