export type PaginationQueryParams = {
  category?: string;
  subcategory?: string;
  q?: string;
  brand?: string;
  price?: string;
  sort?: string;
};

/**
 * Build a canonical public catalogue pagination href preserving all active
 * search, filter and sort query parameters. Page 1 omits the `page` param to
 * keep canonical first-page URLs clean.
 */
export function buildCatalogPaginationHref(
  basePath: string,
  params: PaginationQueryParams,
  targetPage: number,
  totalPages?: number,
): string {
  const safeMax = totalPages && totalPages > 0 ? totalPages : Number.MAX_SAFE_INTEGER;
  const clamped = Math.min(Math.max(Math.trunc(targetPage) || 1, 1), safeMax);
  const search = new URLSearchParams();
  if (params.category) search.set("category", params.category);
  if (params.subcategory) search.set("subcategory", params.subcategory);
  if (params.q) search.set("q", params.q);
  if (params.brand) search.set("brand", params.brand);
  if (params.price) search.set("price", params.price);
  if (params.sort && params.sort !== "newest") search.set("sort", params.sort);
  if (clamped > 1) search.set("page", String(clamped));
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}
