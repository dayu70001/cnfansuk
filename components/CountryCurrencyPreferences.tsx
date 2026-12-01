"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { usePathname } from "next/navigation";
import { useCart } from "@/components/CartProvider";
import {
  announceShoppingPreferencesModal,
  getShoppingPreferencesSnapshot,
  hasBlockingShoppingOverlay,
  isNormalStorefrontPath,
  markShoppingRegionPromptHandled,
  saveShoppingCountryPreference,
  setShoppingRegionSuggestion,
  useShoppingPreferences,
} from "@/lib/shoppingPreferences";
import { CURRENCY_DISPLAY, getCountryFlagEmoji, getShoppingCountry, searchShoppingCountries, shoppingCountries, type ShoppingCountry } from "@/lib/shoppingCountries";
import type { CurrencyCode } from "@/lib/currency";

const popularCodes = ["GB", "FR", "DE", "IT", "ES", "US"];

type CountryEntry = { country: ShoppingCountry; section: "popular" | "all" | "search" };

export function CountryCurrencyController() {
  const pathname = usePathname();
  const { isOpen: cartOpen, closeCart } = useCart();
  const preferences = useShoppingPreferences();
  const [regionRequestResolved, setRegionRequestResolved] = useState(false);
  const [open, setOpen] = useState(false);
  const [manualOpenRequested, setManualOpenRequested] = useState(false);
  const requestStarted = useRef(false);
  const regionResolved = preferences.confirmedCountry || preferences.firstPromptHandled || regionRequestResolved;

  useEffect(() => {
    if (preferences.confirmedCountry || preferences.firstPromptHandled) {
      return;
    }
    if (!preferences.ready || requestStarted.current) return;
    requestStarted.current = true;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 1800);
    const mock = process.env.NODE_ENV !== "production" ? new URLSearchParams(window.location.search).get("mockShoppingCountry") : null;
    const endpoint = mock ? `/api/shopping-region?mockCountry=${encodeURIComponent(mock)}` : "/api/shopping-region";

    void fetch(endpoint, { method: "GET", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return null;
        const payload = await response.json() as { countryCode?: unknown };
        return typeof payload.countryCode === "string" ? payload.countryCode : null;
      })
      .then((countryCode) => {
        if (!countryCode) return;
        const current = getShoppingPreferencesSnapshot();
        if (current.confirmedCountry || current.firstPromptHandled) return;
        setShoppingRegionSuggestion(countryCode);
      })
      .catch(() => {
        // Location is only a convenience. A failed request leaves browsing unchanged.
      })
      .finally(() => {
        window.clearTimeout(timeout);
        setRegionRequestResolved(true);
      });
  }, [preferences.confirmedCountry, preferences.firstPromptHandled, preferences.ready]);

  useLayoutEffect(() => {
    const handleOpen = () => {
      setManualOpenRequested(true);
      if (cartOpen) closeCart();
      window.dispatchEvent(new Event("cnfans-close-mobile-navigation"));
    };
    window.addEventListener("cnfans-open-country-currency-modal", handleOpen);
    return () => window.removeEventListener("cnfans-open-country-currency-modal", handleOpen);
  }, [cartOpen, closeCart]);

  useLayoutEffect(() => {
    if (!preferences.ready) return;
    const canAutoOpen = regionResolved && !preferences.firstPromptHandled && !preferences.confirmedCountry && isNormalStorefrontPath(pathname);
    const canManualOpen = manualOpenRequested;
    if (!canAutoOpen && !canManualOpen) return;

    let attempts = 0;
    let interval: number | null = null;
    const attemptOpen = () => {
      if (open) return true;
      if (!cartOpen && !hasBlockingShoppingOverlay()) {
        setManualOpenRequested(false);
        setOpen(true);
        return true;
      }
      return false;
    };

    if (attemptOpen()) return;
    interval = window.setInterval(() => {
      attempts += 1;
      if (attemptOpen() || attempts >= 60) {
        if (attempts >= 60) setManualOpenRequested(false);
        if (interval !== null) window.clearInterval(interval);
        interval = null;
      }
    }, 500);
    return () => {
      if (interval !== null) window.clearInterval(interval);
    };
  }, [cartOpen, manualOpenRequested, open, pathname, preferences.confirmedCountry, preferences.firstPromptHandled, preferences.ready, regionResolved]);

  return (
    <CountryCurrencyModal
      open={open}
      initialCountryCode={preferences.confirmedCountry ? preferences.countryCode : preferences.suggestedCountryCode}
      initialCurrency={preferences.confirmedCountry || preferences.legacyCurrency || preferences.firstPromptHandled
        ? preferences.currency
        : getShoppingCountry(preferences.suggestedCountryCode)?.currency || preferences.currency}
      onSave={(countryCode, currency) => {
        if (saveShoppingCountryPreference(countryCode, currency)) setOpen(false);
      }}
      onDismiss={() => {
        if (!preferences.firstPromptHandled) markShoppingRegionPromptHandled();
        setOpen(false);
      }}
    />
  );
}

function CountryCurrencyModal({
  open,
  initialCountryCode,
  initialCurrency,
  onSave,
  onDismiss,
}: {
  open: boolean;
  initialCountryCode: string | null;
  initialCurrency: CurrencyCode;
  onSave: (countryCode: string, currency: CurrencyCode) => void;
  onDismiss: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const countryFieldRef = useRef<HTMLDivElement>(null);
  const currencyFieldRef = useRef<HTMLDivElement>(null);
  const countryTriggerRef = useRef<HTMLButtonElement>(null);
  const currencyTriggerRef = useRef<HTMLButtonElement>(null);
  const currencyOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const keyboardScrollRef = useRef(false);
  const baseId = useId().replace(/:/g, "");
  const [selectedCode, setSelectedCode] = useState(initialCountryCode || "");
  const [draftCurrency, setDraftCurrency] = useState<CurrencyCode>(initialCurrency);
  const [query, setQuery] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const selectedCountry = getShoppingCountry(selectedCode);
  const recommendedCurrency = selectedCountry?.currency || null;
  const results = useMemo(() => searchShoppingCountries(query), [query]);
  const entries: CountryEntry[] = query.trim()
    ? results.map((country) => ({ country, section: "search" }))
    : [
        ...popularCodes.map((code) => getShoppingCountry(code)).filter((country): country is ShoppingCountry => Boolean(country)).map((country) => ({ country, section: "popular" as const })),
        ...shoppingCountries.map((country) => ({ country, section: "all" as const })),
      ];
  const activeEntry = entries[Math.min(activeIndex, entries.length - 1)];
  const closeCountryList = useCallback(() => {
    setListOpen(false);
    setQuery("");
    setActiveIndex(0);
    keyboardScrollRef.current = false;
  }, []);
  const openCountryList = useCallback(() => {
    setCurrencyOpen(false);
    setQuery("");
    setActiveIndex(0);
    setListOpen(true);
    window.requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
  }, [setCurrencyOpen]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setSelectedCode(initialCountryCode || "");
        setDraftCurrency(initialCurrency);
        setQuery("");
        setListOpen(false);
        setCurrencyOpen(false);
        announceShoppingPreferencesModal(true);
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
      announceShoppingPreferencesModal(false);
      const previous = previousFocusRef.current;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    }
  }, [initialCountryCode, initialCurrency, open]);

  useLayoutEffect(() => {
    if (!open || !listOpen || !keyboardScrollRef.current || !activeEntry) return;
    keyboardScrollRef.current = false;
    const list = listRef.current;
    const option = document.getElementById(countryOptionId(baseId, activeEntry));
    if (!list || !option) return;
    const listRect = list.getBoundingClientRect();
    const optionRect = option.getBoundingClientRect();
    const top = listRect.top + list.clientTop;
    const bottom = top + list.clientHeight;
    if (optionRect.top < top) list.scrollTop -= top - optionRect.top;
    else if (optionRect.bottom > bottom) list.scrollTop += optionRect.bottom - bottom;
  }, [activeEntry, baseId, listOpen, open]);

  useEffect(() => {
    if (!listOpen && !currencyOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (countryFieldRef.current?.contains(event.target) || currencyFieldRef.current?.contains(event.target)) return;
      closeCountryList();
      setCurrencyOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [closeCountryList, currencyOpen, listOpen]);

  function chooseCountry(country: ShoppingCountry) {
    if (country.code !== selectedCode) setDraftCurrency(country.currency);
    setSelectedCode(country.code);
    closeCountryList();
    window.requestAnimationFrame(() => countryTriggerRef.current?.focus({ preventScroll: true }));
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && listOpen) {
      event.preventDefault();
      event.stopPropagation();
      closeCountryList();
      countryTriggerRef.current?.focus({ preventScroll: true });
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setListOpen(true);
      if (!entries.length) return;
      const next = (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length;
      keyboardScrollRef.current = next !== activeIndex;
      setActiveIndex(next);
    } else if (event.key === "Enter" && listOpen && activeEntry) {
      event.preventDefault();
      chooseCountry(activeEntry.country);
    }
  }

  const popularEntries = entries.filter((entry) => entry.section === "popular");
  const allEntries = entries.filter((entry) => entry.section === "all");
  const searchEntries = entries.filter((entry) => entry.section === "search");

  function handleCurrencyTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape" && currencyOpen) {
      event.preventDefault();
      setCurrencyOpen(false);
      currencyTriggerRef.current?.focus({ preventScroll: true });
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !currencyOpen) {
      event.preventDefault();
      closeCountryList();
      setCurrencyOpen(true);
      window.requestAnimationFrame(() => currencyOptionRefs.current[event.key === "ArrowDown" ? 0 : 2]?.focus({ preventScroll: true }));
    }
  }

  function handleCurrencyOptionKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "Escape") {
      event.preventDefault();
      setCurrencyOpen(false);
      currencyTriggerRef.current?.focus({ preventScroll: true });
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = (index + (event.key === "ArrowDown" ? 1 : -1) + 3) % 3;
      currencyOptionRefs.current[next]?.focus({ preventScroll: true });
    }
  }

  function renderCountry(entry: CountryEntry, index: number) {
    const selected = entry.country.code === selectedCode;
    const active = index === activeIndex;
    const id = countryOptionId(baseId, entry);
    return (
      <button
        id={id}
        type="button"
        role="option"
        aria-selected={selected}
        className={`country-currency-option${selected ? " selected" : ""}${active ? " active" : ""}`}
        key={`${entry.section}-${entry.country.code}`}
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => chooseCountry(entry.country)}
      >
        <span className="country-currency-country-option-label"><span aria-hidden="true">{getCountryFlagEmoji(entry.country.code)}</span>{entry.country.name}</span>
        {selected ? <span className="country-currency-selected-check" aria-label="Selected">✓</span> : null}
      </button>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className="country-currency-dialog"
      aria-labelledby={`${baseId}-title`}
      aria-describedby={`${baseId}-description`}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onDismiss();
      }}
    >
      <section className="country-currency-panel">
        <button className="country-currency-close" type="button" aria-label="Close country and currency preferences" onClick={onDismiss}>×</button>
        <p className="country-currency-eyebrow">Shopping preferences</p>
        <h2 id={`${baseId}-title`}>Country &amp; Currency</h2>
        <p id={`${baseId}-description`} className="country-currency-description">Choose your country and preferred currency.</p>

        <div
          className="country-currency-field"
          ref={countryFieldRef}
          onBlur={(event) => {
            if (!(event.relatedTarget instanceof Node) || !countryFieldRef.current?.contains(event.relatedTarget)) closeCountryList();
          }}
        >
          <label htmlFor={`${baseId}-country-trigger`}>Country / Region</label>
          <button
            ref={countryTriggerRef}
            id={`${baseId}-country-trigger`}
            className="country-currency-select-trigger"
            type="button"
            aria-haspopup="listbox"
            aria-expanded={listOpen}
            aria-controls={`${baseId}-countries`}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                openCountryList();
              }
            }}
            onClick={() => listOpen ? closeCountryList() : openCountryList()}
          >
            <span className="country-currency-trigger-value">
              {selectedCountry ? <><span aria-hidden="true">{getCountryFlagEmoji(selectedCountry.code)}</span>{selectedCountry.name}</> : <span className="country-currency-placeholder">Select a country or region</span>}
            </span>
            <span className="country-currency-chevron" aria-hidden="true">▾</span>
          </button>
          {listOpen ? (
            <div className="country-currency-country-picker" id={`${baseId}-countries`}>
              <div className="country-currency-search-wrap">
                <input
                  ref={searchRef}
                  id={`${baseId}-country-search`}
                  type="text"
                  role="combobox"
                  aria-label="Search country or code"
                  aria-autocomplete="list"
                  aria-expanded={listOpen}
                  aria-controls={`${baseId}-country-options`}
                  aria-activedescendant={activeEntry ? countryOptionId(baseId, activeEntry) : undefined}
                  placeholder="Search country or code..."
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); keyboardScrollRef.current = false; if (listRef.current) listRef.current.scrollTop = 0; }}
                  onKeyDown={handleSearchKeyDown}
                />
                {query ? <button className="country-currency-search-clear" type="button" aria-label="Clear country search" onMouseDown={(event) => event.preventDefault()} onClick={() => { setQuery(""); setActiveIndex(0); keyboardScrollRef.current = false; if (listRef.current) listRef.current.scrollTop = 0; searchRef.current?.focus({ preventScroll: true }); }}>×</button> : null}
              </div>
              <div id={`${baseId}-country-options`} ref={listRef} className="country-currency-country-list" role="listbox" aria-label="Countries and regions">
                {query.trim() ? (
                  searchEntries.length ? searchEntries.map((entry, index) => renderCountry(entry, index)) : <p className="country-currency-empty">No matching countries found.</p>
                ) : (
                  <>
                    <p className="country-currency-list-heading">Popular destinations</p>
                    {popularEntries.map((entry, index) => renderCountry(entry, index))}
                    <p className="country-currency-list-heading">All countries and regions</p>
                    {allEntries.map((entry, index) => renderCountry(entry, popularEntries.length + index))}
                  </>
                )}
              </div>
            </div>
          ) : null}
        </div>

        <div
          className="country-currency-field"
          ref={currencyFieldRef}
          onBlur={(event) => {
            if (!(event.relatedTarget instanceof Node) || !currencyFieldRef.current?.contains(event.relatedTarget)) setCurrencyOpen(false);
          }}
        >
          <label htmlFor={`${baseId}-currency-trigger`}>Currency</label>
          <button
            ref={currencyTriggerRef}
            id={`${baseId}-currency-trigger`}
            className="country-currency-select-trigger"
            type="button"
            aria-haspopup="listbox"
            aria-expanded={currencyOpen}
            aria-controls={`${baseId}-currencies`}
            onKeyDown={handleCurrencyTriggerKeyDown}
            onClick={() => { closeCountryList(); setCurrencyOpen((value) => !value); }}
          >
            <span className="country-currency-trigger-value">
              <span aria-hidden="true">{CURRENCY_DISPLAY[draftCurrency].symbol}</span>
              {draftCurrency} — {CURRENCY_DISPLAY[draftCurrency].name}
            </span>
            <span className="country-currency-chevron" aria-hidden="true">▾</span>
          </button>
          {currencyOpen ? (
            <div className="country-currency-currency-list" id={`${baseId}-currencies`} role="listbox" aria-label="Currencies">
              {(["GBP", "EUR", "USD"] as const).map((code) => (
                <button
                  key={code}
                  ref={(element) => { currencyOptionRefs.current[(["GBP", "EUR", "USD"] as const).indexOf(code)] = element; }}
                  type="button"
                  role="option"
                  aria-selected={draftCurrency === code}
                  className={`country-currency-option country-currency-currency-option${draftCurrency === code ? " selected" : ""}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onKeyDown={(event) => handleCurrencyOptionKeyDown(event, (["GBP", "EUR", "USD"] as const).indexOf(code))}
                  onClick={() => { setDraftCurrency(code); setCurrencyOpen(false); window.requestAnimationFrame(() => currencyTriggerRef.current?.focus({ preventScroll: true })); }}
                >
                  <span className="country-currency-currency-label"><span aria-hidden="true">{CURRENCY_DISPLAY[code].symbol}</span>{code} — {CURRENCY_DISPLAY[code].name}</span>
                  {recommendedCurrency === code ? <small className="country-currency-recommended">Recommended</small> : null}
                  {draftCurrency === code ? <span className="country-currency-selected-check" aria-label="Selected">✓</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <button className="country-currency-save" type="button" disabled={!selectedCountry || !(["GBP", "EUR", "USD"] as string[]).includes(draftCurrency)} onClick={() => selectedCountry && onSave(selectedCountry.code, draftCurrency)}>
          Save &amp; Continue
        </button>
        <p className="country-currency-footer">You can change your preferences at any time.</p>
      </section>
    </dialog>
  );
}

function countryOptionId(baseId: string, entry: CountryEntry): string {
  return `${baseId}-country-${entry.section}-${entry.country.code}`;
}

export function getShoppingSelectorLabel(countryCode: string | null, currency: "GBP" | "EUR" | "USD", mobile = false): string {
  const country = getShoppingCountry(countryCode);
  const currencyDisplay = mobile ? CURRENCY_DISPLAY[currency].symbol : currency;
  return country ? `${getCountryFlagEmoji(country.code)} ${currencyDisplay}` : currencyDisplay;
}
