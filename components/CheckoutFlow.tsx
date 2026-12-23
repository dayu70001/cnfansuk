"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCart } from "@/components/CartProvider";
import CheckoutCountrySelector from "@/components/CheckoutCountrySelector";
import UkPostcodeLookup from "@/components/UkPostcodeLookup";
import { getCartItemPrice, getCartSubtotal, hasValidCartItemSize, type SubmittedCartItem } from "@/lib/cart";
import { checkoutCountries, getCheckoutCountryName } from "@/lib/checkoutCountries";
import { getShoppingCountry, getShoppingCountryCheckoutPrefill } from "@/lib/shoppingCountries";
import { useShoppingPreferences } from "@/lib/shoppingPreferences";
import { useCurrency } from "@/lib/useCurrency";
import { currencySymbols, type CurrencyCode } from "@/lib/currency";
import { formatMoney } from "@/lib/formatMoney";
import {
  cartItemToGoogleAnalyticsItem,
  trackGoogleAnalyticsEvent,
} from "@/lib/googleAnalytics";
import { trackContactWhatsApp, trackInitiateCheckout } from "@/lib/metaPixel";
import {
  getDefaultDeliveryOptionId,
  getDeliveryOption,
  getDeliveryOptionPrice,
  getDeliveryOptionsForCountry,
  getFreeShippingThreshold,
  getVisibleDeliveryOptions,
  getCheckoutCurrency,
  getShippingMethod,
  hasFreeShipping,
  isDeliveryOptionAvailable,
  isSupportedDeliveryCountry,
  type DeliveryOption,
  type DeliveryOptionId,
  type ShippingMethodId,
  type CourierProviderId,
} from "@/lib/shipping";
import type { RawOrderStatus } from "@/lib/orderStatus";
import type { CartItem, CustomerDetails } from "@/lib/types";
import { getOrderAccessTokenStorageKey } from "@/lib/orderAccessTokenKey";
import type { UkAddressResult } from "@/lib/ukPostcodeLookup.mjs";
import { buildPersonalWhatsAppLink } from "@/lib/personalWhatsAppLink";
import {
  ORDER_ADDRESS_FIELD_LABELS,
  ORDER_CONTACT_FIELD_LABELS,
  getOrderAddressFields,
  getOrderContactFields,
  type OrderDisplaySnapshot,
} from "@/lib/orderDisplayFields";

type CheckoutStep = "details" | "delivery" | "payment";

type ContactForm = {
  email: string;
};

type ShippingForm = {
  firstName: string;
  lastName: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  county: string;
  postcode: string;
  countryCode: string;
  countryName: string;
  phone: string;
};

function createEmptyShippingForm(countryCode = ""): ShippingForm {
  return {
    firstName: "",
    lastName: "",
    addressLine1: "",
    addressLine2: "",
    city: "",
    county: "",
    postcode: "",
    countryCode,
    countryName: getCheckoutCountryName(countryCode),
    phone: "",
  };
}

type MapboxAddressProperties = {
  name?: string;
  address_line1?: string;
  address_line2?: string;
  address_level1?: string;
  address_level2?: string;
  postcode?: string;
  country?: string;
  country_code?: string;
  metadata?: { iso_3166_1?: string };
};

const MAPBOX_ACCESS_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN?.trim() || "";
const AddressAutofill = dynamic(
  () => import("@mapbox/search-js-react").then((module) => module.AddressAutofill),
  { ssr: false },
);

const steps: { id: CheckoutStep; label: string }[] = [
  { id: "details", label: "Details" },
  { id: "delivery", label: "Delivery" },
  { id: "payment", label: "Payment" },
];

type CheckoutOrderItem = {
  productId: string;
  productCode: string;
  name: string;
  title: string;
  slug: string;
  productUrl: string;
  image?: string;
  color?: string;
  size: string;
  quantity: number;
  priceGBP: number;
  unitPrice: number;
  lineTotal: number;
  currency: CurrencyCode;
};

type CheckoutOrderCustomer = {
  name: string;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  county: string | null;
  postcode: string;
  countryCode: string;
  countryName: string;
};

type CheckoutOrder = {
  orderNumber: string;
  createdAt?: string | null;
  subtotal: number;
  shippingFee: number;
  finalTotal: number;
  total: number;
  currency: CurrencyCode;
  status: RawOrderStatus;
  orderAccessToken?: string | null;
  items: CheckoutOrderItem[];
  customer: CheckoutOrderCustomer;
  shippingMethodId: DeliveryOptionId;
  shippingMethodLabel: string;
  shippingEstimate: string;
  lastMileCarrier?: string | null;
  eligibilityCurrency?: CurrencyCode;
  eligibilitySubtotal?: number;
  freeShippingApplied?: boolean;
};

type CheckoutQuote = {
  shippingPlanVersion?: 2;
  shippingMethodId: DeliveryOptionId;
  shippingMethodLabel?: string;
  shippingProviderId?: CourierProviderId;
  serviceType?: string;
  subtotal: number;
  shippingFee: number;
  finalTotal: number;
  currency: CurrencyCode;
  eligibilityCurrency: CurrencyCode;
  eligibilitySubtotal: number;
  freeShippingApplied: boolean;
  countryCode: string;
  lastMileCarrier: string | null;
  lineItems: Array<{ productCode: string; size: string; quantity: number; unitPrice: number; lineTotal: number }>;
};

type QuoteState = {
  key: string;
  retry: number;
  status: "loading" | "ready" | "error";
  quote?: CheckoutQuote;
  error?: string;
  code?: string;
};

type PersistedOrder = Omit<CheckoutOrder, "orderAccessToken">;

type PersistedCheckout = {
  sessionId: string;
  step: CheckoutStep;
  maxStep: number;
  cartFingerprint?: string;
  contact?: ContactForm;
  shipping?: ShippingForm;
  shippingMethodId: DeliveryOptionId | null;
  order: Partial<PersistedOrder> | null;
};

const CHECKOUT_STORAGE_KEY = "cnfansuk-checkout-session";

type CheckoutFlowProps = {
  personalWhatsappUrl?: string;
  personalWhatsappNumber?: string;
};

export default function CheckoutFlow({ personalWhatsappUrl, personalWhatsappNumber }: CheckoutFlowProps) {
  const { items, cartRestored, removeSubmittedItems } = useCart();
  const { currency: selectedCurrency, ready: currencyReady } = useCurrency();
  const shoppingPreferences = useShoppingPreferences();
  const router = useRouter();
  const searchParams = useSearchParams();
  const startNewCheckout = searchParams.get("startNew") === "1";
  const [step, setStep] = useState<CheckoutStep>("details");
  const [maxStep, setMaxStep] = useState(0);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [shippingMethodId, setShippingMethodId] = useState<DeliveryOptionId | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [contact, setContact] = useState<ContactForm>({ email: "" });
  const [shipping, setShipping] = useState<ShippingForm>(createEmptyShippingForm);
  const [checkoutSessionId, setCheckoutSessionId] = useState("");
  const [order, setOrder] = useState<CheckoutOrder | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [quoteState, setQuoteState] = useState<QuoteState | null>(null);
  const [quoteRetry, setQuoteRetry] = useState(0);
  const [lastConfirmedPricingQuote, setLastConfirmedPricingQuote] = useState<{ scopeKey: string; quote: CheckoutQuote } | null>(null);
  const submitLock = useRef(false);
  const checkoutInitialized = useRef(false);
  const startIntentHandled = useRef(false);
  const cleanedOrderNumbers = useRef(new Set<string>());
  const scrollTopAfterStepChange = useRef(false);
  const startEntryTopHandled = useRef(false);

  function scrollPageInstantly(top: number) {
    window.scrollTo({ top, left: 0, behavior: "instant" });
  }

  function scrollCheckoutToTop() {
    scrollTopAfterStepChange.current = true;
  }

  useLayoutEffect(() => {
    const shouldPositionFreshEntry = startNewCheckout && !startEntryTopHandled.current;
    if (!shouldPositionFreshEntry && !scrollTopAfterStepChange.current) return;
    if (shouldPositionFreshEntry) startEntryTopHandled.current = true;
    scrollTopAfterStepChange.current = false;
    scrollPageInstantly(0);
  }, [startNewCheckout, step]);

  const checkoutCurrency = getCheckoutCurrency(shipping.countryCode, selectedCurrency);
  const confirmedShoppingCountry = shoppingPreferences.confirmedCountry
    ? getShoppingCountry(shoppingPreferences.countryCode)
    : null;
  const confirmedCheckoutCountry = getShoppingCountryCheckoutPrefill(
    shoppingPreferences.countryCode,
    shoppingPreferences.confirmedCountry,
  )?.code || "";
  const unsupportedShoppingCountryName = confirmedShoppingCountry && !confirmedCheckoutCountry && !shipping.countryCode
    ? confirmedShoppingCountry.name
    : "";
  const deliveryOptions = useMemo(
    () => getDeliveryOptionsForCountry(shipping.countryCode, selectedCurrency),
    [selectedCurrency, shipping.countryCode],
  );
  const defaultDeliveryOptionId = getDefaultDeliveryOptionId(shipping.countryCode);
  const selectedDeliveryOption = (shippingMethodId
    ? getDeliveryOption(shippingMethodId, shipping.countryCode, selectedCurrency)
    : null)
    || (defaultDeliveryOptionId
      ? getDeliveryOption(defaultDeliveryOptionId, shipping.countryCode, selectedCurrency)
      : null)
    || deliveryOptions[0]
    || null;
  const eligibilityCurrency = checkoutCurrency;
  const subtotalInEligibilityCurrency = useMemo(() => getCartSubtotal(items, eligibilityCurrency), [eligibilityCurrency, items]);
  const localSubtotal = useMemo(() => getCartSubtotal(items, checkoutCurrency), [checkoutCurrency, items]);
  const quoteItems = useMemo(() => items.map((item) => ({
    productCode: item.productCode || item.productId,
    size: item.size || "",
    color: item.color || "",
    quantity: item.quantity,
  })), [items]);
  const quoteKey = useMemo(() => JSON.stringify({
    shippingPlanVersion: 2,
    shippingMethodId,
    eligibilityCurrency,
    countryCode: shipping.countryCode,
    items: quoteItems,
  }), [eligibilityCurrency, quoteItems, shipping.countryCode, shippingMethodId]);
  const quoteScopeKey = useMemo(() => JSON.stringify({
    checkoutSessionId,
    eligibilityCurrency,
    countryCode: shipping.countryCode,
    items: quoteItems,
  }), [checkoutSessionId, eligibilityCurrency, quoteItems, shipping.countryCode]);
  const cartFingerprint = useMemo(() => JSON.stringify(
    [...quoteItems].sort((left, right) => (
      `${left.productCode}|${left.size}|${left.color}`.localeCompare(`${right.productCode}|${right.size}|${right.color}`)
    )),
  ), [quoteItems]);
  const cartFingerprintRef = useRef(cartFingerprint);
  const quoteStateMatches = quoteState?.key === quoteKey && quoteState.retry === quoteRetry;
  const hasCompleteSizes = items.length > 0 && items.every(hasValidCartItemSize);
  const activeQuote = quoteStateMatches && quoteState.status === "ready" ? quoteState.quote : undefined;
  const quoteRequestFailed = quoteStateMatches && quoteState.status === "error";
  const quoteError = items.length > 0 && !hasCompleteSizes
    ? "Please select a size for every item before continuing."
    : quoteRequestFailed
      ? quoteErrorForCustomer(quoteState.error, quoteState.code)
      : "";
  const quoteReady = Boolean(activeQuote) && quoteStateMatches && quoteState?.status === "ready";
  const lastQuoteForCurrentCart = lastConfirmedPricingQuote?.scopeKey === quoteScopeKey
    ? lastConfirmedPricingQuote.quote
    : undefined;
  const subtotal = activeQuote?.subtotal ?? lastQuoteForCurrentCart?.subtotal ?? localSubtotal;
  const estimatedShippingPrice = selectedDeliveryOption
    ? (shippingMethodId
      ? getDeliveryOptionPrice(shippingMethodId, subtotalInEligibilityCurrency, eligibilityCurrency, shipping.countryCode)
      : getDeliveryOptionPrice(selectedDeliveryOption.id, subtotalInEligibilityCurrency, eligibilityCurrency, shipping.countryCode)) ?? selectedDeliveryOption.price
    : 0;
  const shippingPrice = activeQuote?.shippingFee ?? estimatedShippingPrice;
  const total = activeQuote?.finalTotal ?? subtotal + shippingPrice;
  const checkoutTracked = useRef(false);

  function sanitizeActiveShipping(savedShipping?: Partial<ShippingForm>): { shipping: ShippingForm; removedUnsupportedCountry: boolean } {
    const merged = { ...(savedShipping ? createEmptyShippingForm() : createEmptyShippingForm(confirmedCheckoutCountry)), ...savedShipping };
    if (merged.countryCode && !isSupportedDeliveryCountry(merged.countryCode)) {
      return {
        shipping: { ...merged, countryCode: "", countryName: "" },
        removedUnsupportedCountry: true,
      };
    }
    return { shipping: merged, removedUnsupportedCountry: false };
  }

  function restoreCheckoutSession(saved: Partial<PersistedCheckout>) {
    if (saved.sessionId) setCheckoutSessionId(saved.sessionId);
    const hasCompletedOrder = hasCompletedOrderSnapshot(saved.order);
    if (saved.step && steps.some((item) => item.id === saved.step)) setStep(saved.step);
    if (typeof saved.maxStep === "number") setMaxStep(Math.min(Math.max(saved.maxStep, 0), 2));
    if (saved.contact?.email !== undefined) setContact({ email: saved.contact.email });
    const sanitized = hasCompletedOrder
      ? {
          shipping: { ...(saved.shipping ? createEmptyShippingForm() : createEmptyShippingForm(confirmedCheckoutCountry)), ...saved.shipping },
          removedUnsupportedCountry: false,
        }
      : sanitizeActiveShipping(saved.shipping);
    const restoredShipping = sanitized.shipping;
    if (saved.shipping) setShipping((current) => ({ ...current, ...restoredShipping }));
    else setShipping(restoredShipping);
    const restoredMethod = saved.shippingMethodId && isDeliveryOptionAvailable(saved.shippingMethodId, restoredShipping.countryCode)
      ? saved.shippingMethodId
      : getDefaultDeliveryOptionId(restoredShipping.countryCode);
    setShippingMethodId(restoredMethod);
    if (hasCompletedOrderSnapshot(saved.order)) {
      const orderAccessToken = window.sessionStorage.getItem(getOrderAccessTokenStorageKey(saved.order.orderNumber));
      setOrder({ ...saved.order, orderAccessToken });
      setStep("payment");
      setMaxStep(2);
    } else if (sanitized.removedUnsupportedCountry) {
      setStep("details");
      setMaxStep(0);
      setSubmitError("Your previously selected country is not currently available in online checkout. Please select a supported delivery country.");
    } else if (saved.step === "payment" || saved.order?.orderNumber) {
      // Older saved sessions may have an order summary without the receipt
      // snapshot. Revisit Delivery; the same session can safely retrieve its
      // matching stored order when the customer confirms again.
      setStep("delivery");
      setMaxStep(1);
    } else if (typeof saved.maxStep === "number") {
      setMaxStep(Math.min(Math.max(saved.maxStep, 0), 1));
    }
  }

  useEffect(() => {
    cartFingerprintRef.current = cartFingerprint;
  }, [cartFingerprint]);

  useEffect(() => {
    if (!cartRestored || !currencyReady) return;
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      if (!startNewCheckout) {
        startIntentHandled.current = false;
        if (checkoutInitialized.current) return;
      } else if (startIntentHandled.current) {
        return;
      } else {
        startIntentHandled.current = true;
      }

      let saved: Partial<PersistedCheckout> = {};
      try {
        const raw = window.sessionStorage.getItem(CHECKOUT_STORAGE_KEY);
        if (raw) saved = JSON.parse(raw) as Partial<PersistedCheckout>;
      } catch {
        // Session storage can be unavailable in privacy modes; checkout still works in-memory.
      }

      const hasCompletedOrder = hasCompletedOrderSnapshot(saved.order);
      const currentCartFingerprint = cartFingerprintRef.current;
      const cartChangedSinceSaved = Boolean(saved.cartFingerprint && saved.cartFingerprint !== currentCartFingerprint);
      const startFreshSession = startNewCheckout && (hasCompletedOrder || cartChangedSinceSaved);

      if (startFreshSession) {
        const nextSessionId = createCheckoutSessionId(saved.sessionId);
        const nextContact = hasCompletedOrder
          ? { email: "" }
          : saved.contact?.email !== undefined
            ? { email: saved.contact.email }
            : contact;
        const nextShipping = hasCompletedOrder
          ? createEmptyShippingForm(confirmedCheckoutCountry)
          : saved.shipping ?? (shipping.countryCode ? shipping : createEmptyShippingForm(confirmedCheckoutCountry));
        const safeNextShipping = nextShipping.countryCode && !isSupportedDeliveryCountry(nextShipping.countryCode)
          ? { ...nextShipping, countryCode: "", countryName: "" }
          : nextShipping;
        const nextMethodId = saved.shippingMethodId && isDeliveryOptionAvailable(saved.shippingMethodId, safeNextShipping.countryCode)
          ? saved.shippingMethodId
          : getDefaultDeliveryOptionId(safeNextShipping.countryCode);
        const freshSession: PersistedCheckout = {
          sessionId: nextSessionId,
          step: "details",
          maxStep: 0,
          contact: nextContact,
          shipping: safeNextShipping,
          shippingMethodId: nextMethodId,
          cartFingerprint: currentCartFingerprint,
          order: null,
        };
        try {
          window.sessionStorage.setItem(CHECKOUT_STORAGE_KEY, JSON.stringify(freshSession));
        } catch {
          // Keep the new checkout usable in-memory if browser storage is blocked.
        }
        setCheckoutSessionId(nextSessionId);
        setContact(nextContact);
        setShipping(safeNextShipping);
        setShippingMethodId(nextMethodId);
        setOrder(null);
        setStep("details");
        setMaxStep(0);
        setQuoteState(null);
        setQuoteRetry(0);
        setSubmitError("");
        setErrors({});
        submitLock.current = false;
      } else if (!checkoutInitialized.current) {
        restoreCheckoutSession(saved);
        setCheckoutSessionId((current) => current || saved.sessionId || createCheckoutSessionId());
      }

      checkoutInitialized.current = true;
      setHydrated(true);
      if (startNewCheckout) router.replace("/checkout", { scroll: false });
    });
    return () => {
      active = false;
    };
  }, [cartRestored, contact, confirmedCheckoutCountry, currencyReady, router, shipping, startNewCheckout]);

  function handleShippingChange(nextShipping: ShippingForm) {
    const previousCountryCode = shipping.countryCode.toUpperCase();
    const nextCountryCode = nextShipping.countryCode.toUpperCase();
    if (previousCountryCode && previousCountryCode !== nextCountryCode) {
      setShippingMethodId(getDefaultDeliveryOptionId(nextCountryCode));
      setQuoteState(null);
      setLastConfirmedPricingQuote(null);
      setSubmitError("");
    } else if (!shippingMethodId || !isDeliveryOptionAvailable(shippingMethodId, nextCountryCode)) {
      setShippingMethodId(getDefaultDeliveryOptionId(nextCountryCode));
      setQuoteState(null);
      setLastConfirmedPricingQuote(null);
    }
    setShipping(nextShipping);
  }

  useEffect(() => {
    if (!hydrated || !cartRestored || !currencyReady || step !== "delivery" || order || items.length === 0) return;
    if (!shippingMethodId || !isDeliveryOptionAvailable(shippingMethodId, shipping.countryCode)) return;
    if (!hasCompleteSizes) return;

    const controller = new AbortController();
    let active = true;
    void fetch("/api/orders/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ shippingPlanVersion: 2, items: quoteItems, shippingMethodId, eligibilityCurrency, countryCode: shipping.countryCode }),
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = await response.json().catch(() => ({})) as { quote?: CheckoutQuote; error?: string; code?: string };
        if (!active || controller.signal.aborted) return;
        if (!response.ok || !result.quote) {
          const failure = new Error(result.error || "Unable to verify the current order total.") as Error & { code?: string };
          failure.code = result.code;
          throw failure;
        }
        if (!isCheckoutQuote(result.quote)
          || result.quote.shippingPlanVersion !== 2
          || result.quote.shippingMethodId !== shippingMethodId
          || result.quote.countryCode !== shipping.countryCode
          || result.quote.currency !== eligibilityCurrency) {
          throw new Error("Unable to verify the current order total.");
        }
        setLastConfirmedPricingQuote({ scopeKey: quoteScopeKey, quote: result.quote });
        setQuoteState({ key: quoteKey, retry: quoteRetry, status: "ready", quote: result.quote });
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        const failure = error instanceof Error ? error as Error & { code?: string } : undefined;
        setQuoteState({
          key: quoteKey,
          retry: quoteRetry,
          status: "error",
          error: failure?.message || "Unable to verify the current order total.",
          code: failure?.code,
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [cartRestored, currencyReady, eligibilityCurrency, hasCompleteSizes, hydrated, items, order, quoteItems, quoteKey, quoteRetry, quoteScopeKey, shipping.countryCode, shippingMethodId, step]);

  useEffect(() => {
    if (!hydrated || !checkoutSessionId) return;
    const persistedOrder = order
      ? Object.fromEntries(Object.entries(order).filter(([key]) => key !== "orderAccessToken")) as Omit<CheckoutOrder, "orderAccessToken">
      : null;
    const saved: PersistedCheckout = {
      sessionId: checkoutSessionId,
      step,
      maxStep,
      contact,
      shipping,
      shippingMethodId,
      cartFingerprint,
      order: persistedOrder,
    };
    try {
      window.sessionStorage.setItem(CHECKOUT_STORAGE_KEY, JSON.stringify(saved));
    } catch {
      // Keep the in-memory checkout usable if browser storage is blocked.
    }
  }, [cartFingerprint, checkoutSessionId, contact, hydrated, maxStep, order, shipping, shippingMethodId, step]);

  useEffect(() => {
    if (checkoutTracked.current || items.length === 0) return;
    checkoutTracked.current = true;
    trackGoogleAnalyticsEvent("begin_checkout", {
      currency: checkoutCurrency,
      value: localSubtotal,
      items: items.map((item) => cartItemToGoogleAnalyticsItem(item, getCartItemPrice(item, checkoutCurrency))),
    });
  }, [checkoutCurrency, items, localSubtotal]);

  function validateDetails() {
    const nextErrors: Record<string, string> = {};
    const email = contact.email.trim();
    if (!email) {
      nextErrors.email = "Email is required.";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      nextErrors.email = "Enter a valid email address.";
    }
    const requiredFields: (keyof ShippingForm)[] = [
      "firstName",
      "lastName",
      "addressLine1",
      "city",
      "postcode",
      "countryCode",
      "phone",
    ];
    requiredFields.forEach((field) => {
      if (!shipping[field].trim()) {
        nextErrors[field] = "This field is required.";
      }
    });
    if (shipping.countryCode.trim() && !isSupportedDeliveryCountry(shipping.countryCode)) {
      nextErrors.countryCode = "Delivery to this country is not currently available in online checkout. Please select a supported delivery country.";
    }
    const maxLengths: Partial<Record<keyof ShippingForm, number>> = {
      addressLine1: 200,
      addressLine2: 200,
      city: 100,
      county: 100,
      postcode: 30,
    };
    for (const [field, maxLength] of Object.entries(maxLengths) as Array<[keyof ShippingForm, number]>) {
      if (shipping[field].length > maxLength) nextErrors[field] = `Use ${maxLength} characters or fewer.`;
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  }

  function continueToDelivery() {
    if (items.length === 0) {
      setSubmitError("Your cart is empty. Add items before continuing to checkout.");
      return;
    }
    if (items.some((item) => !hasValidCartItemSize(item))) {
      setSubmitError("Please select a size for every item in your cart before continuing.");
      return;
    }
    if (!validateDetails()) return;
    setSubmitError("");
    trackInitiateCheckout({
      source_page: "checkout",
      placement: "continue_to_delivery",
      button_label: "Continue to delivery",
      currency: checkoutCurrency,
      value: localSubtotal,
    });
    setQuoteState({ key: quoteKey, retry: quoteRetry, status: "loading" });
    setStep("delivery");
    scrollCheckoutToTop();
    setMaxStep(1);
    setErrors({});
  }

  async function confirmOrder() {
    if (submitLock.current || creatingOrder || order || !checkoutSessionId) return;
    if (!quoteReady || !activeQuote) return;
    if (items.length === 0 || items.some((item) => !hasValidCartItemSize(item))) {
      setSubmitError("Please select a size for every item in your cart before confirming your order.");
      return;
    }
    if (!validateDetails()) {
      setStep("details");
      scrollCheckoutToTop();
      setMaxStep(0);
      setSubmitError("Please complete your contact and delivery details before confirming your order.");
      return;
    }
    submitLock.current = true;
    setCreatingOrder(true);
    setSubmitError("");
    const submittedCartSnapshot: SubmittedCartItem[] = items.map((item) => ({
      cartLineId: item.cartLineId,
      productId: item.productId,
      productCode: item.productCode,
      color: item.color,
      size: item.size,
      quantity: item.quantity,
    }));
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkoutSessionId,
          customer: buildCustomerPayload(shipping, contact),
          items: items.map((item) => ({
            productCode: item.productCode || item.productId,
            title: item.title || item.name,
            slug: item.slug,
            productUrl: item.productUrl || `/product/${item.slug}`,
            image: item.image,
            color: item.color,
            size: item.size,
            quantity: item.quantity,
            price: getCartItemPrice(item, checkoutCurrency),
            currency: checkoutCurrency,
          })),
          shippingMethodId,
          shippingPlanVersion: 2,
          eligibilityCurrency,
          currency: checkoutCurrency,
          expectedQuote: activeQuote,
        }),
      });
      const result = await response.json().catch(() => ({})) as {
        order?: CheckoutOrder;
        error?: string;
        code?: string;
        quote?: unknown;
      };
      if (response.status === 409 && isCheckoutQuote(result.quote)) {
        setLastConfirmedPricingQuote({ scopeKey: quoteScopeKey, quote: result.quote });
        setQuoteState({ key: quoteKey, retry: quoteRetry, status: "ready", quote: result.quote });
        setSubmitError("Your order total has changed. Please review the updated amount before confirming.");
        return;
      }
      if (!response.ok || !result.order?.orderNumber || !result.order.items?.length || !result.order.customer) {
        setSubmitError(result.error || "We couldn't create your order. Please try again.");
        return;
      }
      if (result.order.orderAccessToken) {
        try {
          window.sessionStorage.setItem(getOrderAccessTokenStorageKey(result.order.orderNumber), result.order.orderAccessToken);
        } catch {
          // Keep the order visible in memory if browser storage is blocked.
        }
      }
      setOrder({ ...result.order, eligibilityCurrency });
      if (!cleanedOrderNumbers.current.has(result.order.orderNumber)) {
        cleanedOrderNumbers.current.add(result.order.orderNumber);
        removeSubmittedItems(submittedCartSnapshot);
      }
      trackGoogleAnalyticsEvent("add_shipping_info", {
        currency: result.order.currency,
        value: result.order.total,
        shipping_tier: selectedDeliveryOption?.label || getShippingMethod(shippingMethodId as ShippingMethodId).label,
        items: items.map((item) => cartItemToGoogleAnalyticsItem(item, getCartItemPrice(item, result.order!.currency))),
      });
      setMaxStep(2);
      setStep("payment");
      scrollCheckoutToTop();
      setErrors({});
    } catch {
      setSubmitError("We couldn't reach the order service. Please check your connection and try again.");
    } finally {
      submitLock.current = false;
      setCreatingOrder(false);
    }
  }

  function goToCompleted(nextStep: CheckoutStep) {
    if (order || nextStep === step) return;
    const nextIndex = steps.findIndex((item) => item.id === nextStep);
    if (nextIndex <= maxStep) {
      setSubmitError("");
      setStep(nextStep);
      scrollCheckoutToTop();
      setErrors({});
    }
  }

  const orderItems = order?.items ?? items;
  const whatsappMessage = order
    ? `Hi CNFans UK, please confirm my order #${order.orderNumber}`
    : "";
  const whatsappHref = buildPersonalWhatsAppLink(
    { personalWhatsappUrl, personalWhatsappNumber },
    whatsappMessage,
  );
  const summaryItems = orderItems;
  const summarySubtotal = order ? order.subtotal : subtotal;
  const summaryShippingPrice = order ? order.shippingFee : shippingPrice;
  const summaryTotal = order ? order.finalTotal : total;
  const summaryLineTotals = order
    ? order.items.map((item) => item.lineTotal)
    : (activeQuote ?? lastQuoteForCurrentCart)?.lineItems.map((line) => line.lineTotal);
  const summaryCurrency = order?.currency ?? checkoutCurrency;
  const summaryEligibilityCurrency = order?.eligibilityCurrency ?? summaryCurrency;
  const summaryEligibilitySubtotal = order?.eligibilitySubtotal
    ?? activeQuote?.eligibilitySubtotal
    ?? subtotalInEligibilityCurrency;
  const summaryFreeShippingApplied = order
    ? order.freeShippingApplied ?? (order.shippingFee === 0 && order.shippingMethodId !== "fedex-priority")
    : (activeQuote ?? lastQuoteForCurrentCart)?.freeShippingApplied;

  if (!hydrated || !cartRestored || !currencyReady) {
    return (
      <section className="checkout checkout-flow wrap" aria-busy="true">
        <div className="page-heading checkout-heading"><p className="eyebrow">Checkout</p></div>
        <p className="checkout-loading" role="status">Loading your cart…</p>
      </section>
    );
  }

  if (items.length === 0 && !order) {
    return (
      <section className="checkout checkout-flow wrap">
        <div className="page-heading checkout-heading"><p className="eyebrow">Checkout</p></div>
        <div className="checkout-empty">
          <h1>Your cart is empty</h1>
          <p>Add some items to your cart before proceeding to checkout.</p>
          <Link className="btn btn-solid" href="/category/new-in" prefetch={false}>Continue Shopping</Link>
        </div>
      </section>
    );
  }

  return (
    <section className={`checkout checkout-flow wrap${step === "payment" ? " checkout-order-received" : ""}`}>
      <div className="page-heading checkout-heading">
        <p className="eyebrow">Checkout</p>
      </div>

      <StepIndicator currentStep={step} maxStep={maxStep} onSelect={goToCompleted} locked={Boolean(order)} />

      <MobileSummary
        items={summaryItems}
        subtotal={summarySubtotal}
        shippingPrice={summaryShippingPrice}
        total={summaryTotal}
        open={summaryOpen}
        onToggle={() => setSummaryOpen(!summaryOpen)}
        eligibilityCurrency={summaryEligibilityCurrency}
        currency={summaryCurrency}
        eligibilitySubtotal={summaryEligibilitySubtotal}
        lineTotals={summaryLineTotals}
        freeShippingApplied={summaryFreeShippingApplied}
      />

      <div className="checkout-layout">
        <div className="checkout-panel">
          <div hidden={step !== "details"}>
            <DetailsStep
              contact={contact}
              shipping={shipping}
              errors={errors}
              submitError={submitError}
              unsupportedShoppingCountryName={unsupportedShoppingCountryName}
              onContactChange={setContact}
              onChange={handleShippingChange}
              onContinue={continueToDelivery}
            />
          </div>

          {step === "delivery" ? (
            <DeliveryStep
              key={shipping.countryCode}
              shippingPrice={shippingPrice}
              eligibilityCurrency={eligibilityCurrency}
              currency={checkoutCurrency}
              browsingCurrency={selectedCurrency}
              countryCode={shipping.countryCode}
              eligibilitySubtotal={activeQuote?.eligibilitySubtotal ?? subtotalInEligibilityCurrency}
              options={deliveryOptions}
              selectedMethodId={shippingMethodId}
              quoteError={quoteError}
              quoteReady={quoteReady}
              canRetryQuote={quoteRequestFailed}
              onRetryQuote={() => {
                setSubmitError("");
                setQuoteRetry((current) => current + 1);
              }}
              onSelect={(methodId) => {
                setShippingMethodId(methodId);
                setQuoteState(null);
                setSubmitError("");
              }}
              onBack={() => {
                setSubmitError("");
                setStep("details");
                scrollCheckoutToTop();
              }}
              onConfirm={() => void confirmOrder()}
              submitting={creatingOrder}
              submitError={submitError}
            />
          ) : null}

          {step === "payment" ? (
            order ? (
              <PaymentStep
                order={order}
                whatsappHref={whatsappHref}
                onWhatsAppClick={() => {
                  trackContactWhatsApp({
                    source_page: "checkout",
                    placement: "payment_step",
                    button_label: "Contact on WhatsApp",
                    num_items: orderItems.length,
                    value: order.finalTotal,
                    currency: order.currency,
                  });
                  recordWhatsAppOrderClick(order);
                }}
              />
            ) : (
              <div className="checkout-step-panel">
                <p className="checkout-submit-error" role="alert">Your order has not been created yet. Return to Delivery and confirm your order.</p>
                <button className="checkout-back" type="button" onClick={() => {
                  setStep("delivery");
                  scrollCheckoutToTop();
                }}>Back to Delivery</button>
              </div>
            )
          ) : null}
        </div>

        <aside className="checkout-summary checkout-summary-desktop" aria-label="Order summary">
          <OrderSummary
            items={summaryItems}
            subtotal={summarySubtotal}
            shippingPrice={summaryShippingPrice}
            total={summaryTotal}
            eligibilityCurrency={summaryEligibilityCurrency}
            currency={summaryCurrency}
            eligibilitySubtotal={summaryEligibilitySubtotal}
            lineTotals={summaryLineTotals}
            freeShippingApplied={summaryFreeShippingApplied}
          />
        </aside>
      </div>
    </section>
  );
}

function StepIndicator({
  currentStep,
  maxStep,
  onSelect,
  locked,
}: {
  currentStep: CheckoutStep;
  maxStep: number;
  onSelect: (step: CheckoutStep) => void;
  locked: boolean;
}) {
  const currentIndex = steps.findIndex((item) => item.id === currentStep);

  return (
    <nav className="checkout-steps" aria-label="Checkout steps">
      {steps.map((item, index) => {
        const available = index <= maxStep;
        const className = [
          "checkout-step",
          index === currentIndex ? "active" : "",
          index < currentIndex || index <= maxStep ? "complete" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <button
            className={className}
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            disabled={!available || locked}
            aria-current={index === currentIndex ? "step" : undefined}
          >
            <span>{index + 1}</span>
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}

function DetailsStep({
  contact,
  shipping,
  errors,
  submitError,
  unsupportedShoppingCountryName,
  onContactChange,
  onChange,
  onContinue,
}: {
  contact: ContactForm;
  shipping: ShippingForm;
  errors: Record<string, string>;
  submitError: string;
  unsupportedShoppingCountryName: string;
  onContactChange: (value: ContactForm) => void;
  onChange: (value: ShippingForm) => void;
  onContinue: () => void;
}) {
  const [addressQuery, setAddressQuery] = useState("");
  const [autofillUnavailable, setAutofillUnavailable] = useState(false);

  function update(field: keyof ShippingForm, value: string) {
    onChange({ ...shipping, [field]: value });
  }

  function handleAddressRetrieve(response: { features?: Array<{ properties?: MapboxAddressProperties }> }) {
    const properties = response.features?.[0]?.properties;
    if (!properties) return;

    const countryCode = (properties.country_code || properties.metadata?.iso_3166_1 || shipping.countryCode).toUpperCase();
    if (countryCode !== shipping.countryCode.toUpperCase() || !checkoutCountries.some((country) => country.code === countryCode)) {
      setAddressQuery("");
      setAutofillUnavailable(true);
      return;
    }
    const countryName = properties.country || countryNameForCode(countryCode) || shipping.countryName;

    onChange({
      ...shipping,
      addressLine1: properties.address_line1 || properties.name || "",
      addressLine2: properties.address_line2 || "",
      city: properties.address_level2 || "",
      county: properties.address_level1 || "",
      postcode: properties.postcode || "",
      countryCode,
      countryName,
    });
    setAddressQuery("");
    setAutofillUnavailable(false);
  }

  function updateCountry(countryCode: string) {
    setAddressQuery("");
    setAutofillUnavailable(false);
    onChange({
      ...shipping,
      addressLine1: "",
      addressLine2: "",
      city: "",
      county: "",
      postcode: "",
      countryCode,
      countryName: countryNameForCode(countryCode) || shipping.countryName,
    });
  }

  function selectUkAddress(address: UkAddressResult) {
    onChange({
      ...shipping,
      addressLine1: address.line1,
      addressLine2: address.line2,
      city: address.city,
      county: address.county,
      postcode: address.postcode,
      countryCode: "GB",
      countryName: countryNameForCode("GB") || "United Kingdom",
    });
    setAddressQuery("");
    setAutofillUnavailable(false);
    requestAnimationFrame(() => document.getElementById("checkout-address-line-1")?.focus({ preventScroll: true }));
  }

  return (
    <form
      className="checkout-step-panel checkout-details-step-panel"
      onSubmit={(event) => {
        event.preventDefault();
        onContinue();
      }}
    >
      <div className="checkout-step-intro">
        <h2>Contact &amp; delivery details</h2>
        <p className="checkout-submit-note">Enter your contact and delivery details, then choose a delivery method.</p>
        {unsupportedShoppingCountryName ? (
          <p className="checkout-shipping-availability" role="status">
            {unsupportedShoppingCountryName} is not currently available in online checkout. Please contact us to confirm delivery availability in your country, or choose a supported delivery country below.
          </p>
        ) : null}
      </div>
      {submitError ? <p className="checkout-submit-error" role="alert">{submitError}</p> : null}
      <div className={errors.email ? "field error" : "field"}>
        <label htmlFor="checkout-email">Email *</label>
        <input
          id="checkout-email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          value={contact.email}
          onChange={(event) => onContactChange({ email: event.target.value })}
          aria-invalid={errors.email ? "true" : "false"}
        />
        {errors.email ? <span className="err-msg">{errors.email}</span> : null}
      </div>
      <div className="field-row">
        <CheckoutInput label="First name" required autoComplete="given-name" value={shipping.firstName} error={errors.firstName} onChange={(value) => update("firstName", value)} />
        <CheckoutInput label="Last name" required autoComplete="family-name" value={shipping.lastName} error={errors.lastName} onChange={(value) => update("lastName", value)} />
      </div>
      <div className={errors.countryCode ? "field error" : "field"}>
        <label htmlFor="checkout-country">Country</label>
        <CheckoutCountrySelector
          value={shipping.countryCode}
          invalid={Boolean(errors.countryCode)}
          onChange={updateCountry}
        />
        {errors.countryCode ? <span className="err-msg">{errors.countryCode}</span> : null}
      </div>
      {shipping.countryCode.toUpperCase() === "GB" ? (
        <UkPostcodeLookup
          postcode={shipping.postcode}
          error={errors.postcode}
          onPostcodeChange={(value) => update("postcode", value)}
          onAddressSelect={selectUkAddress}
          onManualEntry={() => document.getElementById("checkout-address-line-1")?.focus({ preventScroll: true })}
        />
      ) : (
        <div className="checkout-address-autofill">
          <div className="field">
            <label htmlFor="checkout-address-search">Find your address</label>
            {MAPBOX_ACCESS_TOKEN ? (
              <AddressAutofill
                accessToken={MAPBOX_ACCESS_TOKEN}
                options={{ language: "en", limit: 5, country: shipping.countryCode.toLowerCase() }}
                onRetrieve={handleAddressRetrieve}
                onSuggestError={() => setAutofillUnavailable(true)}
              >
                <input
                  id="checkout-address-search"
                  autoComplete="address-line1"
                  placeholder="Search address"
                  value={addressQuery}
                  onChange={(event) => {
                    setAddressQuery(event.target.value);
                    setAutofillUnavailable(false);
                  }}
                />
              </AddressAutofill>
            ) : (
              <span id="checkout-address-search-hint" className="checkout-address-unavailable" role="status">
                Address lookup is not configured in this local preview. Enter your address manually below.
              </span>
            )}
            {MAPBOX_ACCESS_TOKEN && autofillUnavailable ? (
              <span id="checkout-address-search-hint" className="checkout-address-unavailable" role="status">
                Address suggestions are unavailable. Enter the address manually below.
              </span>
            ) : null}
          </div>
        </div>
      )}
      <CheckoutInput
        label="Address line 1"
        required
        autoComplete="address-line1"
        value={shipping.addressLine1}
        error={errors.addressLine1}
        onChange={(value) => update("addressLine1", value)}
      />
      <CheckoutInput
        label="Address line 2 (optional)"
        autoComplete="address-line2"
        value={shipping.addressLine2}
        error={errors.addressLine2}
        onChange={(value) => update("addressLine2", value)}
      />
      <div className="field-row">
        <CheckoutInput label={shipping.countryCode.toUpperCase() === "GB" ? "Town / City" : "City"} required autoComplete="address-level2" value={shipping.city} error={errors.city} onChange={(value) => update("city", value)} />
        <CheckoutInput label={shipping.countryCode.toUpperCase() === "GB" ? "County (optional)" : "County / State"} autoComplete="address-level1" value={shipping.county} error={errors.county} onChange={(value) => update("county", value)} />
      </div>
      {shipping.countryCode.toUpperCase() === "GB" ? null : (
        <CheckoutInput label="Postcode" required autoComplete="postal-code" value={shipping.postcode} error={errors.postcode} onChange={(value) => update("postcode", value)} />
      )}
      <CheckoutInput label="Phone" required type="tel" autoComplete="tel" inputMode="tel" value={shipping.phone} error={errors.phone} onChange={(value) => update("phone", value)} />
      <div className="checkout-actions end">
        <button className="btn btn-solid" type="submit">
          Continue to Delivery
        </button>
      </div>
    </form>
  );
}

function DeliveryStep({
  shippingPrice,
  eligibilityCurrency,
  currency,
  browsingCurrency,
  countryCode,
  eligibilitySubtotal,
  options,
  selectedMethodId,
  quoteError,
  quoteReady,
  canRetryQuote,
  onRetryQuote,
  onSelect,
  onBack,
  onConfirm,
  submitting,
  submitError,
}: {
  shippingPrice: number;
  eligibilityCurrency: CurrencyCode;
  currency: CurrencyCode;
  browsingCurrency: CurrencyCode;
  countryCode: string;
  eligibilitySubtotal: number;
  options: DeliveryOption[];
  selectedMethodId: DeliveryOptionId | null;
  quoteError: string;
  quoteReady: boolean;
  canRetryQuote: boolean;
  onRetryQuote: () => void;
  onSelect: (methodId: DeliveryOptionId) => void;
  onBack: () => void;
  onConfirm: () => void;
  submitting: boolean;
  submitError: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const visibleOptions = getVisibleDeliveryOptions(options, selectedMethodId || "", expanded);
  const freeStandardDeliveryAvailable = hasFreeShipping(eligibilitySubtotal, eligibilityCurrency);
  return (
    <div className="checkout-step-panel checkout-delivery-step-panel">
      <h2>Choose your delivery</h2>
      <p className="checkout-delivery-recommendation">We&apos;ve recommended a delivery service based on your shipping address.</p>
      {visibleOptions.length === 0 ? (
        <p className="checkout-submit-error" role="alert">
          Delivery to this country is not currently available in online checkout. Please return to Details and select a supported delivery country.
        </p>
      ) : (
      <div className="ship-options">
        {visibleOptions.map((option) => {
          const optionPrice = option.id === selectedMethodId && quoteReady
            ? shippingPrice
            : getDeliveryOptionPrice(option.id, eligibilitySubtotal, eligibilityCurrency, countryCode) ?? option.price;
          return (
          <label className={option.id === selectedMethodId ? "ship-option selected" : "ship-option"} key={option.id}>
            <input
              type="radio"
              name="shippingMethod"
              value={option.id}
              checked={option.id === selectedMethodId}
              onChange={() => onSelect(option.id)}
            />
            <span className="ship-option-copy">
              <strong>
                {option.label}
                {option.recommended ? <span className="ship-recommended">Recommended</span> : null}
              </strong>
              <small>{option.serviceType}</small>
            </span>
            <strong aria-live={option.id === selectedMethodId ? "polite" : undefined}>
              {formatDeliveryPrice(optionPrice, currency)}
            </strong>
          </label>
          );
        })}
      </div>
      )}
      {options.length > 3 ? (
        <button type="button" className="checkout-delivery-options-toggle" onClick={() => setExpanded((value) => !value)}>
          {expanded ? "View fewer delivery options" : "View more delivery options"}
        </button>
      ) : null}
      {quoteError ? (
        <div className="checkout-quote-error" role="alert">
          <span>{quoteError}</span>
          {canRetryQuote ? <button type="button" onClick={onRetryQuote}>Try again</button> : null}
        </div>
      ) : null}
      <div className="checkout-delivery-policy" aria-live="polite">
        <p>All prices are shown in {currency}.</p>
        {browsingCurrency !== currency && countryCode ? (
          <p className="checkout-currency-note">Orders delivered to {getCheckoutCountryName(countryCode)} are charged in {currency}.</p>
        ) : null}
        {freeStandardDeliveryAvailable ? (
          <p className="checkout-free-standard-note"><span aria-hidden="true">✓</span> Your order qualifies for free standard delivery.</p>
        ) : (
          <p>Free standard delivery on orders of {currencyThresholdLabel(eligibilityCurrency)} or more.</p>
        )}
      </div>
      <div className="checkout-actions">
        <button className="checkout-back" type="button" onClick={onBack}>
          Back to Details
        </button>
        <div className="checkout-confirm-action">
          {submitError ? <p className="checkout-submit-error" role="alert">{submitError}</p> : null}
          <button className="btn btn-solid" type="button" onClick={onConfirm} disabled={submitting || !quoteReady}>
            {submitting ? "Placing Order..." : "Confirm Order"}
          </button>
        </div>
      </div>
    </div>
  );
}

function PaymentStep({
  order,
  whatsappHref,
  onWhatsAppClick,
}: {
  order: CheckoutOrder;
  whatsappHref: string | null;
  onWhatsAppClick: () => void;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const displaySnapshot: OrderDisplaySnapshot = {
    customerName: order.customer.name,
    email: order.customer.email,
    phone: order.customer.phone,
    addressLine1: order.customer.addressLine1,
    addressLine2: order.customer.addressLine2,
    city: order.customer.city,
    county: order.customer.county,
    postcode: order.customer.postcode,
    countryName: order.customer.countryName,
  };
  return (
    <div className="checkout-step-panel checkout-payment-step-panel">
      <div className="checkout-received-heading-row">
        <h2>Order Received</h2>
        <button
          className="checkout-received-details-toggle"
          type="button"
          aria-expanded={detailsOpen}
          aria-controls="checkout-order-details-content"
          onClick={() => setDetailsOpen((open) => !open)}
        >
          {detailsOpen ? "Hide details" : "View details"}
        </button>
      </div>
      <div
        className="checkout-order-details-content"
        id="checkout-order-details-content"
        hidden={!detailsOpen}
      >
        <section className="checkout-order-detail-section">
          <h4>Order Information</h4>
          <OrderDetailFields rows={[
            { label: "Order number", value: `#${order.orderNumber}` },
            { label: "Order date", value: formatReceiptDate(order.createdAt) },
            { label: "Payment status", value: "Awaiting Payment" },
          ]} />
        </section>
        <section className="checkout-order-detail-section">
          <h4>Items Ordered</h4>
          <div className="checkout-order-details-items">
            {order.items.map((item, index) => <ReceiptOrderItem key={`${item.productCode}-${item.size}-${item.color || ""}-${index}`} item={item} />)}
          </div>
        </section>
        <section className="checkout-order-detail-section">
          <h4>Delivery Address</h4>
          <OrderDetailFields rows={getOrderAddressFields(displaySnapshot).map((row) => ({ label: ORDER_ADDRESS_FIELD_LABELS[row.key], value: row.value }))} />
        </section>
        <section className="checkout-order-detail-section">
          <h4>Contact Information</h4>
          <OrderDetailFields rows={getOrderContactFields(displaySnapshot).filter((row) => row.key !== "name").map((row) => ({ label: ORDER_CONTACT_FIELD_LABELS[row.key], value: row.value }))} />
        </section>
        <section className="checkout-order-detail-section">
          <h4>Delivery Method</h4>
          <OrderDetailFields rows={[
            { label: "Service", value: [order.shippingMethodLabel, order.shippingEstimate].filter(Boolean).join(" · ") },
            ...(order.lastMileCarrier ? [{ label: "Last-mile carrier", value: order.lastMileCarrier }] : []),
            { label: "Delivery fee", value: formatMoney(order.shippingFee, order.currency) },
          ]} />
        </section>
        <section className="checkout-order-detail-section">
          <h4>Order Summary</h4>
          <dl className="checkout-order-detail-totals">
            <div>
              <dt>Items subtotal</dt>
              <dd>{formatMoney(order.subtotal, order.currency)}</dd>
            </div>
            <div>
              <dt>Delivery</dt>
              <dd>{formatMoney(order.shippingFee, order.currency)}</dd>
            </div>
            <div className="checkout-order-detail-total">
              <dt>Order total</dt>
              <dd>{formatMoney(order.finalTotal, order.currency)}</dd>
            </div>
          </dl>
        </section>
      </div>
      <p className="checkout-submit-note">Thank you. Your order has been received.</p>
      <div className="checkout-receipt-details">
        <div className="checkout-received-card">
          <div><span>Order</span><strong>#{order.orderNumber}</strong></div>
          <div><span>TOTAL</span><strong>{formatMoney(order.finalTotal, order.currency)}</strong></div>
          <div><span>Status</span><strong>Awaiting Payment</strong></div>
        </div>
      </div>
      <div className="checkout-payment-copy">
        <section className="checkout-payment-info" aria-labelledby="checkout-payment-info-heading">
          <h3 id="checkout-payment-info-heading">Confirm Your Size Before Payment</h3>
          <p>To help ensure the best fit, please contact our customer service team via WhatsApp before making payment.</p>
          <p>We&apos;ll compare your measurements with your selected sizes and help you confirm the most suitable fit. Once confirmed, you can complete your payment by <strong>bank transfer or PayPal.</strong></p>
        </section>
        <p className="checkout-payment-note">No payment has been taken yet.</p>
      </div>
      <div className="checkout-actions checkout-received-actions">
        {whatsappHref ? (
          <a className="btn btn-solid" href={whatsappHref} target="_blank" rel="noopener noreferrer" onClick={onWhatsAppClick}>
            <span className="checkout-whatsapp-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="currentColor" focusable="false">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.198-.347.223-.644.075-.297-.149-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.347-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.363z" />
              </svg>
            </span>
            <span className="checkout-whatsapp-label">Continue on WhatsApp</span>
          </a>
        ) : (
          <span className="checkout-submit-note">WhatsApp contact is temporarily unavailable. Please contact customer support.</span>
        )}
      </div>
    </div>
  );
}

function ReceiptOrderItem({ item }: { item: CheckoutOrderItem }) {
  const [imageAvailable, setImageAvailable] = useState(Boolean(item.image));

  return (
    <article className={`checkout-order-detail-item${imageAvailable ? " has-image" : ""}`}>
      {imageAvailable && item.image ? <img src={item.image} alt="" loading="lazy" onError={() => setImageAvailable(false)} /> : null}
      <div className="checkout-order-detail-copy">
        <strong>{item.name || item.title || item.productCode}</strong>
        <span>{[item.color, `Size ${item.size}`, `Qty ${item.quantity}`].filter(Boolean).join(" · ")}</span>
      </div>
      <div className="checkout-order-detail-prices">
        <span>{formatMoney(item.unitPrice, item.currency)} each</span>
        <strong>{formatMoney(item.lineTotal, item.currency)}</strong>
      </div>
    </article>
  );
}


function OrderDetailFields({ rows }: { rows: Array<{ label: string; value?: string | null }> }) {
  const visibleRows = rows.filter((row) => Boolean(row.value?.trim()));
  if (visibleRows.length === 0) return null;

  return (
    <dl className="checkout-order-detail-fields">
      {visibleRows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function recordWhatsAppOrderClick(order: CheckoutOrder) {
  if (!order.orderAccessToken) return;

  void fetch(`/api/orders/${encodeURIComponent(order.orderNumber)}/whatsapp-clicked`, {
    method: "POST",
    headers: { "X-Order-Access-Token": order.orderAccessToken },
    cache: "no-store",
    keepalive: true,
  }).catch(() => undefined);
}

function CheckoutInput({
  label,
  required = false,
  type = "text",
  value,
  error,
  autoComplete,
  inputMode,
  onChange,
}: {
  label: string;
  required?: boolean;
  type?: "email" | "tel" | "text";
  value: string;
  error?: string;
  autoComplete?: string;
  inputMode?: "email" | "numeric" | "search" | "tel" | "text" | "url";
  onChange: (value: string) => void;
}) {
  const inputId = `checkout-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;

  return (
    <div className={error ? "field error" : "field"}>
      <label htmlFor={inputId}>{label}{required ? " *" : ""}</label>
      <input
        id={inputId}
        type={type}
        autoComplete={autoComplete}
        inputMode={inputMode}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? "true" : "false"}
      />
      {error ? <span className="err-msg">{error}</span> : null}
    </div>
  );
}

function countryNameForCode(countryCode: string) {
  return getCheckoutCountryName(countryCode);
}

function MobileSummary({
  items,
  subtotal,
  shippingPrice,
  total,
  open,
  onToggle,
  currency,
  eligibilityCurrency,
  eligibilitySubtotal,
  lineTotals,
  freeShippingApplied,
}: {
  items: CartItem[];
  subtotal: number;
  shippingPrice: number;
  total: number;
  open: boolean;
  onToggle: () => void;
  currency: CurrencyCode;
  eligibilityCurrency: CurrencyCode;
  eligibilitySubtotal: number;
  lineTotals?: number[];
  freeShippingApplied?: boolean;
}) {
  return (
    <div className="checkout-summary-mobile">
      <button
        className="summary-toggle"
        type="button"
        onClick={onToggle}
        aria-label={open ? "Hide order summary" : "Show order summary"}
        aria-controls="checkout-summary-mobile-content"
        aria-expanded={open}
      >
        <span>Order summary</span>
        <strong aria-live="polite">
          {formatMoney(total, currency)}
        </strong>
      </button>
      <div id="checkout-summary-mobile-content" hidden={!open}>
        {open ? (
          <OrderSummary
            items={items}
            subtotal={subtotal}
            shippingPrice={shippingPrice}
            total={total}
            currency={currency}
            eligibilityCurrency={eligibilityCurrency}
            eligibilitySubtotal={eligibilitySubtotal}
            lineTotals={lineTotals}
            freeShippingApplied={freeShippingApplied}
            showHeading={false}
          />
        ) : null}
      </div>
    </div>
  );
}

function OrderSummary({
  items,
  subtotal,
  shippingPrice,
  total,
  currency,
  eligibilityCurrency,
  eligibilitySubtotal,
  lineTotals,
  freeShippingApplied,
  showHeading = true,
}: {
  items: CartItem[];
  subtotal: number;
  shippingPrice: number;
  total: number;
  currency: CurrencyCode;
  eligibilityCurrency: CurrencyCode;
  eligibilitySubtotal: number;
  lineTotals?: number[];
  freeShippingApplied?: boolean;
  showHeading?: boolean;
}) {
  return (
    <div className="summary-panel">
      {showHeading ? <h2>Order Summary</h2> : null}
      {items.length === 0 ? (
        <p>Your cart is empty.</p>
      ) : (
        <div className="summary-items">
          {items.map((item, index) => (
            <article className="checkout-summary-item" key={`${item.productId}-${item.color}-${item.size}`}>
              {item.image ? <img src={item.image} alt="" /> : <span className="checkout-summary-image-placeholder" aria-hidden="true" />}
              <span className="checkout-summary-item-copy">
                <span className="checkout-summary-item-name">{item.name}</span>
                <span className="checkout-summary-item-meta">
                  {[item.color, `Size ${item.size}`, `Qty ${item.quantity}`].filter(Boolean).join(" · ")}
                </span>
              </span>
              <strong>{formatMoney(lineTotals?.[index] ?? getCartItemPrice(item, currency) * item.quantity, currency)}</strong>
            </article>
          ))}
        </div>
      )}
      <div className="totals">
        <div>
          <span>Subtotal</span>
          <strong>{formatMoney(subtotal, currency)}</strong>
        </div>
        <div>
          <span>Delivery</span>
          <strong>{formatDeliveryPrice(shippingPrice, currency)}</strong>
        </div>
        {freeShippingApplied === true || hasFreeShipping(eligibilitySubtotal, eligibilityCurrency) ? (
          <p className="checkout-free-standard-note"><span aria-hidden="true">✓</span> Your order qualifies for free standard delivery.</p>
        ) : (
          <p className="free-shipping-hint">Free standard delivery on orders of {currencyThresholdLabel(eligibilityCurrency)} or more.</p>
        )}
        <p className="checkout-currency-note">All prices are shown in {currency}.</p>
        <div>
          <span>Total</span>
          <strong aria-live="polite">
            {formatMoney(total, currency)}
          </strong>
        </div>
      </div>
    </div>
  );
}

function formatDeliveryPrice(price: number, currency: CurrencyCode) {
  return price === 0 ? "Free" : formatMoney(price, currency);
}

function formatReceiptDate(value?: string | null) {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function currencyThresholdLabel(currency: CurrencyCode) {
  return `${currencySymbols[currency]}${getFreeShippingThreshold(currency)}`;
}

function isCheckoutQuote(value: unknown): value is CheckoutQuote {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const quote = value as Partial<CheckoutQuote>;
  const isMoney = (amount: unknown) => typeof amount === "number" && Number.isFinite(amount);
  const hasPlanSnapshot = quote.shippingPlanVersion === 2
    && typeof quote.shippingMethodId === "string"
    && typeof quote.shippingMethodLabel === "string"
    && typeof quote.shippingProviderId === "string"
    && typeof quote.serviceType === "string";
  return isMoney(quote.subtotal)
    && isMoney(quote.shippingFee)
    && isMoney(quote.finalTotal)
    && (quote.currency === "GBP" || quote.currency === "EUR" || quote.currency === "USD")
    && (quote.eligibilityCurrency === "GBP" || quote.eligibilityCurrency === "EUR" || quote.eligibilityCurrency === "USD")
    && isMoney(quote.eligibilitySubtotal)
    && typeof quote.freeShippingApplied === "boolean"
    && hasPlanSnapshot
    && typeof quote.countryCode === "string"
    && (typeof quote.lastMileCarrier === "string" || quote.lastMileCarrier === null)
    && Array.isArray(quote.lineItems)
    && quote.lineItems.every((line) => Boolean(line)
      && typeof line.productCode === "string"
      && typeof line.size === "string"
      && Number.isSafeInteger(line.quantity)
      && isMoney(line.unitPrice)
      && isMoney(line.lineTotal));
}

function hasCompletedOrderSnapshot(
  order: PersistedCheckout["order"] | undefined,
): order is PersistedOrder {
  return Boolean(order?.orderNumber
    && Array.isArray(order.items)
    && order.items.length > 0
    && order.customer
    && order.shippingMethodLabel);
}

function quoteErrorForCustomer(error?: string, code?: string) {
  if (code === "LOCAL_QA_ITEM_UNAVAILABLE") {
    return "This item isn't available in the local QA catalogue yet. Prepare it locally before testing checkout.";
  }
  if (code === "ITEM_UNAVAILABLE" || error === "One or more items in your cart are no longer available. Please review your cart.") {
    return "One or more items in your cart are no longer available. Please review your cart.";
  }
  if (code === "SIZE_UNAVAILABLE" || error === "One or more selected sizes are no longer available. Please review your cart.") {
    return "One or more selected sizes are no longer available. Please review your cart.";
  }
  if (code === "UNSUPPORTED_DELIVERY_COUNTRY") {
    return "Delivery to this country is not currently available in online checkout. Please select a supported delivery country or contact us.";
  }
  return "We couldn't verify the current order total. Please try again.";
}

function createCheckoutSessionId(previousSessionId?: string) {
  let sessionId = "";
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    sessionId = crypto.randomUUID();
  } else if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const values = new Uint32Array(3);
    crypto.getRandomValues(values);
    sessionId = `checkout-${values.join("-")}`;
  } else {
    sessionId = `checkout-${Date.now()}`;
  }
  if (previousSessionId && sessionId === previousSessionId) return `${sessionId}-new-${Date.now()}`;
  return sessionId;
}

function buildCustomerPayload(shipping: ShippingForm, contact: ContactForm): CustomerDetails & {
  addressLine1: string;
  addressLine2: string;
} {
  return {
    fullName: `${shipping.firstName.trim()} ${shipping.lastName.trim()}`.trim(),
    phone: shipping.phone.trim(),
    email: contact.email.trim(),
    country: shipping.countryName.trim(),
    countryCode: shipping.countryCode,
    countryName: shipping.countryName.trim(),
    address: [shipping.addressLine1.trim(), shipping.addressLine2.trim()].filter(Boolean).join(", "),
    addressLine1: shipping.addressLine1.trim(),
    addressLine2: shipping.addressLine2.trim(),
    city: shipping.city.trim(),
    county: shipping.county.trim(),
    postcode: shipping.postcode.trim(),
    preferredContact: "WhatsApp",
    notes: "",
  };
}
