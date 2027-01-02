import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { ProductDetailClient } from "@/components/ProductDetailClient";
import { ProductRecommendations } from "@/components/ProductRecommendations";
import { JsonLd } from "@/components/JsonLd";
import { BUSINESS_POLICY } from "@/lib/businessPolicy";
import { fetchCatalogPage, fetchCatalogProductBySlug } from "@/lib/catalogApi";
import { getCategory } from "@/data/categories";
import { catalogSeoSubcategoryPath, getCatalogSeoSubcategory } from "@/lib/catalogTaxonomy";
import { getProductGuideLink } from "@/lib/categorySeoContent";
import { selectRecommendedProducts, type RecommendedProductCardItem } from "@/lib/productRecommendations";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import type { Product } from "@/lib/types";

// Product detail pages use 10-minute on-demand ISR backed by per-slug + catalog
// cache tags with immediate on-demand invalidation on product edits, unpublish,
// or restore. Returning [] from generateStaticParams opts the dynamic segment
// into on-demand Full Route Cache / Vercel CDN HIT without prebuilding 5k pages.
export const revalidate = 600;
export const dynamicParams = true;

export async function generateStaticParams() {
  return [];
}

async function resolveProduct(slug: string) {
  return fetchCatalogProductBySlug(slug);
}

async function resolveRecommendations(product: Product): Promise<RecommendedProductCardItem[]> {
  if (!product.category) return [];
  try {
    const candidates: Product[] = [];
    if (product.style) {
      const subPage = await fetchCatalogPage(
        { category: product.category, subcategory: product.style, sort: "newest", page: 1, limit: 12 },
        { revalidateSeconds: 600 },
      );
      if (subPage?.products?.length) {
        candidates.push(...subPage.products);
      }
    }

    const initialPick = selectRecommendedProducts(product, candidates, 4);
    if (initialPick.length >= 4) {
      return initialPick;
    }

    const catPage = await fetchCatalogPage(
      { category: product.category, sort: "newest", page: 1, limit: 12 },
      { revalidateSeconds: 600 },
    );
    if (catPage?.products?.length) {
      candidates.push(...catPage.products);
    }
    return selectRecommendedProducts(product, candidates, 4);
  } catch {
    return [];
  }
}

function buildProductSeoDescription(
  seoDescription: string | undefined,
  description: string,
  shortDescription: string,
  productName: string,
): string {
  if (seoDescription && seoDescription.trim()) {
    const clean = seoDescription.trim();
    return clean.length <= 160 ? clean : `${clean.slice(0, 157).replace(/\s+\S*$/, "")}...`;
  }
  const detailsSummary = description
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-•·*]|\d+[.)])\s*/, "").trim())
    .filter(Boolean)
    .join(" · ");
  const candidate = (detailsSummary && detailsSummary !== productName ? detailsSummary : "")
    || shortDescription.trim()
    || `Shop ${productName} from CNFans UK. Retail from 1 item with size guidance and tracked UK, European and US delivery with VAT and duties included.`;
  if (candidate.length <= 160) return candidate;
  return `${candidate.slice(0, 157).replace(/\s+\S*$/, "")}...`;
}

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const product = await resolveProduct(slug);

  if (!product) {
    return {
      title: { absolute: `Product Not Found | ${SITE_NAME}` },
      robots: { index: false, follow: false },
    };
  }

  const title = product.name;
  const description = buildProductSeoDescription(
    product.seoDescription,
    product.description,
    product.shortDescription,
    product.name,
  );
  const canonical = `${SITE_URL}/product/${product.slug}`;
  const image = product.images[0];

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title: product.name,
      description,
      url: canonical,
      ...(image ? { images: [image] } : {}),
      type: "website",
      siteName: SITE_NAME,
    },
    twitter: {
      card: "summary_large_image",
      title: product.name,
      description,
      ...(image ? { images: [image] } : {}),
    },
  };
}

export default async function ProductPage({ params }: Params) {
  const { slug } = await params;
  const product = await resolveProduct(slug);

  if (!product) {
    notFound();
  }

  if (product.slug && slug !== product.slug) {
    permanentRedirect(`/product/${encodeURIComponent(product.slug)}`);
  }

  const canonical = `${SITE_URL}/product/${product.slug}`;
  const description = product.description || product.shortDescription || product.name;
  const category = getCategory(product.category);
  const subcategory = product.style ? getCatalogSeoSubcategory(product.category, product.style) : undefined;
  const subcategoryHref = subcategory ? catalogSeoSubcategoryPath(subcategory.category, subcategory.value) : null;
  const guideLink = getProductGuideLink(product.category, product.style);
  const recommendations = await resolveRecommendations(product);

  // Product schema: use the catalog brand when it is available; do not add
  // aggregateRating/review fields unless they come from real customer data.
  const productSchema = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    ...(product.images.length ? { image: product.images } : {}),
    description,
    sku: product.id,
    ...(product.brand ? { brand: { "@type": "Brand", name: product.brand } } : {}),
    offers: {
      "@type": "Offer",
      url: canonical,
      priceCurrency: "GBP",
      price: product.priceGBP,
      availability: "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: {
        "@type": "Organization",
        name: SITE_NAME,
        url: SITE_URL,
      },
    },
  };

  // Breadcrumb: Home > Category (> Subcategory) > Product
  const breadcrumbItems = [
    { name: "Home", url: SITE_URL },
    ...(category
      ? [{ name: category.name, url: `${SITE_URL}/category/${product.category}` }]
      : []),
    ...(subcategory && subcategoryHref
      ? [{ name: subcategory.label, url: `${SITE_URL}${subcategoryHref}` }]
      : []),
    { name: product.name, url: canonical },
  ];
  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: breadcrumbItems.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };

  return (
    <>
      <JsonLd data={productSchema} />
      <JsonLd data={breadcrumbSchema} />
      <nav className="pdp-seo-breadcrumb" aria-label="Breadcrumb">
        <Link href="/" prefetch={false}>Home</Link>
        {category ? (
          <>
            <span aria-hidden="true">/</span>
            <Link href={`/category/${product.category}`} prefetch={false}>{category.name}</Link>
          </>
        ) : null}
        {subcategory && subcategoryHref ? (
          <>
            <span aria-hidden="true">/</span>
            <Link href={subcategoryHref} prefetch={false}>{subcategory.label}</Link>
          </>
        ) : null}
      </nav>
      <ProductDetailClient
        product={product}
        deliverySummary={BUSINESS_POLICY.productDeliverySummary}
      />
      {!product.isCollectorProduct ? (
        <aside className="pdp-seo-help-bar" aria-label="Shopping guides">
          <details className="pdp-guides-details">
            <summary className="pdp-guides-summary">
              <span className="pdp-guides-heading">Shopping guides</span>
              <span className="pdp-guides-toggle" aria-hidden="true" />
            </summary>
            <div className="pdp-guides-panel">
              <p className="pdp-guides-intro">
                {BUSINESS_POLICY.pdpHelpSummary}
              </p>
              <div className="pdp-seo-help-links">
                {subcategory && subcategoryHref ? (
                  <Link href={subcategoryHref} prefetch={false}>
                    More {subcategory.label}
                  </Link>
                ) : null}
                <Link href={guideLink.href} prefetch={false}>
                  {guideLink.label}
                </Link>
                <Link href="/size-recommender" prefetch={false}>
                  Size Recommender
                </Link>
                <Link href="/cnfans-qc-photos" prefetch={false}>
                  Pre-Dispatch Photos
                </Link>
                <Link href="/delivery" prefetch={false}>
                  Delivery Info
                </Link>
                <Link href="/how-to-measure-clothes" prefetch={false}>
                  How to Measure
                </Link>
              </div>
            </div>
          </details>
        </aside>
      ) : null}
      <ProductRecommendations items={recommendations} />
    </>
  );
}
