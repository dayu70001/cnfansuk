import type { MetadataRoute } from "next";

const PROTECTED_PATHS = ["/api/", "/admin/", "/homepage-admin"];

const ALLOWED_SEARCH_AND_RETRIEVAL_CRAWLERS = [
  "Googlebot",
  "Bingbot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "PerplexityBot",
  "Claude-SearchBot",
  "Claude-User",
  // Preserve Google-Extended allowed so Gemini grounding/citation eligibility is unaffected.
  "Google-Extended",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      ...ALLOWED_SEARCH_AND_RETRIEVAL_CRAWLERS.map((userAgent) => ({
        userAgent,
        allow: "/",
        disallow: PROTECTED_PATHS,
      })),
      {
        userAgent: "*",
        allow: "/",
        disallow: PROTECTED_PATHS,
      },
    ],
    sitemap: "https://www.cnfans.co.uk/sitemap.xml",
  };
}
