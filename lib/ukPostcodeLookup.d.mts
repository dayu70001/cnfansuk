export type UkAddressResult = Readonly<{
  id: string;
  line1: string;
  line2: string;
  city: string;
  county: string;
  postcode: string;
  selectable: boolean;
  display: string;
}>;

export type IdealPostcodePage = Readonly<{
  ok: true;
  result: UkAddressResult[];
  page: number;
  limit: number;
  total: number;
}>;

export function normalizeUkPostcode(value: string): string;
export function isUsableUkPostcodeQuery(value: string): boolean;
export function consumeFixedWindowRateLimit(
  buckets: Map<string, { window: number; count: number }>,
  key: string,
  now: number,
  limit?: number,
  windowMs?: number,
): { allowed: boolean; retryAfter: number };
export function mapIdealPostcodeResults(payload: unknown): IdealPostcodePage | { ok: false; error: string };
