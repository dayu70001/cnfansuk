export type HomeStyleGuideItem = {
  href: string;
  topic: string;
  title: string;
  summary: string;
  image: string;
  alt: string;
  imagePosition?: string;
};

/**
 * Independent feature flag allowing the homepage Style & Guides preview block
 * to be cleanly disabled before production rollout if editorial updates are
 * pending, without leaving broken links on the homepage.
 */
export const HOME_STYLE_GUIDES_ENABLED = true;

export function isHomeStyleGuidesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const override = env.NEXT_PUBLIC_HOME_STYLE_GUIDES_ENABLED?.trim().toLowerCase();
  if (override === "false" || override === "0") return false;
  if (override === "true" || override === "1") return true;
  return HOME_STYLE_GUIDES_ENABLED;
}

/**
 * V5.1+: 4 balanced editorial guide cards (4-col single row on PC, 2x2 on Tablet/Mobile).
 * Retains all 4 published `/guides` routes untouched and serves sized WebP covers
 * in `public/guides/` with per-card `object-position` framing for the 4:5 frame.
 */
export const HOME_STYLE_GUIDES: readonly HomeStyleGuideItem[] = [
  {
    href: "/cnfans-puffer-jacket-sizing",
    topic: "Outerwear & Layering",
    title: "Puffer Jacket Sizing: Leaving Room for Layers",
    summary: "How insulated baffle loft affects internal ease over hoodies and everyday knitwear.",
    image: "/guides/puffer-jacket-layering.webp",
    alt: "Open black quilted puffer jacket layered over a white crew-neck T-shirt and cream trousers",
    imagePosition: "center 22%",
  },
  {
    href: "/cnfans-size-up-or-true-to-size",
    topic: "Fit Guide",
    title: "Should You Size Up or Buy True to Size?",
    summary: "Why flat-lay garment measurements give a clearer answer than standard S/M/L labels.",
    image: "/guides/size-up-or-true-to-size.webp",
    alt: "Navy zip-up hoodie worn open over a striped collared shirt showing shoulder and torso fit",
    imagePosition: "center 36%",
  },
  {
    href: "/cnfans-hoodie-fabric-weight",
    topic: "Fabric & Weight",
    title: "Hoodie Fabric Weight & Layering Notes",
    summary: "Match midweight and heavier fleece silhouettes to UK seasons and outerwear.",
    image: "/guides/hoodie-fabric-weight.webp",
    alt: "Close-up of a heavyweight charcoal hoodie hem lifted to show dense brushed fleece lining and ribbed cuff",
    imagePosition: "center 68%",
  },
  {
    href: "/how-to-measure-clothes",
    topic: "Measurement Guide",
    title: "How to Measure Clothes for a Better Fit",
    summary: "Lay a garment you already wear flat to check pit-to-pit chest, body length, sleeve and waist.",
    image: "/guides/flat-lay-garment-measurement.webp",
    alt: "Navy zip jacket laid flat on a cutting mat with a measuring tape checking pit-to-pit chest width from 0 to 57 cm",
    imagePosition: "center 0%",
  },
];
