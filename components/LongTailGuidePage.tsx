import Link from "next/link";
import type { ReactNode } from "react";
import { EditorialPhotoPair } from "@/components/EditorialFigure";
import { GuideCta } from "@/components/GuideCta";
import { GuideRelated } from "@/components/GuideRelated";
import { JsonLd } from "@/components/JsonLd";
import { MeasurementDiagram } from "@/components/MeasurementDiagrams";
import { ProductCard } from "@/components/ProductCard";
import { getGuideEditorialVisual } from "@/lib/guideEditorialMedia";
import { fetchSafeGuideProducts } from "@/lib/guideProducts";
import { buildGuidePageSchemas } from "@/lib/seoPage";
import { formatVisibleBrandName } from "@/lib/visibleBrandName";
import type { LongTailGuide } from "@/lib/phaseFourGuides";

function toAnchorId(heading: string) {
  return heading.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export async function LongTailGuidePage({ guide }: { guide: LongTailGuide }) {
  const editorialVisual = getGuideEditorialVisual(guide.path);
  const fetchedProducts = guide.catalogCategory
    ? await fetchSafeGuideProducts(
      {
        category: guide.catalogCategory,
        subcategory: guide.catalogSubcategory,
        limit: 8,
      },
      { limit: editorialVisual?.showLeadPhotos ? 6 : 4 },
    )
    : [];

  const leadPhotos = editorialVisual?.showLeadPhotos
    ? fetchedProducts
      .map((product) => ({
        src: product.images?.[0] || "",
        alt: `${product.name} — reference silhouette from the CNFANS UK catalogue`,
      }))
      .filter((photo) => Boolean(photo.src))
      .slice(0, 2)
    : [];

  // Keep top editorial reference photos distinct from bottom product cards so the
  // same product photo is never repeated twice on one article page.
  const leadPhotoUrls = new Set(leadPhotos.map((photo) => photo.src));
  const distinctGridProducts = leadPhotoUrls.size > 0
    ? fetchedProducts.filter((product) => !leadPhotoUrls.has(product.images?.[0] || "")).slice(0, 4)
    : fetchedProducts.slice(0, 4);
  const relatedProducts = distinctGridProducts.length > 0 ? distinctGridProducts : fetchedProducts.slice(0, 4);

  return (
    <div className="seo-page seo-longtail-page">
      <JsonLd data={buildGuidePageSchemas({ path: guide.path, name: guide.h1, description: guide.description })} />
      <header className="seo-hero">
        <p className="eyebrow">CNFANS UK clothing guide</p>
        <h1>{formatVisibleBrandName(guide.h1)}</h1>
        <p className="seo-lead">{formatVisibleBrandName(guide.intro)}</p>
        {guide.sections.length >= 3 ? (
          <nav className="seo-toc" aria-label="Guide sections">
            {guide.quickTable ? <a href="#quick-reference">Quick reference</a> : null}
            {guide.sections.map((section) => (
              <a href={`#${toAnchorId(section.heading)}`} key={section.heading}>
                {formatVisibleBrandName(section.heading)}
              </a>
            ))}
            {relatedProducts.length ? <a href="#guide-live-products">Related styles</a> : null}
          </nav>
        ) : null}
      </header>

      {editorialVisual?.showLeadPhotos && leadPhotos.length > 0 ? (
        <EditorialPhotoPair photos={leadPhotos} caption={editorialVisual.leadCaption} priority />
      ) : null}

      {guide.quickTable ? (
        <section className="seo-section" id="quick-reference">
          <h2>{formatVisibleBrandName(guide.quickTable.heading)}</h2>
          <div className="first-party-table-wrap">
            <table className="first-party-table seo-text-table">
              <caption>{formatVisibleBrandName(guide.quickTable.caption)}</caption>
              <thead>
                <tr>
                  {guide.quickTable.headers.map((header) => (
                    <th scope="col" key={header}>{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {guide.quickTable.rows.map((row) => (
                  <tr key={row[0]}>
                    <th scope="row">{row[0]}</th>
                    {row.slice(1).map((cell, index) => (
                      <td key={`${row[0]}-${index}`}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {editorialVisual?.diagram ? <MeasurementDiagram kind={editorialVisual.diagram} /> : null}

      {guide.sections.map((section) => (
        <section className="seo-section" id={toAnchorId(section.heading)} key={section.heading}>
          <h2>{formatVisibleBrandName(section.heading)}</h2>
          {section.paragraphs.map((paragraph) => <p key={paragraph}>{renderGuideText(paragraph)}</p>)}
          {section.items ? (
            <ul>
              {section.items.map((item) => <li key={item}>{formatVisibleBrandName(item)}</li>)}
            </ul>
          ) : null}
        </section>
      ))}

      {relatedProducts.length ? (
        <section className="seo-section" id="guide-live-products" aria-labelledby="guide-live-products-heading">
          <h2 id="guide-live-products-heading">
            {guide.productHeading || `Selected ${guide.browseLabel?.replace(/^Browse /, "").toLowerCase() || "styles"} to compare`}
          </h2>
          <p>
            Selected styles from our catalogue for fit reference — open any product page to check current availability,
            options and pricing before ordering.
          </p>
          <div className="category-product-grid">
            {relatedProducts.map((product) => <ProductCard key={product.id} product={product} />)}
          </div>
        </section>
      ) : null}

      <section className="seo-compact-note seo-longtail-note">
        <h2>Keep the decision practical</h2>
        <p>{renderGuideText(guide.note)}</p>
      </section>

      <GuideCta browseHref={guide.browseHref || "/category/new-in"} browseLabel={guide.browseLabel || "Browse New In"} />
      <GuideRelated links={guide.related} />
    </div>
  );
}

function renderGuideText(text: string) {
  const parts: ReactNode[] = [];
  const linkPattern = /<a href="(\/[^\"]+)">([^<]+)<\/a>/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = linkPattern.exec(text))) {
    if (match.index > cursor) parts.push(formatVisibleBrandName(text.slice(cursor, match.index)));
    parts.push(<Link href={match[1]} key={`${match[1]}-${match.index}`} prefetch={false}>{formatVisibleBrandName(match[2])}</Link>);
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push(formatVisibleBrandName(text.slice(cursor)));
  return parts;
}
