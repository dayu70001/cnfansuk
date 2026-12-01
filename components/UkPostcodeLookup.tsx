"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { normalizeUkPostcode, type UkAddressResult } from "@/lib/ukPostcodeLookup.mjs";

type LookupPage = { result: UkAddressResult[]; page: number; limit: number; total: number };
type CachedPage = { expiresAt: number; value: LookupPage };

export default function UkPostcodeLookup({
  postcode,
  error,
  onPostcodeChange,
  onAddressSelect,
  onManualEntry,
}: {
  postcode: string;
  error?: string;
  onPostcodeChange: (value: string) => void;
  onAddressSelect: (address: UkAddressResult) => void;
  onManualEntry: () => void;
}) {
  const [pages, setPages] = useState<LookupPage[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [message, setMessage] = useState("");
  const [searchedPostcode, setSearchedPostcode] = useState("");
  const [requestedPage, setRequestedPage] = useState(0);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [resultsOpen, setResultsOpen] = useState(true);
  const cacheRef = useRef(new Map<string, CachedPage>());
  const abortRef = useRef<AbortController | null>(null);
  const requestPendingRef = useRef(false);
  const requestIdRef = useRef(0);
  const postcodeRef = useRef(normalizeUkPostcode(postcode));
  const postcodeInputRef = useRef<HTMLInputElement>(null);
  const normalizedPostcode = useMemo(() => normalizeUkPostcode(postcode), [postcode]);
  const addresses = useMemo(() => {
    const byId = new Map<string, UkAddressResult>();
    for (const page of pages) for (const address of page.result) byId.set(address.id, address);
    return [...byId.values()];
  }, [pages]);
  const total = pages[0]?.total ?? 0;
  const hasMore = addresses.length < total && pages.length > 0;
  const nextPage = pages.length ? Math.max(...pages.map((entry) => entry.page)) + 1 : 0;

  useEffect(() => {
    if (normalizedPostcode === postcodeRef.current) return;
    postcodeRef.current = normalizedPostcode;
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    requestPendingRef.current = false;
    setPages([]);
    setSelectedAddressId("");
    setResultsOpen(false);
    setStatus("idle");
    setMessage("");
    setSearchedPostcode("");
    setRequestedPage(0);
  }, [normalizedPostcode]);

  useEffect(() => () => {
    requestIdRef.current += 1;
    abortRef.current?.abort();
    requestPendingRef.current = false;
  }, []);

  const lookupPage = useCallback(async (page: number) => {
    if (requestPendingRef.current) return;
    const requestedPostcode = normalizeUkPostcode(postcodeRef.current);
    if (!requestedPostcode) {
      setStatus("error");
      setMessage("Enter a UK postcode to find your address.");
      postcodeInputRef.current?.focus({ preventScroll: true });
      return;
    }

    const cacheKey = `${requestedPostcode}|${page}`;
    const cached = cacheRef.current.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      setPages((current) => page === 0 ? [cached.value] : [...current.filter((entry) => entry.page !== page), cached.value].sort((a, b) => a.page - b.page));
      if (page === 0) setResultsOpen(true);
      setSearchedPostcode(requestedPostcode);
      setStatus("ready");
      setMessage("");
      setRequestedPage(page);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestId = ++requestIdRef.current;
    requestPendingRef.current = true;
    setStatus("loading");
    setMessage("");
    setSearchedPostcode(requestedPostcode);
    setRequestedPage(page);

    try {
      const response = await fetch("/api/address/uk-postcode", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ postcode: requestedPostcode, page }),
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => ({})) as {
        result?: UkAddressResult[];
        page?: number;
        limit?: number;
        total?: number;
        error?: string;
      };
      if (requestId !== requestIdRef.current || controller.signal.aborted || requestedPostcode !== postcodeRef.current) return;
      if (!response.ok || !Array.isArray(payload.result)
        || !Number.isInteger(payload.page) || !Number.isInteger(payload.limit) || !Number.isInteger(payload.total)) {
        throw new Error(payload.error || "Address lookup is temporarily unavailable. Enter your address manually.");
      }
      const value = { result: payload.result, page: payload.page as number, limit: payload.limit as number, total: payload.total as number };
      cacheRef.current.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, value });
      if (cacheRef.current.size > 40) {
        const oldest = cacheRef.current.keys().next().value;
        if (oldest) cacheRef.current.delete(oldest);
      }
      setPages((current) => page === 0 ? [value] : [...current.filter((entry) => entry.page !== page), value].sort((a, b) => a.page - b.page));
      if (page === 0) setResultsOpen(true);
      setStatus("ready");
      setMessage(value.total === 0 ? "No addresses were found for that postcode. Check it or enter your address manually." : "");
    } catch (lookupError) {
      if (controller.signal.aborted || requestId !== requestIdRef.current) return;
      setStatus("error");
      setMessage(lookupError instanceof Error ? lookupError.message : "Address lookup is temporarily unavailable. Enter your address manually.");
    } finally {
      if (requestId === requestIdRef.current) requestPendingRef.current = false;
    }
  }, []);

  function handlePostcodeKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (status !== "loading") void lookupPage(0);
  }

  const loadedPageNumbers = useMemo(() => new Set(pages.map((entry) => entry.page)), [pages]);

  function updatePostcode(value: string) {
    const nextNormalized = normalizeUkPostcode(value);
    if (nextNormalized !== postcodeRef.current) {
      postcodeRef.current = nextNormalized;
      requestIdRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      requestPendingRef.current = false;
      setPages([]);
      setSelectedAddressId("");
      setResultsOpen(false);
      setStatus("idle");
      setMessage("");
      setSearchedPostcode("");
      setRequestedPage(0);
    }
    onPostcodeChange(value);
  }

  return (
    <div className="uk-postcode-lookup">
      <div className="field">
        <label htmlFor="checkout-uk-postcode">Postcode</label>
        <div className="uk-postcode-search-row">
          <input
            id="checkout-uk-postcode"
            ref={postcodeInputRef}
            autoComplete="postal-code"
            inputMode="text"
            maxLength={24}
            placeholder="Enter your postcode"
            value={postcode}
            aria-invalid={error ? "true" : "false"}
            aria-describedby={error ? "checkout-postcode-error" : undefined}
            onChange={(event) => updatePostcode(event.target.value)}
            onBlur={() => {
              if (normalizedPostcode && normalizedPostcode !== postcode) updatePostcode(normalizedPostcode);
            }}
            onKeyDown={handlePostcodeKeyDown}
          />
          <button type="button" className="btn btn-solid uk-postcode-find-button" disabled={status === "loading"} onClick={() => void lookupPage(0)}>
            {status === "loading" && requestedPage === 0 ? "Searching…" : "Find address"}
          </button>
        </div>
        <p className="uk-postcode-help">Search your postcode or enter your address manually below.</p>
        {error ? <span id="checkout-postcode-error" className="err-msg">{error}</span> : null}
        {message ? <span className={status === "error" ? "checkout-address-unavailable" : "uk-postcode-empty"} role={status === "error" ? "alert" : "status"}>{message}</span> : null}
      </div>

      {pages.length > 0 && selectedAddressId && !resultsOpen ? (
        <div className="uk-postcode-selected-address">
          <span>{addresses.find((address) => address.id === selectedAddressId)?.display || "Address selected"}</span>
          <button type="button" onClick={() => setResultsOpen(true)}>Select a different address</button>
        </div>
      ) : null}
      {pages.length > 0 && resultsOpen ? (
        <div className="uk-postcode-result-group" aria-busy={status === "loading"}>
          <div className="uk-postcode-result-heading">
            <span>Select your address · {searchedPostcode} · {total} {total === 1 ? "address" : "addresses"}</span>
            {status === "loading" ? <span className="uk-postcode-loading-note" role="status">Loading addresses…</span> : null}
          </div>
          <div className="uk-postcode-results" role="listbox" aria-label="Addresses for this postcode" aria-multiselectable="false">
            {addresses.map((address) => (
              <button
                key={address.id}
                type="button"
                role="option"
                aria-selected={selectedAddressId === address.id}
                className={`uk-postcode-result${selectedAddressId === address.id ? " is-selected" : ""}`}
                disabled={!address.selectable}
                title={address.selectable ? address.display : "This address exceeds the current checkout field limits. Enter it manually below."}
                onClick={() => {
                  setSelectedAddressId(address.id);
                  setResultsOpen(false);
                  onAddressSelect(address);
                }}
              >
                <span>{address.display}</span>
                {!address.selectable ? <small>Enter this address manually below</small> : null}
              </button>
            ))}
          </div>
          {hasMore ? (
            <button
              type="button"
              className="checkout-delivery-options-toggle uk-postcode-load-more"
              disabled={status === "loading" || loadedPageNumbers.has(nextPage)}
              onClick={() => void lookupPage(nextPage)}
            >
              {status === "loading" && requestedPage === nextPage ? "Loading more…" : "Load more addresses"}
            </button>
          ) : null}
        </div>
      ) : null}

      <button type="button" className="uk-postcode-manual-link" onClick={onManualEntry}>Enter address manually</button>
    </div>
  );
}
