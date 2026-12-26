import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProductMediaPageClient } from "@/components/ProductMediaPageClient";
import { fetchProductMediaSection } from "@/lib/catalogApi";
import { SITE_NAME } from "@/lib/site";
import type { ProductMediaRouteType } from "@/lib/types";

export const revalidate = 600;
export const dynamicParams = true;

export async function generateStaticParams() {
  return [];
}

const VALID_MEDIA_TYPES = new Set<ProductMediaRouteType>([
  "size-chart",
  "details",
  "on-model",
  "videos",
  "construction",
]);

const MEDIA_PAGE_TITLES: Record<ProductMediaRouteType, string> = {
  "size-chart": "Size Chart",
  details: "Detailed Photos",
  "on-model": "On-Model Photos",
  videos: "Product Videos",
  construction: "Construction Details",
};

function parseMediaType(raw: string): ProductMediaRouteType | null {
  const normalized = String(raw || "").trim().toLowerCase() as ProductMediaRouteType;
  return VALID_MEDIA_TYPES.has(normalized) ? normalized : null;
}

type Params = { params: Promise<{ slug: string; mediaType: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug, mediaType: rawType } = await params;
  const mediaType = parseMediaType(rawType);
  if (!mediaType) {
    return {
      title: { absolute: `Not Found | ${SITE_NAME}` },
      robots: { index: false, follow: false },
    };
  }

  const section = await fetchProductMediaSection(slug, mediaType);
  if (!section) {
    return {
      title: { absolute: `Not Found | ${SITE_NAME}` },
      robots: { index: false, follow: false },
    };
  }

  const sectionTitle = MEDIA_PAGE_TITLES[mediaType];
  return {
    title: { absolute: `${sectionTitle} — ${section.product.title} | ${SITE_NAME}` },
    robots: { index: false, follow: true },
  };
}

export default async function ProductMediaSubpage({ params }: Params) {
  const { slug, mediaType: rawType } = await params;
  const mediaType = parseMediaType(rawType);
  if (!mediaType) {
    notFound();
  }

  const section = await fetchProductMediaSection(slug, mediaType);
  if (!section || section.items.length === 0) {
    notFound();
  }

  return (
    <ProductMediaPageClient
      product={section.product}
      mediaType={mediaType}
      title={MEDIA_PAGE_TITLES[mediaType]}
      items={section.items}
    />
  );
}
