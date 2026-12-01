const MAX_LINE_LENGTH = 200;
const MAX_LOCALITY_LENGTH = 100;
const MAX_POSTCODE_LENGTH = 30;

export function normalizeUkPostcode(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().toUpperCase().replace(/\s+/g, " ");
  if (!trimmed || trimmed.length > 24 || !/^[A-Z0-9 ]+$/.test(trimmed)) return "";

  const compact = trimmed.replace(/\s/g, "");
  if (compact.startsWith("BFPO") && /^BFPO\d{1,5}$/.test(compact)) {
    return `BFPO ${compact.slice(4)}`;
  }
  if (compact === "GIR0AA") return "GIR 0AA";
  if (/^(?:[A-Z]{1,2}\d[A-Z\d]?|\d[A-Z]{2})\d[A-Z]{2}$/.test(compact)) {
    return `${compact.slice(0, -3)} ${compact.slice(-3)}`;
  }
  return trimmed;
}

export function isUsableUkPostcodeQuery(value) {
  return typeof value === "string" && value.length >= 3 && value.length <= 24 && /^[A-Z0-9 ]+$/.test(value);
}

export function consumeFixedWindowRateLimit(buckets, key, now, limit = 5, windowMs = 60_000) {
  const window = Math.floor(now / windowMs);
  const current = buckets.get(key);
  if (!current || current.window !== window) {
    buckets.set(key, { window, count: 1 });
    return { allowed: true, retryAfter: 0 };
  }
  if (current.count >= limit) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1_000)) };
  }
  current.count += 1;
  return { allowed: true, retryAfter: 0 };
}

export function mapIdealPostcodeResults(payload) {
  if (!isRecord(payload) || payload.code !== 2000 || !Array.isArray(payload.result)) {
    return { ok: false, error: "The address lookup returned an unexpected response." };
  }
  if (!Number.isInteger(payload.page) || !Number.isInteger(payload.limit) || !Number.isInteger(payload.total)
    || payload.page < 0 || payload.limit < 1 || payload.limit > 100 || payload.total < payload.result.length || payload.result.length > payload.limit) {
    return { ok: false, error: "The address lookup returned incomplete pagination details." };
  }

  const seen = new Set();
  const results = [];
  for (const raw of payload.result) {
    if (!isRecord(raw) || String(raw.country_iso_2 || "").toUpperCase() !== "GB") continue;
    const line1 = readString(raw.line_1);
    const line2 = [readString(raw.line_2), readString(raw.line_3)].filter(Boolean).join(", ");
    const city = readString(raw.post_town);
    const county = readString(raw.county);
    const postcode = readString(raw.postcode);
    const candidateId = typeof raw.id === "string" || typeof raw.id === "number" ? String(raw.id).trim() : "";
    const rawId = candidateId.length <= 120 ? candidateId : "";
    if (!line1 || !city || !postcode) continue;

    const uniqueKey = rawId || `${line1}\u0000${line2}\u0000${city}\u0000${postcode}`;
    if (seen.has(uniqueKey)) continue;
    seen.add(uniqueKey);

    const withinLimits = line1.length <= MAX_LINE_LENGTH
      && line2.length <= MAX_LINE_LENGTH
      && city.length <= MAX_LOCALITY_LENGTH
      && county.length <= MAX_LOCALITY_LENGTH
      && postcode.length <= MAX_POSTCODE_LENGTH;
    results.push({
      id: rawId || `address-${payload.page}-${results.length + 1}`,
      line1,
      line2,
      city,
      county,
      postcode,
      selectable: withinLimits,
      display: [line1, line2, city, postcode].filter(Boolean).join(", "),
    });
  }

  return {
    ok: true,
    result: results,
    page: payload.page,
    limit: payload.limit,
    total: payload.total,
  };
}

function readString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
