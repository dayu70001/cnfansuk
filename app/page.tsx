import Link from "next/link";
import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { CustomerFeedbackCarousel } from "@/components/CustomerFeedbackCarousel";
import { ProductCard } from "@/components/ProductCard";
import { SmoothAnchorLink } from "@/components/SmoothAnchorLink";
import { JsonLd } from "@/components/JsonLd";
import styles from "@/components/HomepageV5.module.css";
import { customerFeedbackItems } from "@/data/customerFeedback";
import { fetchCatalogProducts } from "@/lib/catalogApi";
import { selectHomeNewInProducts } from "@/lib/homeNewIn";
import { HOME_STYLE_GUIDES, isHomeStyleGuidesEnabled } from "@/lib/homeStyleGuides";
import { defaultSiteSettings, fetchSiteSettings } from "@/lib/siteSettings";
import { SITE_NAME, SITE_URL } from "@/lib/site";

// Homepage uses 5-minute ISR backed by tagged Data Cache + immediate on-demand
// invalidation on admin product mutations so Vercel CDN serves warm hits safely.
export const revalidate = 300;

const HOME_TITLE = `${SITE_NAME} | Everyday Apparel, Hoodies, Jackets & Sets`;
const HOME_DESCRIPTION =
  "Shop everyday apparel from CNFans UK, including hoodies, jackets, trousers, tops and matching sets. Source-direct clothing with UK and Europe delivery support.";

const HOME_OG_IMAGE_URL = defaultSiteSettings.homepage.homeHeroImage.imageUrl;

export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: HOME_DESCRIPTION,
  alternates: { canonical: SITE_URL },
  openGraph: {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    url: SITE_URL,
    siteName: SITE_NAME,
    type: "website",
    images: [
      {
        url: HOME_OG_IMAGE_URL,
        width: 1080,
        height: 1440,
        alt: "CNFANS UK everyday apparel edit",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: [HOME_OG_IMAGE_URL],
  },
};

export default async function Home() {
  const settings = await fetchSiteSettings();
  const { homepage, links } = settings;
  const { categoryImages, homeEditImage, homeHeroImage } = homepage;
  const catalogProducts = await fetchCatalogProducts({ limit: 10 });
  if (catalogProducts === null && process.env.NEXT_PHASE !== "phase-production-build") {
    throw new Error("Upstream catalog unavailable during homepage render");
  }
  const newIn = selectHomeNewInProducts(catalogProducts ?? [], 6);
  const showStyleGuides = isHomeStyleGuidesEnabled();

  // Organization + WebSite structured data. sameAs only uses real public
  // social links from site settings; placeholders are filtered out. No brand
  // names are placed in Organization schema.
  const sameAs = [
    links.instagramUrl,
    links.facebookUrl,
    links.whatsappChannelUrl,
    links.telegramChannelUrl,
  ].filter((url) => url && !url.includes("PLACEHOLDER"));
  const orgSchema = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_NAME,
    url: SITE_URL,
    description: HOME_DESCRIPTION,
    email: "dayu70001@gmail.com",
    areaServed: ["GB", "EU", "US"],
    ...(sameAs.length ? { sameAs } : {}),
  };
  const websiteSchema = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME,
    url: SITE_URL,
    potentialAction: {
      "@type": "SearchAction",
      target: `${SITE_URL}/catalog?q={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  };

  const homeCategoryCards = [
    {
      title: "Outerwear",
      href: "/category/outerwear",
      subcategories: [
        { href: "/category/outerwear/jackets", label: "Jackets" },
        { href: "/category/outerwear/puffers", label: "Puffer Jackets" },
      ],
    },
    {
      title: "Tops",
      href: "/category/tops",
      subcategories: [
        { href: "/category/tops/t-shirts", label: "T-Shirts" },
        { href: "/category/tops/hoodies", label: "Hoodies" },
      ],
    },
    {
      title: "Bottoms",
      href: "/category/bottoms",
      subcategories: [
        { href: "/category/bottoms/jeans", label: "Jeans" },
        { href: "/category/bottoms/trousers", label: "Trousers" },
      ],
    },
    {
      title: "Co-ords & Sets",
      href: "/category/co-ords-sets",
      subcategories: [
        { href: "/category/co-ords-sets/tracksuits", label: "Tracksuits" },
        { href: "/category/co-ords-sets/casual-co-ords", label: "Casual Co-ords" },
      ],
    },
  ];

  function imageStyle(
    imageFit: "cover" | "contain",
    imagePosition: string,
    defaultPosition = "center center",
  ): CSSProperties {
    const trimmed = imagePosition?.trim();
    const resolvedPosition = !trimmed || trimmed === "center center" ? defaultPosition : trimmed;
    return {
      objectFit: imageFit,
      objectPosition: resolvedPosition,
    };
  }

  return (
    <div className={styles.homeRoot}>
      <JsonLd data={orgSchema} />
      <JsonLd data={websiteSchema} />

      {/* 03. Hero: Left 58% image / Right 42% cool-neutral panel on PC; Image top / Copy bottom on Mobile */}
      <section className={styles.heroSection} aria-label="CNFANS UK Apparel">
        <div className={styles.heroInner}>
          <div className={styles.heroSplit}>
            <div className={styles.heroMedia}>
              {homeHeroImage.imageUrl ? (
                <picture>
                  {/* Future-ready responsive hero container (desktop/mobile slot compatible without DB migration) */}
                  <img
                    className={styles.heroImg}
                    src={homeHeroImage.imageUrl}
                    alt={homeHeroImage.label || "CNFANS UK apparel edit"}
                    data-home-visual="homeHeroImage"
                    fetchPriority="high"
                    decoding="async"
                    style={imageStyle(homeHeroImage.imageFit, homeHeroImage.imagePosition, "center 62%")}
                  />
                </picture>
              ) : null}
            </div>
            <div className={styles.heroContent}>
              <span className="eyebrow">CNFANS UK Apparel</span>
              <h1>Clean everyday clothing, sourced closer to production.</h1>
              <p className="hero-sub">CNFANS UK brings together hoodies, jackets, trousers and matching sets through a simpler route from production to customer.</p>
              <p className="hero-meta">OUTERWEAR · TOPS · BOTTOMS · CO-ORDS &amp; SETS</p>
              <div className={styles.heroActions}>
                <Link className={styles.btnPrimary} href="/category/new-in" prefetch={false}>
                  Shop New In
                </Link>
                <SmoothAnchorLink className={styles.linkSecondary} href="#categories">
                  Explore Categories <span aria-hidden="true">→</span>
                </SmoothAnchorLink>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 04. Shop by Category: 4 columns PC, 2x2 Mobile */}
      <section id="categories" className={styles.sectionBand} aria-labelledby="home-categories-heading">
        <div className={styles.sectionWrap}>
          <div className={styles.sectionHead}>
            <div>
              <span className={styles.sectionEyebrow}>Browse</span>
              <h2 id="home-categories-heading" className={styles.sectionHeading}>Shop by category</h2>
            </div>
          </div>
          <div className="home-cat-grid" data-home-v5-categories="true">
            {homeCategoryCards.map((card, index) => {
              const imageSlot = categoryImages[index];
              return (
                <article className={styles.categoryCard} key={card.href}>
                  <Link className={styles.categoryMedia} href={card.href} prefetch={false} aria-label={`Browse ${card.title}`}>
                    <div className={styles.categoryFrame}>
                      {imageSlot?.imageUrl ? (
                        <img
                          className={styles.categoryFrameImg}
                          src={imageSlot.imageUrl}
                          alt={imageSlot.label || card.title}
                          data-home-visual={`categoryImages.${index}`}
                          loading="lazy"
                          decoding="async"
                          style={imageStyle(imageSlot.imageFit, imageSlot.imagePosition)}
                        />
                      ) : null}
                    </div>
                  </Link>
                  <div className={styles.categoryBody}>
                    <h3 className={styles.categoryTitle}>
                      <Link href={card.href} prefetch={false}>{card.title}</Link>
                    </h3>
                    <ul className={styles.categorySubcats} aria-label={`${card.title} subcategories`}>
                      {card.subcategories.map((sub) => (
                        <li key={sub.href}>
                          <Link href={sub.href} prefetch={false}>{sub.label}</Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* 05. New In: 6 real dynamic products (3x2 PC, 2x3 Mobile) */}
      <section id="new" className={styles.newInSection} aria-labelledby="home-new-in-heading">
        <div className={styles.sectionWrap}>
          <div className={styles.sectionHead}>
            <div>
              <span className={styles.sectionEyebrow}>Just landed</span>
              <h2 id="home-new-in-heading" className={styles.sectionHeading}>New in</h2>
            </div>
            <Link className={styles.sectionAction} href="/category/new-in" prefetch={false}>
              Shop new in
            </Link>
          </div>
          <div className={styles.newInGrid} data-home-new-in-count={newIn.length}>
            {newIn.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </div>
      </section>

      {/* 06. The Edit: Left 45% copy / Right 55% image on PC; Image top / Copy bottom on Mobile */}
      <section className={styles.editSection} aria-label="The edit">
        <div className={styles.sectionWrap}>
          <div className={styles.editSplit}>
            <div className={styles.editContent}>
              <span className="eyebrow">The edit</span>
              <h3>Built for the week, made to repeat.</h3>
              <p>Clean layers, relaxed fits and everyday pieces designed to move through workdays, weekends and travel.</p>
              <Link className={styles.btnPrimary} href={homepage.apparelEdit.buttonHref} prefetch={false}>
                {homepage.apparelEdit.buttonText}
              </Link>
            </div>
            <div className={styles.editMedia}>
              {homeEditImage.imageUrl ? (
                <img
                  className={styles.editImg}
                  src={homeEditImage.imageUrl}
                  alt={homeEditImage.label || "Lookbook styling"}
                  data-home-visual="homeEditImage"
                  loading="lazy"
                  decoding="async"
                  style={imageStyle(homeEditImage.imageFit, homeEditImage.imagePosition, "center 60%")}
                />
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {/* 07. Style & Guides: Toggleable preview of 3 real existing /guides articles */}
      {showStyleGuides ? (
        <section className={styles.guidesSection} aria-labelledby="home-guides-heading">
          <div className={styles.sectionWrap}>
            <div className={styles.sectionHead}>
              <div>
                <span className={styles.sectionEyebrow}>Editorial</span>
                <h2 id="home-guides-heading" className={styles.sectionHeading}>Style &amp; Guides</h2>
              </div>
              <Link className={styles.sectionAction} href="/guides" prefetch={false}>
                View guides
              </Link>
            </div>
            <div className={styles.guidesGrid}>
              {HOME_STYLE_GUIDES.map((guide) => (
                <article className={styles.guideCard} key={guide.href}>
                  <Link className={styles.guideMedia} href={guide.href} prefetch={false} aria-label={guide.title}>
                    <div className={styles.guideFrame}>
                      <img
                        className={styles.guideImg}
                        src={guide.image}
                        alt={guide.alt}
                        width={640}
                        height={853}
                        loading="lazy"
                        decoding="async"
                        style={guide.imagePosition ? { objectPosition: guide.imagePosition } : undefined}
                      />
                    </div>
                  </Link>
                  <div className={styles.guideBody}>
                    <span className={styles.guideTopic}>{guide.topic}</span>
                    <h3 className={styles.guideTitle}>
                      <Link href={guide.href} prefetch={false}>{guide.title}</Link>
                    </h3>
                    <p className={styles.guideSummary}>{guide.summary}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {/* 08. Customer Feedback & 09. Trustpilot */}
      <CustomerFeedbackCarousel items={customerFeedbackItems} />
    </div>
  );
}
