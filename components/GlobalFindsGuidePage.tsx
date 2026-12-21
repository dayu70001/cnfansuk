import Link from "next/link";
import type { ReactNode } from "react";
import { GuideCta } from "@/components/GuideCta";
import { GuideRelated } from "@/components/GuideRelated";
import { JsonLd } from "@/components/JsonLd";
import { ProductCard } from "@/components/ProductCard";
import { fetchSafeGuideProducts } from "@/lib/guideProducts";
import { buildGuidePageSchemas } from "@/lib/seoPage";
import type { GlobalFindsGuide } from "@/lib/phaseFiveGuides";

function toAnchorId(heading: string) {
  return heading.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Product-discovery guide renderer for the global 2026 expansion. Product
 * cards come strictly from live active catalog responses filtered by explicit
 * title signals; an empty or unavailable response never falls back to local
 * demo items.
 */
export async function GlobalFindsGuidePage({ guide }: { guide: GlobalFindsGuide }) {
  const relatedProducts = await fetchSafeGuideProducts(
    {
      category: guide.catalogCategory,
      subcategory: guide.catalogSubcategory,
      q: guide.catalogQuery,
      limit: 50,
    },
    {
      limit: 4,
      productPattern: guide.productPattern,
      productExcludePattern: guide.productExcludePattern,
    },
  );

  return (
    <div className="seo-page seo-global-finds-page">
      <JsonLd data={buildGuidePageSchemas({ path: guide.path, name: guide.h1, description: guide.description })} />
      <header className="seo-hero">
        <p className="eyebrow">CNFANS clothing discovery · 2026</p>
        <h1>{guide.h1}</h1>
        <p className="seo-lead">{guide.intro}</p>
        {guide.sections.length >= 3 ? (
          <nav className="seo-toc" aria-label="Guide sections">
            {guide.sections.map((section) => (
              <a href={`#${toAnchorId(section.heading)}`} key={section.heading}>
                {section.heading}
              </a>
            ))}
            {relatedProducts.length ? <a href="#global-finds-products-heading">Related styles</a> : null}
          </nav>
        ) : null}
      </header>

      {guide.sections.map((section) => (
        <section className="seo-section" id={toAnchorId(section.heading)} key={section.heading}>
          <h2>{section.heading}</h2>
          {section.paragraphs.map((paragraph) => <p key={paragraph}>{renderGuideText(paragraph)}</p>)}
          {section.items ? (
            <ul>
              {section.items.map((item) => <li key={item}>{item}</li>)}
            </ul>
          ) : null}
        </section>
      ))}

      {relatedProducts.length ? (
        <section className="seo-section" aria-labelledby="global-finds-products-heading">
          <h2 id="global-finds-products-heading">{guide.productHeading}</h2>
          <p>Selected styles from our catalogue for editorial reference. Open each product page to confirm current availability, options and pricing.</p>
          <div className="category-product-grid">
            {relatedProducts.map((product) => <ProductCard key={product.id} product={product} />)}
          </div>
        </section>
      ) : (
        <section className="seo-section" aria-labelledby="global-finds-products-heading">
          <h2 id="global-finds-products-heading">{guide.productHeading}</h2>
          <p>No live product currently carries a clear {guide.primaryKeyword.replace("cnfans ", "")} signal in its stored title. The page stays useful as a buying guide, and the catalogue link below remains the honest place to check when new matching items are added.</p>
        </section>
      )}

      <section className="seo-section seo-longtail-note">
        <h2>{guide.closingHeading}</h2>
        <p>{renderGuideText(guide.closing)}</p>
      </section>

      <GuideCta browseHref={guide.browseHref} browseLabel={guide.browseLabel} />
      <GuideRelated heading="Related clothing guides" links={guide.related} />
    </div>
  );
}

function renderGuideText(text: string) {
  const parts: ReactNode[] = [];
  const linkPattern = /<a href="(\/[^\"]+)">([^<]+)<\/a>/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = linkPattern.exec(text))) {
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    parts.push(<Link href={match[1]} key={`${match[1]}-${match.index}`} prefetch={false}>{match[2]}</Link>);
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}
