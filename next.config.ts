import type { NextConfig } from "next";

const securityHeaders = [
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
];

const nextConfig: NextConfig = {
  ...(process.env.CNFANS_LOCAL_QA_PREVIEW === "1"
    ? { distDir: ".next-qa-preview", allowedDevOrigins: ["127.0.0.1"] }
    : {}),
  async redirects() {
    return [
      { source: "/category/hoodies", destination: "/category/tops/hoodies", permanent: true },
      { source: "/category/tracksuits", destination: "/category/co-ords-sets/tracksuits", permanent: true },
      { source: "/category/t-shirts", destination: "/category/tops/t-shirts", permanent: true },
      { source: "/category/jackets", destination: "/category/outerwear/jackets", permanent: true },
      { source: "/category/jeans-trousers", destination: "/category/bottoms", permanent: true },
      { source: "/category/sets", destination: "/category/co-ords-sets", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
