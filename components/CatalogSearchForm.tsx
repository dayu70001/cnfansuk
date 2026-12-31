"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { trackGoogleAnalyticsEvent } from "@/lib/googleAnalytics";
import { trackSearch } from "@/lib/metaPixel";

type HiddenField = {
  name: string;
  value: string;
};

type CatalogSearchFormProps = {
  action: string;
  hiddenFields?: HiddenField[];
  defaultQuery?: string;
  placeholder: string;
  clearHref?: string;
  className?: string;
};

export function CatalogSearchForm({
  action,
  hiddenFields = [],
  defaultQuery = "",
  placeholder,
  clearHref,
  className,
}: CatalogSearchFormProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [queryText, setQueryText] = useState(defaultQuery);

  function handleClearInline() {
    setQueryText("");
    if (defaultQuery) {
      const params = new URLSearchParams();
      for (const field of hiddenFields) {
        if (field.name !== "q" && field.value) params.set(field.name, field.value);
      }
      const qs = params.toString();
      router.push(qs ? `${action}?${qs}` : action);
      return;
    }
    inputRef.current?.focus();
  }

  return (
    <form
      className={["category-search-row", className].filter(Boolean).join(" ")}
      action={action}
      role="search"
      onSubmit={(event) => {
        const search = new FormData(event.currentTarget).get("q");
        const searchString = typeof search === "string" ? search.trim() : "";
        if (searchString) {
          trackSearch({ source_page: "catalog", placement: "catalog_search", search_string: searchString });
          trackGoogleAnalyticsEvent("search", { search_term: searchString });
        }
      }}
    >
      {hiddenFields.map((field) => (
        <input type="hidden" name={field.name} value={field.value} key={field.name} />
      ))}
      <div className="category-search-field">
        <input
          ref={inputRef}
          className="category-search-input"
          type="search"
          name="q"
          value={queryText}
          onChange={(event) => setQueryText(event.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          enterKeyHint="search"
          autoComplete="off"
        />
        {clearHref ? (
          <Link
            className="category-clear-button"
            href={clearHref}
            prefetch={false}
            aria-label="Clear search"
            onClick={() => setQueryText("")}
          >
            ×
          </Link>
        ) : queryText ? (
          <button
            className="category-clear-button"
            type="button"
            aria-label="Clear search"
            onClick={handleClearInline}
          >
            ×
          </button>
        ) : null}
        <button className="category-search-button" type="submit" aria-label="Search products">
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </button>
      </div>
    </form>
  );
}
