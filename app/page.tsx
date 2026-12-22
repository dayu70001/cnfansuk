import Link from "next/link";
import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { MetaPixelEventLink } from "@/components/MetaPixelEventLink";
import { CustomerFeedbackCarousel } from "@/components/CustomerFeedbackCarousel";
import { ProductCard } from "@/components/ProductCard";
import { JsonLd } from "@/components/JsonLd";
import { customerFeedbackItems } from "@/data/customerFeedback";
import { fetchCatalogProducts } from "@/lib/catalogApi";
import { getDirectTelegramLinkFromSettings, getDirectWhatsappLinkFromSettings } from "@/lib/contactLinks";
import { fetchSiteSettings } from "@/lib/siteSettings";
import { SITE_NAME, SITE_URL } from "@/lib/site";

// Homepage uses 5-minute ISR backed by tagged Data Cache + immediate on-demand
// invalidation on admin product mutations so Vercel CDN serves warm hits safely.
export const revalidate = 300;

const HOME_TITLE = `${SITE_NAME} | Everyday Apparel, Hoodies, Jackets & Sets`;
const HOME_DESCRIPTION =
  "CNFans UK (cnfans.co.uk) is an independent direct clothing retailer selling outerwear, hoodies, tops, trousers and matching sets from one item with tracked delivery to the UK, Europe and the US.";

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
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
  },
};

export default async function Home() {
  const settings = await fetchSiteSettings();
  const { homepage, links } = settings;
  const { categoryImages, homeEditImage, homeHeroImage } = homepage;
  const personalWhatsappUrl = getDirectWhatsappLinkFromSettings(settings);
  const personalTelegramUrl = getDirectTelegramLinkFromSettings(settings);
  const catalogProducts = await fetchCatalogProducts({ limit: 24 });
  if (catalogProducts === null && process.env.NEXT_PHASE !== "phase-production-build") {
    throw new Error("Upstream catalog unavailable during homepage render");
  }
  const displayProducts = catalogProducts ?? [];
  const newIn = displayProducts.filter((product) => product.newIn).slice(0, 10);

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
  const categoryTones = ["forest", "navy", "stone", "charcoal"];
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

  function imageStyle(imageFit: "cover" | "contain", imagePosition: string): CSSProperties {
    return {
      objectFit: imageFit,
      objectPosition: imagePosition || "center center",
    };
  }

  return (
    <>
      <JsonLd data={orgSchema} />
      <JsonLd data={websiteSchema} />
      <div className="wrap">
        <section className="hero">
          <div className="hero-text">
            <span className="eyebrow">CNFANS UK · Independent Clothing Store</span>
            <h1>Direct everyday clothing for the UK, Europe &amp; US.</h1>
            <p className="hero-sub">CNFANS UK (cnfans.co.uk) is an independent clothing retailer selling outerwear, hoodies, tops, trousers and matching sets directly from one item, with tracked delivery across 29 UK, European and US destinations.</p>
            <p className="hero-meta">OUTERWEAR · TOPS · BOTTOMS · CO-ORDS &amp; SETS</p>
            <div className="hero-actions">
              <Link className="btn btn-solid" href="/category/new-in" prefetch={false}>
                Shop New In
              </Link>
              <Link className="link-arrow" href="#categories" prefetch={false}>
                Explore Categories <span>→</span>
              </Link>
            </div>
          </div>
          <div
            className={homeHeroImage.imageUrl ? "hero-img has-image" : "hero-img"}
          >
            {homeHeroImage.imageUrl ? (
              <img
                className="home-image"
                src={homeHeroImage.imageUrl}
                alt={homeHeroImage.label || "CNFANS UK apparel edit"}
                data-home-visual="homeHeroImage"
                style={imageStyle(homeHeroImage.imageFit, homeHeroImage.imagePosition)}
              />
            ) : null}
            <div className="hero-collage-main">
              <span className="hero-garment hero-garment-1" />
            </div>
            <div className="hero-collage-side">
              <span className="hero-garment hero-garment-2" />
            </div>
            <div className="hero-collage-small">
              <span className="hero-garment hero-garment-3" />
            </div>
            <span className="ph-label">Apparel edit</span>
          </div>
        </section>
      </div>

      <section id="categories">
        <div className="wrap">
          <div className="sec-head">
            <div>
              <span className="eyebrow sec-head-label">Browse</span>
              <h2>Shop by category</h2>
            </div>
          </div>
          <div className="home-cat-grid">
            {homeCategoryCards.map((card, index) => {
              const imageSlot = categoryImages[index];
              return (
                <article className="home-cat-card" key={card.href}>
                  <Link className="home-cat-media" href={card.href} prefetch={false} aria-label={`Browse ${card.title}`}>
                    <div className="home-cat-frame">
                      <div className={`cat-fill tone-${categoryTones[index] || "stone"}`}>
                        {imageSlot?.imageUrl ? (
                          <img
                            className="home-image"
                            src={imageSlot.imageUrl}
                            alt={imageSlot.label || card.title}
                            data-home-visual={`categoryImages.${index}`}
                            style={imageStyle(imageSlot.imageFit, imageSlot.imagePosition)}
                          />
                        ) : null}
                      </div>
                    </div>
                  </Link>
                  <div className="home-cat-body">
                    <h3 className="home-cat-title">
                      <Link href={card.href} prefetch={false}>{card.title}</Link>
                    </h3>
                    <ul className="home-cat-subcats" aria-label={`${card.title} subcategories`}>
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

      <section id="new" className="new-section">
        <div className="wrap">
          <div className="sec-head">
            <div>
              <span className="eyebrow sec-head-label">Just landed</span>
              <h2>New in</h2>
            </div>
            <Link className="view-all" href="/category/new-in" prefetch={false}>
              Shop new in
            </Link>
          </div>
          <div className="prod-grid">
            {newIn.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </div>
      </section>

      <section className="featured">
        <div className="wrap">
          <div className="feat-grid">
            <div
              className={homeEditImage.imageUrl ? "feat-img has-image" : "feat-img"}
            >
              {homeEditImage.imageUrl ? (
                <img
                  className="home-image"
                  src={homeEditImage.imageUrl}
                  alt={homeEditImage.label || "Lookbook styling"}
                  data-home-visual="homeEditImage"
                  style={imageStyle(homeEditImage.imageFit, homeEditImage.imagePosition)}
                />
              ) : null}
              <span className="ph-label">Lookbook · styling</span>
            </div>
            <div className="feat-text">
              <span className="eyebrow">Direct retail</span>
              <h3>Order from one item with clear sizing and delivery.</h3>
              <p>Browse outerwear, tops, bottoms and matching sets with 2–3 working days normal preparation, flat measurement guidance and VAT-and-duties-included delivery across 29 UK, European and US destinations.</p>
              <Link className="btn btn-solid" href={homepage.apparelEdit.buttonHref} prefetch={false}>
                {homepage.apparelEdit.buttonText}
              </Link>
            </div>
          </div>
        </div>
      </section>

      <CustomerFeedbackCarousel items={customerFeedbackItems} />

      <section className="home-support" aria-label="Product enquiries and new arrivals">
        <div className="wrap">
          <div className="home-support-panels">
            <article className="home-support-panel">
              <h3>Product Enquiries</h3>
              <p>Questions about sizing, availability or a specific item? Message us directly.</p>
              <div className="home-support-links">
                <MetaPixelEventLink
                  className="home-support-link home-support-link-primary"
                  href={personalWhatsappUrl}
                  target="_blank"
                  rel="noreferrer"
                  eventName="ContactWhatsApp"
                  eventParams={{
                    source_page: "home",
                    placement: "homepage_personal_support",
                    button_label: "WhatsApp",
                    destination: "whatsapp_personal",
                  }}
                >
                  WhatsApp
                </MetaPixelEventLink>
                <MetaPixelEventLink
                  className="home-support-link"
                  href={personalTelegramUrl}
                  target="_blank"
                  rel="noreferrer"
                  eventName="ContactTelegram"
                  eventParams={{
                    source_page: "home",
                    placement: "homepage_personal_support",
                    button_label: "Telegram",
                    destination: "telegram_personal",
                  }}
                >
                  Telegram
                </MetaPixelEventLink>
              </div>
            </article>
            <article className="home-support-panel">
              <h3>New Arrivals</h3>
              <p>Follow our channels for new styles and product updates.</p>
              <div className="home-support-links">
                <MetaPixelEventLink
                  className="home-support-link"
                  href={links.whatsappChannelUrl}
                  target="_blank"
                  rel="noreferrer"
                  eventName="JoinWhatsAppChannel"
                  eventParams={{
                    source_page: "home",
                    placement: "homepage_new_arrival_channels",
                    button_label: "WhatsApp Channel",
                    destination: "whatsapp_channel",
                  }}
                >
                  WhatsApp Channel
                </MetaPixelEventLink>
                <MetaPixelEventLink
                  className="home-support-link"
                  href={links.telegramChannelUrl}
                  target="_blank"
                  rel="noreferrer"
                  eventName="JoinTelegramChannel"
                  eventParams={{
                    source_page: "home",
                    placement: "homepage_new_arrival_channels",
                    button_label: "Telegram Channel",
                    destination: "telegram_channel",
                  }}
                >
                  Telegram Channel
                </MetaPixelEventLink>
              </div>
            </article>
          </div>
        </div>
      </section>

    </>
  );
}
