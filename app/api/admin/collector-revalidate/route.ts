import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { getAdminWorkerToken, safeEqualText } from "@/lib/adminAuth";
import { CATALOG_CACHE_TAG, CATALOG_FILTERS_CACHE_TAG, productCacheTag } from "@/lib/catalogApi";

function resolveCollectorRevalidateAuth(authHeader: string): "collector_publish" | "admin" | null {
  const collectorSecret = process.env.COLLECTOR_PUBLISH_TOKEN?.trim() || "";
  if (collectorSecret && safeEqualText(authHeader, `Bearer ${collectorSecret}`)) {
    return "collector_publish";
  }
  const adminSecret = getAdminWorkerToken();
  if (adminSecret && safeEqualText(authHeader, `Bearer ${adminSecret}`)) {
    return "admin";
  }
  return null;
}

export async function POST(request: Request) {
  const authHeader = request.headers.get("authorization") || "";
  const authScope = resolveCollectorRevalidateAuth(authHeader);
  if (!authScope) {
    return NextResponse.json(
      { error: "未授权" },
      { status: 401, headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  }

  let body: { slug?: string; category?: string; subcategory?: string; dryRun?: boolean };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload" },
      { status: 400, headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  }

  // Authenticated read-only auth check without purging live ISR caches
  if (body?.dryRun === true) {
    return NextResponse.json(
      { ok: true, dryRun: true, authScope, revalidated: [] },
      { status: 200, headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  }

  const slug = String(body?.slug || "").trim();
  const category = String(body?.category || "").trim().toLowerCase();
  const subcategory = String(body?.subcategory || "").trim().toLowerCase();
  if (!slug || /[\\/]/.test(slug)) {
    return NextResponse.json(
      { error: "Valid product slug is required" },
      { status: 400, headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  }

  const revalidated: string[] = [];
  if (typeof revalidateTag === "function") {
    revalidateTag(CATALOG_CACHE_TAG, { expire: 0 });
    revalidateTag(CATALOG_FILTERS_CACHE_TAG, { expire: 0 });
    revalidateTag(productCacheTag(slug), { expire: 0 });
  }

  const productPath = `/product/${encodeURIComponent(slug)}`;
  revalidatePath(productPath, "page");
  revalidated.push(productPath);
  for (const mediaType of ["size-chart", "details", "on-model", "videos", "construction"]) {
    const mediaPath = `${productPath}/media/${mediaType}`;
    revalidatePath(mediaPath, "page");
    revalidated.push(mediaPath);
  }
  revalidatePath("/", "page");
  revalidated.push("/");
  revalidatePath("/catalog", "page");
  revalidated.push("/catalog");

  if (category && /^[a-z0-9-]+$/.test(category)) {
    const catPath = `/category/${encodeURIComponent(category)}`;
    revalidatePath(catPath, "page");
    revalidated.push(catPath);
    if (subcategory && /^[a-z0-9-]+$/.test(subcategory)) {
      const subPath = `/category/${encodeURIComponent(category)}/${encodeURIComponent(subcategory)}`;
      revalidatePath(subPath, "page");
      revalidated.push(subPath);
    }
  }
  revalidatePath("/sitemap.xml");
  revalidated.push("/sitemap.xml");

  return NextResponse.json(
    { ok: true, slug, revalidated },
    { status: 200, headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
}
