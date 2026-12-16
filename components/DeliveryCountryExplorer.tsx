"use client";

import { useState } from "react";
import {
  BUSINESS_POLICY,
  PUBLIC_DELIVERY_COUNTRY_CODES,
  formatPolicyMoney,
  getPublicDeliveryOptionsForCountry,
} from "@/lib/businessPolicy";
import { checkoutCountries } from "@/lib/checkoutCountries";
import { getFreeShippingThreshold } from "@/lib/shipping";

const QUICK_DESTINATIONS = [
  { code: "GB", label: "United Kingdom" },
  { code: "FR", label: "France" },
  { code: "DE", label: "Germany" },
  { code: "BE", label: "Belgium" },
  { code: "US", label: "United States" },
] as const;

const CONFIRMED_PUBLIC_CODES = new Set(PUBLIC_DELIVERY_COUNTRY_CODES);

const PUBLIC_COUNTRIES = checkoutCountries.filter((country) => CONFIRMED_PUBLIC_CODES.has(country.code));

export function DeliveryCountryExplorer({ initialCountry = "GB" }: { initialCountry?: string }) {
  const [countryCode, setCountryCode] = useState(initialCountry);
  const selectedCountry = PUBLIC_COUNTRIES.find((c) => c.code === countryCode) || PUBLIC_COUNTRIES[0];
  const options = getPublicDeliveryOptionsForCountry(selectedCountry.code);
  const currency = options[0]?.currency || "GBP";
  const thresholdLabel = formatPolicyMoney(getFreeShippingThreshold(currency), currency);

  return (
    <div className="delivery-explorer" data-country={selectedCountry.code}>
      <div className="delivery-explorer-controls">
        <div className="delivery-quick-pills" role="group" aria-label="Popular shipping destinations">
          {QUICK_DESTINATIONS.map((item) => {
            const active = item.code === selectedCountry.code;
            return (
              <button
                key={item.code}
                type="button"
                className={`delivery-quick-tab${active ? " is-active" : ""}`}
                aria-pressed={active}
                onClick={() => setCountryCode(item.code)}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <label className="delivery-country-select-wrap">
          <span>Choose destination country</span>
          <select
            aria-label="Choose destination country"
            value={selectedCountry.code}
            onChange={(event) => setCountryCode(event.target.value)}
          >
            {PUBLIC_COUNTRIES.map((country) => (
              <option key={country.code} value={country.code}>
                {country.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="delivery-explorer-head">
        <div>
          <h3>{selectedCountry.name}</h3>
          <p>
            Checkout currency: <strong>{currency}</strong> · Customers may choose any available service shown below at
            Checkout. {BUSINESS_POLICY.vatAndDutiesStatement}
          </p>
        </div>
      </div>

      <div className="delivery-plan-grid" role="list" aria-label={`Available delivery services for ${selectedCountry.name}`}>
        {options.map((option) => {
          const priceLabel = formatPolicyMoney(option.price, option.currency);
          const isExpress = option.serviceType === "Express delivery";
          return (
            <article className="delivery-plan-card" role="listitem" key={option.id}>
              <div className="delivery-plan-top">
                <div className="delivery-plan-title-wrap">
                  <strong>{option.label}</strong>
                  {option.recommended ? <span className="ship-recommended">Recommended</span> : null}
                </div>
                <span className="delivery-plan-price">{priceLabel}</span>
              </div>
              <div className="delivery-plan-meta">
                <span className={`delivery-service-badge${isExpress ? " is-express" : ""}`}>{option.serviceType}</span>
                <span className="delivery-estimate-pill">Transit: {option.estimate} after dispatch</span>
              </div>
              <p className={`delivery-free-note${option.freeShippingEligible ? " is-eligible" : ""}`}>
                {option.freeShippingEligible
                  ? `Free on eligible orders of ${thresholdLabel}+`
                  : "Does not qualify for free delivery"}
              </p>
            </article>
          );
        })}
      </div>

      <p className="delivery-explorer-note">{BUSINESS_POLICY.otherDestinationsNotice}</p>
    </div>
  );
}
