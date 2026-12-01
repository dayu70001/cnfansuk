"use client";

import { useSyncExternalStore } from "react";
import { CURRENCY_STORAGE_KEY, type CurrencyCode, normaliseCurrency } from "./currency";
import { getShoppingCurrency, getShoppingCountry } from "./shoppingCountries";

export const SHOPPING_PREFERENCES_STORAGE_KEY = "cnfans_shopping_preferences_v1";
export const SHOPPING_PREFERENCES_VERSION = 1 as const;
const currencyChangeEvent = "cnfans-currency-change";
const preferenceChangeEvent = "cnfans-shopping-preferences-change";

type PersistedShoppingPreferences = Readonly<{
  version: typeof SHOPPING_PREFERENCES_VERSION;
  countryCode: string | null;
  currency: CurrencyCode;
  confirmedCountry: boolean;
  firstPromptHandled: boolean;
  suggestedCountryCode?: string | null;
}>;

export type ShoppingPreferencesSnapshot = PersistedShoppingPreferences & Readonly<{
  ready: boolean;
  legacyCurrency: boolean;
  suggestedCountryCode: string | null;
}>;

const SERVER_SNAPSHOT: ShoppingPreferencesSnapshot = Object.freeze({
  version: SHOPPING_PREFERENCES_VERSION,
  countryCode: null,
  currency: "GBP",
  confirmedCountry: false,
  firstPromptHandled: false,
  ready: false,
  legacyCurrency: false,
  suggestedCountryCode: null,
});

let snapshot = SERVER_SNAPSHOT;
let initialized = false;
let storageListenerInstalled = false;
let modalCooldownTimer: number | null = null;
const listeners = new Set<() => void>();

function isCurrency(value: unknown): value is CurrencyCode {
  return value === "GBP" || value === "EUR" || value === "USD";
}

function parsePersistedPreferences(raw: string | null): PersistedShoppingPreferences | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PersistedShoppingPreferences>;
    if (value.version !== SHOPPING_PREFERENCES_VERSION || !isCurrency(value.currency)) return null;
    const country = value.confirmedCountry === true ? getShoppingCountry(value.countryCode) : null;
    if (value.confirmedCountry === true && !country) return null;
    const suggestedCountry = getShoppingCountry(value.suggestedCountryCode);
    return {
      version: SHOPPING_PREFERENCES_VERSION,
      countryCode: country?.code || null,
      // The selected browsing currency is independent of the country recommendation.
      // Keep valid historic v1 records exactly as the customer chose them.
      currency: value.currency,
      confirmedCountry: Boolean(country),
      firstPromptHandled: value.firstPromptHandled === true,
      suggestedCountryCode: suggestedCountry?.code || null,
    };
  } catch {
    return null;
  }
}

function installStorageListener(): void {
  if (storageListenerInstalled || typeof window === "undefined") return;
  storageListenerInstalled = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== SHOPPING_PREFERENCES_STORAGE_KEY && event.key !== CURRENCY_STORAGE_KEY && event.key !== null) return;
    initialized = false;
    initializeSnapshot();
    emit();
  });
}

function initializeSnapshot(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  installStorageListener();

  try {
    const persisted = parsePersistedPreferences(window.localStorage.getItem(SHOPPING_PREFERENCES_STORAGE_KEY));
    if (persisted) {
      snapshot = { ...persisted, ready: true, legacyCurrency: false, suggestedCountryCode: persisted.suggestedCountryCode || null };
      return;
    }

    const legacyValue = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
    const legacyCurrency = legacyValue && (legacyValue === "GBP" || legacyValue === "EUR" || legacyValue === "USD" || legacyValue === "£" || legacyValue === "€" || legacyValue === "$");
    snapshot = {
      ...SERVER_SNAPSHOT,
      ready: true,
      currency: legacyCurrency ? normaliseCurrency(legacyValue) : "GBP",
      legacyCurrency: Boolean(legacyCurrency),
    };
  } catch {
    // Restricted storage must not prevent browsing or checkout.
    snapshot = { ...SERVER_SNAPSHOT, ready: true };
  }
}

function emit(): void {
  for (const listener of listeners) listener();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(preferenceChangeEvent));
    window.dispatchEvent(new Event(currencyChangeEvent));
  }
}

function persist(next: ShoppingPreferencesSnapshot): void {
  if (typeof window === "undefined") return;
  const record: PersistedShoppingPreferences = {
    version: SHOPPING_PREFERENCES_VERSION,
    countryCode: next.confirmedCountry ? next.countryCode : null,
    currency: next.currency,
    confirmedCountry: next.confirmedCountry,
    firstPromptHandled: next.firstPromptHandled,
    suggestedCountryCode: next.suggestedCountryCode,
  };

  try {
    // Country and currency are written together as one authoritative record.
    window.localStorage.setItem(SHOPPING_PREFERENCES_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Keep the in-memory preference for this tab if browser storage is blocked.
  }
  try {
    // Compatibility mirror only; the versioned record remains authoritative.
    window.localStorage.setItem(CURRENCY_STORAGE_KEY, next.currency);
  } catch {
    // A blocked compatibility write must not interrupt shopping.
  }
}

function commit(next: ShoppingPreferencesSnapshot, shouldPersist = false): void {
  snapshot = { ...next, ready: true };
  initialized = true;
  if (shouldPersist) persist(snapshot);
  emit();
}

export function subscribeShoppingPreferences(listener: () => void): () => void {
  listeners.add(listener);
  const wasReady = snapshot.ready;
  initializeSnapshot();
  if (!wasReady && snapshot.ready) listener();
  return () => listeners.delete(listener);
}

export function getShoppingPreferencesSnapshot(): ShoppingPreferencesSnapshot {
  return snapshot;
}

export function getServerShoppingPreferencesSnapshot(): ShoppingPreferencesSnapshot {
  return SERVER_SNAPSHOT;
}

export function useShoppingPreferences(): ShoppingPreferencesSnapshot {
  return useSyncExternalStore(
    subscribeShoppingPreferences,
    getShoppingPreferencesSnapshot,
    getServerShoppingPreferencesSnapshot,
  );
}

export function setTemporaryShoppingRecommendation(countryCode: string): boolean {
  initializeSnapshot();
  const country = getShoppingCountry(countryCode);
  if (!country || snapshot.confirmedCountry || snapshot.firstPromptHandled) return false;
  setShoppingRegionSuggestion(country.code);
  return true;
}

export function setShoppingRegionSuggestion(countryCode: string | null): void {
  initializeSnapshot();
  if (snapshot.confirmedCountry || snapshot.firstPromptHandled) return;
  const country = getShoppingCountry(countryCode);
  if (snapshot.suggestedCountryCode === (country?.code || null)) return;
  commit({ ...snapshot, suggestedCountryCode: country?.code || null }, true);
}

export function saveShoppingCountryPreference(countryCode: string, currency: CurrencyCode): boolean {
  initializeSnapshot();
  const country = getShoppingCountry(countryCode);
  if (!country || !isCurrency(currency)) return false;
  commit({
    ...snapshot,
    countryCode: country.code,
    currency,
    confirmedCountry: true,
    firstPromptHandled: true,
    legacyCurrency: false,
    suggestedCountryCode: country.code,
  }, true);
  return true;
}

export function markShoppingRegionPromptHandled(): void {
  initializeSnapshot();
  if (snapshot.firstPromptHandled) return;
  commit({ ...snapshot, firstPromptHandled: true, countryCode: snapshot.confirmedCountry ? snapshot.countryCode : null }, true);
}

export function setShoppingCurrencyPreference(currency: CurrencyCode): void {
  initializeSnapshot();
  if (!isCurrency(currency) || snapshot.currency === currency) return;
  commit({ ...snapshot, currency, legacyCurrency: snapshot.confirmedCountry ? false : snapshot.legacyCurrency }, true);
}

/** Backwards-compatible export for older callers; currency is no longer unconfirmed-only. */
export const setUnconfirmedCurrencyPreference = setShoppingCurrencyPreference;

export function isSupportedShoppingCountry(countryCode: string | null | undefined): boolean {
  return getShoppingCurrency(countryCode) !== null;
}

export function isShoppingPreferencesModalOpen(): boolean {
  return typeof document !== "undefined" && document.documentElement.classList.contains("country-currency-modal-open");
}

export function announceShoppingPreferencesModal(open: boolean): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (modalCooldownTimer !== null) {
    window.clearTimeout(modalCooldownTimer);
    modalCooldownTimer = null;
  }
  root.classList.toggle("country-currency-modal-open", open);
  if (open) {
    root.classList.remove("country-currency-modal-cooldown");
  } else {
    root.classList.add("country-currency-modal-cooldown");
    modalCooldownTimer = window.setTimeout(() => {
      root.classList.remove("country-currency-modal-cooldown");
      modalCooldownTimer = null;
    }, 4000);
  }
}

export function requestShoppingPreferencesModal(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("cnfans-open-country-currency-modal"));
}

export function isNormalStorefrontPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return !pathname.startsWith("/checkout") && !pathname.startsWith("/order-success") && !pathname.startsWith("/admin");
}

export function hasBlockingShoppingOverlay(): boolean {
  if (typeof document === "undefined") return true;
  const root = document.documentElement;
  if (document.visibilityState !== "visible") return true;
  // The cooldown only coordinates the WhatsApp popup. It is not an active
  // overlay and must never prevent a customer from reopening these preferences.
  if (root.classList.contains("country-currency-modal-open")) return true;
  if (root.classList.contains("cart-open") || root.classList.contains("mobile-menu-open") || root.classList.contains("desktop-filter-drawer-open")) return true;
  if (document.querySelector('.cart-drawer.open, .mobile-menu.open, .desktop-filter-drawer.open, .pdp-lightbox[open], dialog[open], [aria-modal="true"]:not([aria-hidden="true"])')) return true;
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.isContentEditable) return true;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) return true;
  return false;
}
