"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  checkoutCountries,
  getCheckoutCountryName,
  normaliseCountrySearch,
  popularCheckoutCountryCodes,
  searchCheckoutCountries,
  type CheckoutCountry,
} from "@/lib/checkoutCountries";

type CountryOptionEntry = { country: CheckoutCountry; group: "popular" | "all" | "search" };

export default function CheckoutCountrySelector({
  value,
  onChange,
  invalid,
}: {
  value: string;
  onChange: (countryCode: string) => void;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const keyboardScrollPendingRef = useRef(false);
  const selectedCountry = checkoutCountries.find((country) => country.code === value) || checkoutCountries[0];
  const searching = normaliseCountrySearch(query).length > 0;
  const searchResults = useMemo(() => searchCheckoutCountries(query), [query]);
  const popularCountries = useMemo(() => popularCheckoutCountryCodes
    .map((code) => checkoutCountries.find((country) => country.code === code))
    .filter((country): country is CheckoutCountry => Boolean(country)), []);
  const navigationEntries: CountryOptionEntry[] = searching
    ? searchResults.map((country) => ({ country, group: "search" }))
    : [
        ...popularCountries.map((country) => ({ country, group: "popular" as const })),
        ...checkoutCountries.map((country) => ({ country, group: "all" as const })),
      ];
  const activeEntry = navigationEntries[Math.min(activeIndex, navigationEntries.length - 1)];
  const listboxId = "checkout-country-options";
  const activeOptionId = activeEntry
    ? countryOptionId(activeEntry.country.code, activeEntry.group)
    : undefined;

  const closePanel = useCallback((returnFocus = false) => {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    keyboardScrollPendingRef.current = false;
    if (returnFocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (open) searchRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) closePanel();
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [closePanel, open]);

  useLayoutEffect(() => {
    if (!open || !activeOptionId || !keyboardScrollPendingRef.current) return;
    keyboardScrollPendingRef.current = false;

    const listbox = listboxRef.current;
    const option = containerRef.current?.querySelector<HTMLElement>(`#${activeOptionId}`);
    if (!listbox || !option) return;

    const listboxRect = listbox.getBoundingClientRect();
    const visibleTop = listboxRect.top + listbox.clientTop;
    const visibleBottom = visibleTop + listbox.clientHeight;
    const optionRect = option.getBoundingClientRect();
    if (optionRect.top < visibleTop) {
      listbox.scrollTop -= visibleTop - optionRect.top;
    } else if (optionRect.bottom > visibleBottom) {
      listbox.scrollTop += optionRect.bottom - visibleBottom;
    }
  }, [activeOptionId, open]);

  function openPanel() {
    setQuery("");
    setActiveIndex(0);
    keyboardScrollPendingRef.current = false;
    setOpen(true);
  }

  function chooseCountry(country: CheckoutCountry) {
    onChange(country.code);
    closePanel(true);
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) openPanel();
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      closePanel();
    }
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closePanel(true);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!navigationEntries.length) return;
      const nextIndex = (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + navigationEntries.length) % navigationEntries.length;
      if (nextIndex !== activeIndex) {
        keyboardScrollPendingRef.current = true;
        setActiveIndex(nextIndex);
      }
      return;
    }
    if (event.key === "Enter" && activeEntry) {
      event.preventDefault();
      chooseCountry(activeEntry.country);
    }
  }

  function renderOption(country: CheckoutCountry, group: CountryOptionEntry["group"], index: number) {
    const optionId = countryOptionId(country.code, group);
    const selected = country.code === value;
    const active = activeIndex === index;
    return (
      <div
        id={optionId}
        className={`checkout-country-option${selected ? " is-selected" : ""}${active ? " is-active" : ""}`}
        key={`${group}-${country.code}`}
        role="option"
        aria-selected={selected}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => chooseCountry(country)}
      >
        <span>{country.name}</span>
        <span className="checkout-country-option-meta">
          <small>{country.code}</small>
          {selected ? <span className="checkout-country-check" aria-hidden="true">✓</span> : null}
        </span>
      </div>
    );
  }

  return (
    <div className="checkout-country-selector" ref={containerRef}>
      <button
        id="checkout-country"
        ref={triggerRef}
        className="checkout-country-trigger"
        type="button"
        aria-label={`Country: ${getCheckoutCountryName(selectedCountry.code)}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => open ? closePanel() : openPanel()}
        onKeyDown={handleTriggerKeyDown}
      >
        <span>{selectedCountry.name}</span>
        <span className={`checkout-country-chevron${open ? " is-open" : ""}`} aria-hidden="true" />
      </button>
      {open ? (
        <div className="checkout-country-panel">
          <div className="checkout-country-search-wrap">
            <input
              ref={searchRef}
              type="search"
              aria-label="Search country or code"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded="true"
              aria-invalid={invalid ? "true" : "false"}
              aria-haspopup="listbox"
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              placeholder="Search country or code..."
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
                keyboardScrollPendingRef.current = false;
                if (listboxRef.current) listboxRef.current.scrollTop = 0;
              }}
              onKeyDown={handleSearchKeyDown}
              onBlur={(event) => {
                if (event.relatedTarget instanceof Node && !containerRef.current?.contains(event.relatedTarget)) closePanel();
              }}
            />
          </div>
          <div id={listboxId} ref={listboxRef} className="checkout-country-options" role="listbox" aria-label="Delivery countries">
            {searching ? (
              searchResults.length > 0
                ? searchResults.map((country, index) => renderOption(country, "search", index))
                : <p className="checkout-country-no-results" role="status">No matching countries found.</p>
            ) : (
              <>
                <div className="checkout-country-group" role="group" aria-label="Popular destinations">
                  <p className="checkout-country-group-heading" role="presentation">Popular destinations</p>
                  {popularCountries.map((country, index) => renderOption(country, "popular", index))}
                </div>
                <div className="checkout-country-group" role="group" aria-label="All countries">
                  <p className="checkout-country-group-heading" role="presentation">All countries</p>
                  {checkoutCountries.map((country, index) => renderOption(country, "all", popularCountries.length + index))}
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function countryOptionId(countryCode: string, group: CountryOptionEntry["group"]) {
  return `checkout-country-option-${countryCode}-${group}`;
}
