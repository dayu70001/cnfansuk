import { NextResponse } from "next/server";
import { getShoppingCountry } from "@/lib/shoppingCountries";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const noStoreHeaders = {
  "Cache-Control": "private, no-store, max-age=0, must-revalidate",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  Pragma: "no-cache",
  Expires: "0",
};

export async function GET(request: Request) {
  const url = new URL(request.url);
  const developmentMock = process.env.NODE_ENV !== "production"
    ? url.searchParams.get("mockCountry")
    : null;
  // In production, only the Vercel platform-provided request header is read.
  // Client-supplied country parameters and forwarding headers are not trusted.
  const countryCode = developmentMock ?? request.headers.get("x-vercel-ip-country");
  const country = getShoppingCountry(countryCode);
  return NextResponse.json({ countryCode: country?.code || null }, { headers: noStoreHeaders });
}
