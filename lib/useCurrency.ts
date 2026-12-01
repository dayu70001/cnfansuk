"use client";

import type { CurrencyCode } from "./currency";
import { setShoppingCurrencyPreference, useShoppingPreferences } from "./shoppingPreferences";

/** Keep the existing hook contract while reading from the unified preference store. */
export function useCurrency(): { currency: CurrencyCode; setCurrency: (currency: CurrencyCode) => void; ready: boolean } {
  const preferences = useShoppingPreferences();
  return {
    currency: preferences.currency,
    setCurrency: setShoppingCurrencyPreference,
    ready: preferences.ready,
  };
}
