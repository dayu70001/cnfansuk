import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CatalogPagination } from "@/components/CatalogPagination";
import { CatalogSearchForm } from "@/components/CatalogSearchForm";
import { CategoryFilterDrawer, type CategoryFilterDrawerGroup, type CategoryFilterDrawerOption } from "@/components/CategoryFilterDrawer";
import { JsonLd } from "@/components/JsonLd";
import { ProductCard } from "@/components/ProductCard";
import { fetchCatalogFilters, fetchCatalogPage } from "@/lib/catalogApi";
import { catalogSubcategories, mergeCatalogSubcategoryCount } from "@/lib/catalogTaxonomy";
import { SITE_NAME, SITE_URL } from "@/lib/site";

// Rendered dynamically because it reads searchParams (filters/sort/page).
// D1 load is reduced via fetch-layer revalidate in lib/catalogApi.ts, not via
// static rendering, so no page-level revalidate is set here.

const CATALOG_BASE_TITLE = `Clothing Catalogue | ${SITE_NAME}`;
const CATALOG_BASE_DESCRIPTION =
  "Browse CNFans UK clothing by category, brand and style. Explore jackets, hoodies, T-shirts, trousers and matching sets with delivery to the UK, Europe and the US.";

type CatalogSearchParams = {
  category?: string;
  subcategory?: string;
  style?: string;
  brand?: string;
  price?: string;
  q?: string;
  sort?: string;
  page?: string;
};

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<CatalogSearchParams>;
}): Promise<Metadata> {
  const query = await searchParams;
  const page = cleanPage(query.page);
  const sort = cleanParam(query.sort) || "newest";
  const hasNonPaginationParams = Boolean(
    cleanParam(query.category) ||
    cleanParam(query.subcategory) ||
    cleanParam(query.style) ||
    cleanParam(query.brand) ||
    cleanParam(query.price) ||
    cleanParam(query.q) ||
    (sort && sort !== "newest"),
  );
  const baseCanonical = `${SITE_URL}/catalog`;
  const canonical = !hasNonPaginationParams && page > 1 ? `${baseCanonical}?page=${page}` : baseCanonical;
  const title = !hasNonPaginationParams && page > 1
    ? `Clothing Catalogue – Page ${page} | ${SITE_NAME}`
    : CATALOG_BASE_TITLE;
  const description = !hasNonPaginationParams && page > 1
    ? `${CATALOG_BASE_DESCRIPTION} Browse page ${page}.`
    : CATALOG_BASE_DESCRIPTION;

  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    ...(hasNonPaginationParams ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      title,
      description,
      url: canonical,
      type: "website",
      siteName: SITE_NAME,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

type Option = {
  value: string;
  label: string;
};

type NormalizedFilters = {
  category: string;
  subcategory: string;
  brand: string;
  q: string;
  sort: string;
  page: string;
};

const categoryOptions: Option[] = [
  { value: "tops", label: "Tops" },
  { value: "outerwear", label: "Outerwear" },
  { value: "bottoms", label: "Bottoms" },
  { value: "co-ords-sets", label: "Co-ords & Sets" },
];

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<CatalogSearchParams>;
}) {
  const query = await searchParams;
  const filters: NormalizedFilters = {
    category: cleanParam(query.category),
    subcategory: cleanParam(query.subcategory),
    brand: cleanParam(query.brand),
    q: cleanParam(query.q),
    sort: cleanParam(query.sort) || "newest",
    page: String(cleanPage(query.page)),
  };
  const page = Number(filters.page);
  const PAGE_SIZE = 20;
  const [catalog, catalogFilters] = await Promise.all([
    fetchCatalogPage({ ...filters, page, limit: PAGE_SIZE }),
    fetchCatalogFilters(),
  ]);
  const existingSweatshirtsCount = catalogFilters?.counts.subcategories.find((row) =>
    row.category === "tops" && row.subcategory === "sweatshirts",
  )?.count;
  const sweatshirtCountResult = (existingSweatshirtsCount ?? 0) <= 0
    ? await fetchCatalogPage(
      { category: "tops", subcategory: "sweatshirts", page: 1, limit: 1 },
    )
    : null;
  const sweatshirtsCount = (existingSweatshirtsCount ?? 0) > 0
    ? existingSweatshirtsCount!
    : sweatshirtCountResult?.total ?? existingSweatshirtsCount ?? 0;
  const verifiedSubcategoryCounts = mergeCatalogSubcategoryCount(
    catalogFilters?.counts.subcategories || [],
    "tops",
    "sweatshirts",
    sweatshirtsCount,
  );
  const subcategoryOptions: Record<string, Option[]> = Object.fromEntries(
    Object.entries(catalogSubcategories).map(([category, options]) => [
      category,
      options.filter((option) => verifiedSubcategoryCounts.some((row) =>
        row.category === category && row.subcategory === option.value && row.count > 0,
      )),
    ]),
  );
  const allSubcategoryOptions = Object.values(subcategoryOptions).flat();
  const products = catalog?.products || [];
  const brandOptions = getBrandOptions(catalogFilters?.brands || []);
  const totalPages = catalog?.totalPages || 0;
  if (page > 1 && (totalPages === 0 || page > totalPages)) {
    notFound();
  }
  const visibleSubcategories = filters.category ? subcategoryOptions[filters.category] || [] : allSubcategoryOptions;
  const hasClearableFilters = Boolean(
    filters.category ||
    filters.subcategory ||
    cleanParam(query.style) ||
    cleanParam(query.price) ||
    filters.brand ||
    filters.q ||
    (filters.sort && filters.sort !== "newest"),
  );

  const categoryDrawerOptions = toDrawerOptions(
    [{ value: "", label: "All Categories" }, ...categoryOptions],
    filters,
    "category",
    filters.category,
  );
  const brandDrawerOptions = toDrawerOptions(
    [{ value: "", label: "All Brands" }, ...brandOptions],
    filters,
    "brand",
    filters.brand,
  );
  const styleDrawerOptions = toDrawerOptions(
    [{ value: "", label: "All Styles" }, ...visibleSubcategories],
    filters,
    "subcategory",
    filters.subcategory,
  );

  const totalCount = catalog?.total ?? products.length;
  const activeCategoryLabel = categoryOptions.find((option) => option.value === filters.category)?.label;
  const activeBrandLabel = brandOptions.find((option) => option.value === filters.brand)?.label;
  const activeStyleLabel = visibleSubcategories.find((option) => option.value === filters.subcategory)?.label;

  const catalogFilterGroups: CategoryFilterDrawerGroup[] = [
    {
      id: "category",
      label: activeCategoryLabel ? `Category: ${activeCategoryLabel}` : "Category",
      title: "Category",
      options: categoryDrawerOptions,
      clearHref: filters.category
        ? buildCatalogHref({ ...filters, category: "", subcategory: "", page: "1" })
        : undefined,
    },
    {
      id: "brand",
      label: activeBrandLabel ? `Brand: ${activeBrandLabel}` : "Brand",
      title: "Brand",
      options: brandDrawerOptions,
      clearHref: filters.brand
        ? buildCatalogHref({ ...filters, brand: "", page: "1" })
        : undefined,
    },
    {
      id: "subcategory",
      label: activeStyleLabel ? `Style: ${activeStyleLabel}` : "Style",
      title: "Style",
      options: styleDrawerOptions,
      clearHref: filters.subcategory
        ? buildCatalogHref({ ...filters, subcategory: "", page: "1" })
        : undefined,
    },
  ];

  const catalogCanonical = !hasClearableFilters && page > 1 ? `${SITE_URL}/catalog?page=${page}` : `${SITE_URL}/catalog`;
  const catalogSchemas = [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: !hasClearableFilters && page > 1 ? `Clothing Catalogue – Page ${page}` : "Clothing Catalogue",
      description: CATALOG_BASE_DESCRIPTION,
      url: catalogCanonical,
      isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
        { "@type": "ListItem", position: 2, name: "Clothing Catalogue", item: `${SITE_URL}/catalog` },
      ],
    },
  ];

  return (
    <section className="category-page catalog-page">
      <JsonLd data={catalogSchemas} />
      <nav className="category-breadcrumb" aria-label="Breadcrumb">
        <Link href="/" prefetch={false}>Home</Link>
        <span>/</span>
        <span>Clothing Catalogue</span>
      </nav>
      <div className="category-header-row">
        <div className="category-hero">
          <div>
            <h1>Clothing Catalogue</h1>
            <p>Browse CNFans UK clothing by category, brand and style across outerwear, tops, bottoms and sets.</p>
          </div>
        </div>

        <div className="category-desktop-filter-toolbar">
          <CatalogSearchForm
            action="/catalog"
            hiddenFields={[
              filters.category ? { name: "category", value: filters.category } : null,
              filters.subcategory ? { name: "subcategory", value: filters.subcategory } : null,
              filters.brand ? { name: "brand", value: filters.brand } : null,
              filters.sort && filters.sort !== "newest" ? { name: "sort", value: filters.sort } : null,
            ].filter((field): field is { name: string; value: string } => Boolean(field))}
            defaultQuery={filters.q}
            placeholder="Search catalog..."
            className="category-desktop-search"
          />

          <CategoryFilterDrawer
            groups={catalogFilterGroups}
            clearAllHref="/catalog"
            hideDesktopClearAll
          />
        </div>
      </div>

      <div className="catalog-meta-bar">
        <p className="catalog-result-count">
          {totalCount.toLocaleString("en-GB")} {totalCount === 1 ? "style" : "styles"}
        </p>
        {hasClearableFilters ? (
          <Link className="catalog-clear-link" href="/catalog" prefetch={false}>
            Clear all
          </Link>
        ) : null}
      </div>

      {products.length > 0 ? (
        <div className="category-product-grid">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      ) : (
        <p className="category-empty">No products found for this filter.</p>
      )}
      <CatalogPagination
        basePath="/catalog"
        queryParams={{
          category: filters.category,
          subcategory: filters.subcategory,
          brand: filters.brand,
          q: filters.q,
          sort: filters.sort,
        }}
        page={page}
        totalPages={totalPages}
      />
    </section>
  );
}

function toDrawerOptions(
  options: Option[],
  current: NormalizedFilters,
  param: keyof NormalizedFilters,
  activeValue: string,
): CategoryFilterDrawerOption[] {
  return options.map((option) => {
    const next = { ...current, [param]: option.value, page: "1" };
    if (param === "category") next.subcategory = "";
    return {
      value: option.value,
      label: option.label,
      href: buildCatalogHref(next),
      selected: option.value === "" ? !activeValue : option.value.toLowerCase() === activeValue.toLowerCase(),
    };
  });
}

function getBrandOptions(items: string[]) {
  return items
    .map((item) => item.trim())
    .filter((item) => item && item !== "CNFans UK")
    .map((item) => ({ value: item, label: item }))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true, sensitivity: "base" }));
}

function buildCatalogHref(params: NormalizedFilters) {
  const search = new URLSearchParams();
  if (params.category) search.set("category", params.category);
  if (params.subcategory) search.set("subcategory", params.subcategory);
  if (params.brand) search.set("brand", params.brand);
  if (params.q) search.set("q", params.q);
  if (params.sort && params.sort !== "newest") search.set("sort", params.sort);
  if (params.page && params.page !== "1") search.set("page", params.page);
  const query = search.toString();
  return query ? `/catalog?${query}` : "/catalog";
}

function cleanParam(value: string | undefined) {
  return typeof value === "string" ? value.trim() : "";
}

function cleanPage(value: string | undefined) {
  const page = Number.parseInt(value || "1", 10);
  return Number.isFinite(page) ? Math.max(page, 1) : 1;
}
