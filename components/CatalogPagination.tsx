"use client";

import { useRouter } from "next/navigation";
import { buildCatalogPaginationHref, type PaginationQueryParams } from "@/lib/pagination";

export function CatalogPagination({
  basePath,
  queryParams,
  page,
  totalPages,
}: {
  basePath: string;
  queryParams: PaginationQueryParams;
  page: number;
  totalPages: number;
}) {
  const router = useRouter();

  if (totalPages <= 1) return null;

  const currentPage = Math.min(Math.max(Math.trunc(page) || 1, 1), totalPages);
  const prevHref = currentPage > 1 ? buildCatalogPaginationHref(basePath, queryParams, currentPage - 1, totalPages) : null;
  const nextHref = currentPage < totalPages ? buildCatalogPaginationHref(basePath, queryParams, currentPage + 1, totalPages) : null;
  const selectId = `catalog-page-select-${basePath.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "list"}`;

  function handlePageChange(nextValue: string) {
    const parsed = Number.parseInt(nextValue, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > totalPages || parsed === currentPage) {
      return;
    }
    const targetHref = buildCatalogPaginationHref(basePath, queryParams, parsed, totalPages);
    router.push(targetHref);
  }

  return (
    <nav className="category-pagination" aria-label="Pagination">
      {prevHref ? (
        <a
          className="category-pagination-arrow"
          href={prevHref}
          rel="prev"
          aria-label={`Previous page (Page ${currentPage - 1} of ${totalPages})`}
        >
          <span aria-hidden="true">‹</span>
        </a>
      ) : (
        <span
          className="category-pagination-arrow is-disabled"
          aria-disabled="true"
          aria-label="Previous page unavailable"
        >
          <span aria-hidden="true">‹</span>
        </span>
      )}

      <div className="category-pagination-select-wrap">
        <label className="category-pagination-label" htmlFor={selectId}>
          Select page
        </label>
        <select
          id={selectId}
          className="category-pagination-select"
          aria-label={`Current page, Page ${currentPage} of ${totalPages}`}
          value={String(currentPage)}
          onChange={(event) => handlePageChange(event.target.value)}
        >
          {Array.from({ length: totalPages }, (_, index) => {
            const pageNumber = index + 1;
            return (
              <option key={pageNumber} value={String(pageNumber)}>
                Page {pageNumber} of {totalPages}
              </option>
            );
          })}
        </select>
        <span className="category-pagination-chevron" aria-hidden="true">
          ▾
        </span>
      </div>

      {nextHref ? (
        <a
          className="category-pagination-arrow"
          href={nextHref}
          rel="next"
          aria-label={`Next page (Page ${currentPage + 1} of ${totalPages})`}
        >
          <span aria-hidden="true">›</span>
        </a>
      ) : (
        <span
          className="category-pagination-arrow is-disabled"
          aria-disabled="true"
          aria-label="Next page unavailable"
        >
          <span aria-hidden="true">›</span>
        </span>
      )}
    </nav>
  );
}
