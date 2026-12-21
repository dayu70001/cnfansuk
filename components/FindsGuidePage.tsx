import Link from "next/link";
import { EditorialPhotoPair } from "@/components/EditorialFigure";
import { GuideCta } from "@/components/GuideCta";
import { GuideRelated } from "@/components/GuideRelated";
import { JsonLd } from "@/components/JsonLd";
import { ProductCard } from "@/components/ProductCard";
import { fetchSafeGuideProducts } from "@/lib/guideProducts";
import { buildGuidePageSchemas } from "@/lib/seoPage";
import { formatVisibleBrandName } from "@/lib/visibleBrandName";
import type { PhaseThreeGuide } from "@/lib/phaseThreeGuides";

function toAnchorId(heading: string) {
  return heading.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export async function FindsGuidePage({ guide }: { guide: PhaseThreeGuide }) {
  const categorySlug = guide.catalogCategory || guide.categoryHref.replace(/^\/category\//, "");
  const fetchedProducts = await fetchSafeGuideProducts(
    {
      category: categorySlug,
      subcategory: guide.catalogSubcategory,
      q: guide.catalogSearch,
      limit: 8,
    },
    { limit: 6 },
  );
  const browseHref = guide.subcategoryHref || guide.categoryHref;
  const browseLabel = guide.subcategoryLabel || guide.categoryLabel;
  const leadPhotos = fetchedProducts
    .map((product) => ({
      src: product.images?.[0] || "",
      alt: `${product.name} — selected item from the CNFANS UK catalogue`,
    }))
    .filter((photo) => Boolean(photo.src))
    .slice(0, 2);

  // Avoid repeating the same two product images in both the top editorial pair
  // and the bottom product cards when more catalogue items are available.
  const leadPhotoUrls = new Set(leadPhotos.map((photo) => photo.src));
  const distinctGridProducts = fetchedProducts.filter((product) => !leadPhotoUrls.has(product.images?.[0] || "")).slice(0, 4);
  const relatedProducts = distinctGridProducts.length > 0 ? distinctGridProducts : fetchedProducts.slice(0, 4);

  return (
    <div className="seo-page">
      <JsonLd data={buildGuidePageSchemas({ path: guide.path, name: guide.h1, description: guide.description })} />
      <header className="seo-hero">
        <p className="eyebrow">CNFANS UK clothing guide</p>
        <h1>{formatVisibleBrandName(guide.h1)}</h1>
        <p className="seo-lead">{formatVisibleBrandName(guide.intro)}</p>
        <nav className="seo-toc" aria-label="Guide sections">
          {guide.sections.map((section) => (
            <a href={`#${toAnchorId(section.heading)}`} key={section.heading}>
              {formatVisibleBrandName(section.heading)}
            </a>
          ))}
          {relatedProducts.length ? <a href="#current-products-heading">Related styles</a> : null}
        </nav>
      </header>

      {leadPhotos.length > 0 ? (
        <EditorialPhotoPair
          photos={leadPhotos}
          caption={`Selected styles from our live ${guide.categoryLabel.replace(/^Browse /, "")} catalogue — open individual product pages below for current options and pricing.`}
          priority
        />
      ) : null}

      {guide.sections.map((section) => (
        <section className="seo-section" id={toAnchorId(section.heading)} key={section.heading}>
          <h2>{formatVisibleBrandName(section.heading)}</h2>
          {section.paragraphs.map((paragraph) => <p key={paragraph}>{formatVisibleBrandName(paragraph)}</p>)}
        </section>
      ))}

      {relatedProducts.length ? (
        <section className="seo-section" aria-labelledby="current-products-heading">
          <h2 id="current-products-heading">Selected {guide.categoryLabel.replace(/^Browse /, "").toLowerCase()}</h2>
          <p>
            Selected styles from our catalogue to compare cut and colour — open each product page for current
            availability, options and pricing.
          </p>
          <div className="category-product-grid">
            {relatedProducts.map((product) => <ProductCard key={product.id} product={product} />)}
          </div>
        </section>
      ) : null}

      <section className="seo-compact-note">
        <h2>Sizing, pre-dispatch checks &amp; delivery</h2>
        <p>
          Compare flat measurements with a garment you already wear using our{" "}
          <Link href="/cnfans-size-guide" prefetch={false}>CNFANS size guide</Link>, read how listing and order-based pre-dispatch checks
          work on <Link href="/cnfans-qc-photos" prefetch={false}>QC &amp; pre-dispatch photos</Link>, and check country shipping rates on{" "}
          <Link href="/delivery" prefetch={false}>Delivery &amp; Shipping</Link> or <Link href="/how-to-order" prefetch={false}>How to Order</Link>.
        </p>
      </section>

      <GuideCta browseHref={browseHref} browseLabel={browseLabel} />
      <GuideRelated links={guide.related} />
    </div>
  );
}
