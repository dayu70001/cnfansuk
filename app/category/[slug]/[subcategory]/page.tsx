import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { cache } from "react";
import { CatalogPagination } from "@/components/CatalogPagination";
import { CatalogSearchForm } from "@/components/CatalogSearchForm";
import { CategoryFilterDrawer, type CategoryFilterDrawerGroup } from "@/components/CategoryFilterDrawer";
import { JsonLd } from "@/components/JsonLd";
import { ProductCard } from "@/components/ProductCard";
import { getCategory } from "@/data/categories";
import { getProductsByCategory } from "@/data/products";
import { fetchCatalogFilters, fetchCatalogPage } from "@/lib/catalogApi";
import {
  catalogSeoSubcategoryPath,
  availableCatalogSubcategories,
  getCatalogSeoSubcategory,
  mergeCatalogSubcategoryCount,
} from "@/lib/catalogTaxonomy";
import { getCategorySeoBlock } from "@/lib/categorySeoContent";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import type { Product } from "@/lib/types";

const PAGE_SIZE = 20;

const getSweatshirtsCatalogCount = cache(async () => {
  const result = await fetchCatalogPage(
    { category: "tops", subcategory: "sweatshirts", page: 1, limit: 1 },
  );
  return result?.total ?? null;
});

type SubcategoryParams = {
  params: Promise<{ slug: string; subcategory: string }>;
  searchParams: Promise<SubcategorySearchParams>;
};

type SubcategorySearchParams = {
  q?: string;
  brand?: string | string[];
  style?: string;
  price?: string | string[];
  sort?: string;
  page?: string;
};

export async function generateMetadata({ params, searchParams }: SubcategoryParams): Promise<Metadata> {
  const { slug, subcategory } = await params;
  const config = getCatalogSeoSubcategory(slug, subcategory);
  if (!config) {
    return {
      title: { absolute: "Category Not Found | " + SITE_NAME },
      robots: { index: false, follow: false },
    };
  }

  const query = await searchParams;
  const filters = await fetchCatalogFilters();
  const sweatshirtFacetCount = slug === "tops" && subcategory === "sweatshirts"
    ? filters?.counts.subcategories.find((row) => row.category === slug && row.subcategory === subcategory)?.count
    : undefined;
  const productCountFallback = (sweatshirtFacetCount ?? 0) <= 0
    && slug === "tops"
    && subcategory === "sweatshirts"
    ? await getSweatshirtsCatalogCount()
    : null;
  const productCount = slug === "tops" && subcategory === "sweatshirts"
    ? ((sweatshirtFacetCount ?? 0) > 0 ? (sweatshirtFacetCount ?? 0) : productCountFallback ?? sweatshirtFacetCount ?? null)
    : getSubcategoryCount(filters, slug, subcategory);
  const page = cleanPage(query.page);
  const hasNonPaginationParams = Boolean(
    cleanParam(query.q) ||
    cleanParam(query.brand) ||
    cleanParam(query.style) ||
    cleanParam(query.price) ||
    (cleanParam(query.sort) && cleanParam(query.sort) !== "newest"),
  );
  const baseCanonical = SITE_URL + catalogSeoSubcategoryPath(slug, subcategory);
  const canonical = !hasNonPaginationParams && page > 1 ? baseCanonical + "?page=" + page : baseCanonical;
  const title = !hasNonPaginationParams && page > 1
    ? config.title.replace(" | " + SITE_NAME, "") + " – Page " + page + " | " + SITE_NAME
    : config.title;
  const description = !hasNonPaginationParams && page > 1 ? config.description + " Browse page " + page + "." : config.description;
  const shouldNoindex = productCount !== null && productCount < 5;

  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    ...(hasNonPaginationParams || shouldNoindex ? { robots: { index: false, follow: true } } : {}),
    openGraph: { title, description, url: canonical, type: "website", siteName: SITE_NAME },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function SubcategoryPage({ params, searchParams }: SubcategoryParams) {
  const { slug, subcategory } = await params;
  const config = getCatalogSeoSubcategory(slug, subcategory);
  const parent = getCategory(slug);
  if (!config || !parent) notFound();

  const query = await searchParams;
  const q = cleanParam(query.q);
  const brand = cleanParam(query.brand);
  const price = cleanParam(query.price);
  const sort = cleanParam(query.sort) || "newest";
  const page = cleanPage(query.page);
  const basePath = catalogSeoSubcategoryPath(slug, subcategory);

  // Direct server-side category + subcategory query; the browser never
  // receives the parent catalogue to filter locally.
  const [catalog, filters] = await Promise.all([
    fetchCatalogPage(
      { category: slug, subcategory, q, brand, price, sort, page, limit: PAGE_SIZE },
    ),
    fetchCatalogFilters(),
  ]);
  const hasSweatshirtsFacet = Boolean(filters?.counts.subcategories.some((row) =>
    row.category === "tops" && row.subcategory === "sweatshirts" && row.count > 0,
  ));
  const sweatshirtCountResult = slug === "tops" && !hasSweatshirtsFacet
    ? await getSweatshirtsCatalogCount()
    : null;
  const existingSweatshirtsCount = filters?.counts.subcategories.find((row) =>
    row.category === "tops" && row.subcategory === "sweatshirts",
  )?.count;
  const sweatshirtsCount = (existingSweatshirtsCount ?? 0) > 0
    ? existingSweatshirtsCount!
    : sweatshirtCountResult ?? existingSweatshirtsCount ?? 0;

  const pageProducts = catalog === null ? [] : catalog.products;
  const totalProducts = catalog === null ? 0 : catalog.total;
  const totalPages = catalog === null ? 0 : catalog.totalPages;
  // Every known canonical and legacy category URL remains addressable even
  // when it has no active products. Metadata keeps empty categories noindex;
  // only an out-of-range pagination request is a 404.
  if (page > 1 && page > totalPages) notFound();

  const brandOptions = getBrandOptionsFromLabels(filters?.brands || []);
  const categoryCanonical = SITE_URL + basePath;
  const parentCanonical = SITE_URL + "/category/" + slug;
  const seoBlock = getCategorySeoBlock(slug, subcategory);
  const hasActiveFilters = Boolean(q || brand || price || (sort && sort !== "newest"));
  const siblingBaseCounts = filters?.counts.subcategories.length
    ? filters.counts.subcategories
    : getProductsByCategory(slug).map((product) => ({ category: slug, subcategory: product.style, count: 1 }));
  const siblingSubcategories = availableCatalogSubcategories(
    slug,
    mergeCatalogSubcategoryCount(siblingBaseCounts, slug, "sweatshirts", sweatshirtsCount),
  );
  const collectionPageUrl = !hasActiveFilters && page > 1 ? `${categoryCanonical}?page=${page}` : categoryCanonical;
  const collectionSchema = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: !hasActiveFilters && page > 1 ? `${config.title} – Page ${page}` : config.title,
    description: config.description,
    url: collectionPageUrl,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
  };
  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: parent.name, item: parentCanonical },
      { "@type": "ListItem", position: 3, name: config.label, item: categoryCanonical },
    ],
  };

  const relatedSubcategoryLinks = [
    { href: `/category/${slug}`, label: `All ${parent.name}` },
    ...siblingSubcategories
      .filter((item) => item.value !== subcategory)
      .map((item) => ({
        href: catalogSeoSubcategoryPath(slug, item.value),
        label: item.label,
      })),
  ];
  const relatedSubcategoryHrefs = new Set(relatedSubcategoryLinks.map((item) => item.href));
  const dedupedGuideLinks = seoBlock.links.filter((item) => !relatedSubcategoryHrefs.has(item.href));

  return (
    <>
      <JsonLd data={[collectionSchema, breadcrumbSchema]} />
      <section className="category-page">
        <nav className="category-breadcrumb" aria-label="Breadcrumb">
          <Link href="/" prefetch={false}>Home</Link>
          <span>/</span>
          <Link href={"/category/" + slug} prefetch={false}>{parent.name}</Link>
          <span>/</span>
          <span>{config.label}</span>
        </nav>
        <div className="category-header-row">
          <div className="category-hero">
            <div>
              <h1>{config.h1}</h1>
              <p>{config.description}</p>
            </div>
          </div>

          <div className="category-desktop-filter-toolbar">
            <CatalogSearchForm
              action={basePath}
              hiddenFields={[
                brand ? { name: "brand", value: brand } : null,
                price ? { name: "price", value: price } : null,
                sort && sort !== "newest" ? { name: "sort", value: sort } : null,
              ].filter((field): field is { name: string; value: string } => Boolean(field))}
              defaultQuery={q}
              placeholder={"Search " + config.label.toLowerCase() + "..."}
              clearHref={q ? buildHref(basePath, { q: "", brand, price, sort, page: "1" }) : undefined}
              className="category-desktop-search"
            />

            <CategoryFilterDrawer
              groups={buildDesktopFilterGroups({ slug, subcategory, parentName: parent.name, configLabel: config.label, brand, brandOptions, price, sort, q, currentPage: String(page), basePath, filters, sweatshirtsCount })}
              clearAllHref={buildHref(`/category/${slug}`, { q, brand: "", price: "", sort: "newest", page: "1" })}
            />
          </div>
        </div>

        {pageProducts.length > 0 ? (
          <div className="category-product-grid">
            {pageProducts.map((product) => <ProductCard key={product.id} product={product} />)}
          </div>
        ) : (
          <p className="category-empty">No products found for this filter.</p>
        )}
        <CatalogPagination
          basePath={basePath}
          queryParams={{ q, brand, price, sort }}
          page={page}
          totalPages={totalPages}
        />
        {page === 1 && !hasActiveFilters ? (
          <aside className="category-guide-strip" aria-label={`${config.label} buying advice and related styles`}>
            {relatedSubcategoryLinks.length > 0 ? (
              <nav className="category-bottom-explore" aria-label={`Explore more ${parent.name.toLowerCase()}`}>
                <span className="category-bottom-explore-label">
                  Explore More {parent.name}
                </span>
                <div className="category-bottom-explore-scroll">
                  <div className="category-bottom-explore-links">
                    {relatedSubcategoryLinks.map((item) => (
                      <Link className="category-explore-link" href={item.href} key={item.href} prefetch={false}>
                        <span>{item.label}</span>
                        <svg className="category-explore-arrow" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="m6 4 4 4-4 4" />
                        </svg>
                      </Link>
                    ))}
                  </div>
                </div>
              </nav>
            ) : null}
            <details className="category-guide-details">
              <summary className="category-guide-summary">
                <h2 className="category-guide-heading">{seoBlock.guideHeading}</h2>
                <span className="category-guide-toggle" aria-hidden="true" />
              </summary>
              <div className="category-guide-panel">
                <div className="category-guide-head">
                  <p>{seoBlock.guideSummary}</p>
                </div>
                <ul className="category-guide-points">
                  {seoBlock.tips.map((tip) => (
                    <li key={tip.title}>
                      <strong>{tip.title}</strong>
                      {tip.text}
                    </li>
                  ))}
                </ul>
                {dedupedGuideLinks.length > 0 ? (
                  <div className="category-guide-links">
                    <span className="category-guide-links-label">Related guides</span>
                    {dedupedGuideLinks.map((item) => (
                      <Link className="category-guide-link" href={item.href} key={item.href} prefetch={false}>
                        {item.label} →
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            </details>
          </aside>
        ) : relatedSubcategoryLinks.length > 0 ? (
          <nav className="category-bottom-explore category-bottom-explore-compact" aria-label={`Explore more ${parent.name.toLowerCase()}`}>
            <span className="category-bottom-explore-label">
              Explore More {parent.name}
            </span>
            <div className="category-bottom-explore-scroll">
              <div className="category-bottom-explore-links">
                {relatedSubcategoryLinks.map((item) => (
                  <Link className="category-explore-link" href={item.href} key={item.href} prefetch={false}>
                    <span>{item.label}</span>
                    <svg className="category-explore-arrow" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m6 4 4 4-4 4" />
                    </svg>
                  </Link>
                ))}
              </div>
            </div>
          </nav>
        ) : null}
      </section>
    </>
  );
}

const priceOptions = [
  { value: "under-50", label: "Under £50" },
  { value: "50-100", label: "£50–£100" },
  { value: "100-150", label: "£100–£150" },
  { value: "150-plus", label: "£150+" },
];

type FilterState = { q: string; brand: string; price: string; sort: string; page: string };

function buildDesktopFilterGroups({
  slug,
  subcategory,
  parentName,
  configLabel,
  brand,
  brandOptions,
  price,
  sort,
  q,
  currentPage,
  basePath,
  filters,
  sweatshirtsCount,
}: {
  slug: string;
  subcategory: string;
  parentName: string;
  configLabel: string;
  brand: string;
  brandOptions: Array<{ value: string; label: string }>;
  price: string;
  sort: string;
  q: string;
  currentPage: string;
  basePath: string;
  filters: Awaited<ReturnType<typeof fetchCatalogFilters>>;
  sweatshirtsCount: number;
}): CategoryFilterDrawerGroup[] {
  const current = { q, brand, price, sort, page: currentPage };
  const siblingCounts = filters?.counts.subcategories.length
    ? filters.counts.subcategories
    : getProductsByCategory(slug).map((product) => ({ category: slug, subcategory: product.style, count: 1 }));
  const siblingCountsWithSweatshirts = mergeCatalogSubcategoryCount(siblingCounts, slug, "sweatshirts", sweatshirtsCount);
  const siblingOptions = availableCatalogSubcategories(
    slug,
    siblingCountsWithSweatshirts,
  );
  const categoryOptions = [
    {
      label: `All ${parentName}`,
      href: buildHref(`/category/${slug}`, { ...current, page: "1" }),
      value: "",
      selected: false,
    },
    ...siblingOptions.map((option) => ({
      label: option.label,
      href: buildSubcategoryHref(slug, option.value, current),
      value: option.value,
      selected: option.value === subcategory,
    })),
  ];
  const selectedBrands = splitFilterValues(brand);
  const selectedPrices = splitFilterValues(price);
  const selectedBrandLabels = selectedBrands
    .map((value) => brandOptions.find((option) => option.value && option.value.toLowerCase() === value.toLowerCase())?.label)
    .filter((label): label is string => Boolean(label));
  const selectedPriceLabels = selectedPrices
    .map((value) => priceOptions.find((option) => option.value === value)?.label)
    .filter((label): label is string => Boolean(label));
  return [
    {
      id: "category",
      label: `Category: ${configLabel}`,
      title: "Category",
      multiple: true,
      options: categoryOptions,
      clearHref: buildHref(`/category/${slug}`, { ...current, page: "1" }),
    },
    {
      id: "brand",
      label: selectedBrandLabels.length === 0
        ? "Brand"
        : selectedBrandLabels.length === 1
          ? `Brand: ${selectedBrandLabels[0]}`
          : `Brand: ${selectedBrandLabels.length} selected`,
      title: "Brand",
      multiple: true,
      clearHref: brand ? buildHref(basePath, { ...current, brand: "", page: "1" }) : undefined,
      options: [
        { label: "All Brands", href: buildHref(basePath, { ...current, brand: "", page: "1" }), selected: !brand },
        ...brandOptions.filter((option) => option.value).map((option) => ({
          label: option.label,
          href: buildHref(basePath, { ...current, brand: option.value, page: "1" }),
          selected: selectedBrands.some((value) => option.value.toLowerCase() === value.toLowerCase()),
        })),
      ],
    },
    {
      id: "price",
      label: buildSubcategoryPriceTriggerLabel(selectedPriceLabels, sort),
      title: "Price",
      multiple: true,
      clearHref: price || (sort === "price-low-high" || sort === "price-high-low")
        ? buildHref(basePath, { ...current, price: "", sort: "newest", page: "1" })
        : undefined,
      options: [
        { label: "All Prices", href: buildHref(basePath, { ...current, price: "", page: "1" }), value: "", selected: !price },
        ...priceOptions.map((option) => ({
          label: option.label,
          href: buildHref(basePath, { ...current, price: option.value, page: "1" }),
          value: option.value,
          selected: selectedPrices.includes(option.value),
        })),
      ],
      sortOptions: [
        { label: "Default (Newest)", value: "newest", selected: !sort || sort === "newest" },
        { label: "Price: Low to High", value: "price-low-high", selected: sort === "price-low-high" },
        { label: "Price: High to Low", value: "price-high-low", selected: sort === "price-high-low" },
      ],
    },
  ];
}

function buildSubcategoryPriceTriggerLabel(selectedPriceLabels: string[], sort: string): string {
  const sortSuffix = sort === "price-low-high" ? "Low to High" : sort === "price-high-low" ? "High to Low" : "";
  if (selectedPriceLabels.length === 0) {
    return sortSuffix ? `Price: ${sortSuffix}` : "Price";
  }
  const rangePart = selectedPriceLabels.length === 1 ? selectedPriceLabels[0] : `${selectedPriceLabels.length} selected`;
  return sortSuffix ? `Price: ${rangePart} · ${sortSuffix}` : `Price: ${rangePart}`;
}

function buildHref(basePath: string, params: FilterState) {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.brand) search.set("brand", params.brand);
  if (params.price) search.set("price", params.price);
  if (params.sort && params.sort !== "newest") search.set("sort", params.sort);
  if (params.page && params.page !== "1") search.set("page", params.page);
  const query = search.toString();
  return query ? basePath + "?" + query : basePath;
}

function buildSubcategoryHref(slug: string, subcategory: string, params: FilterState) {
  return buildHref(catalogSeoSubcategoryPath(slug, subcategory), { ...params, page: "1" });
}

function filterLocalProducts(items: Product[], filters: { q: string; brand: string; price: string; sort: string; subcategory: string }) {
  const filtered = items.filter((product) => {
    const text = (product.name + " " + product.shortDescription + " " + product.description).toLowerCase();
    const selectedBrands = splitFilterValues(filters.brand).map((value) => value.toLowerCase());
    return product.style === filters.subcategory
      && (!filters.q || text.includes(filters.q.toLowerCase()))
      && (!selectedBrands.length || selectedBrands.includes(product.brand.toLowerCase()))
      && matchesPrice(product.priceGBP, filters.price);
  });
  if (filters.sort === "price-low-high") return filtered.sort((a, b) => a.priceGBP - b.priceGBP);
  if (filters.sort === "price-high-low") return filtered.sort((a, b) => b.priceGBP - a.priceGBP);
  if (filters.sort === "popular") return filtered.sort((a, b) => Number(b.featured) - Number(a.featured));
  return filtered;
}

function matchesPrice(price: number, range: string) {
  const ranges = splitFilterValues(range);
  if (!ranges.length) return true;
  return ranges.some((value) => {
    if (value === "under-50") return price < 50;
    if (value === "50-100") return price >= 50 && price < 100;
    if (value === "100-150") return price >= 100 && price < 150;
    if (value === "150-plus") return price >= 150;
    return false;
  });
}

function splitFilterValues(value: string | string[] | undefined): string[] {
  const values = Array.isArray(value) ? value : [value || ""];
  return values.flatMap((item) => item.split(",")).map((item) => item.trim()).filter(Boolean);
}

function getBrandOptionsFromLabels(items: string[]) {
  return [
    { value: "", label: "All Brands" },
    ...items
      .map((item) => item.trim())
      .filter((item) => item && item !== "CNFans UK")
      .map((item) => ({ value: item, label: item }))
      .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true, sensitivity: "base" })),
  ];
}

function getSubcategoryCount(
  filters: Awaited<ReturnType<typeof fetchCatalogFilters>>,
  category: string,
  subcategory: string,
) {
  const row = filters?.counts.subcategories.find((item) => item.category === category && item.subcategory === subcategory);
  return row ? row.count : filters ? 0 : null;
}

function cleanParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value.map((item) => item.trim()).filter(Boolean).join(",") : typeof value === "string" ? value.trim() : "";
}

function cleanPage(value: string | undefined) {
  const page = Number.parseInt(value || "1", 10);
  return Number.isFinite(page) ? Math.max(page, 1) : 1;
}
