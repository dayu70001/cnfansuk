import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { GuideCta } from "@/components/GuideCta";
import { GuideRelated } from "@/components/GuideRelated";
import { buildGuideMetadata, buildGuidePageSchemas } from "@/lib/seoPage";
import { fetchSiteSettings } from "@/lib/siteSettings";

export const revalidate = 3600;

export const metadata: Metadata = buildGuideMetadata({
  path: "/cnfans-finds",
  title: "CNFans Finds UK | Hoodies, Jackets, T-Shirts & Everyday Apparel",
  description:
    "Browse CNFans UK finds across hoodies, jackets, t-shirts, trousers and matching sets. Simple clothing discovery for UK buyers.",
});

const findGroups = [
  {
    title: "Outerwear & Jackets",
    desc: "Everyday jackets, puffer jackets, gilets, bombers and windbreakers cut for UK layering.",
    links: [
      { href: "/category/outerwear/jackets", label: "Jackets" },
      { href: "/category/outerwear/puffers", label: "Puffer Jackets" },
      { href: "/category/outerwear/gilets", label: "Gilets" },
      { href: "/category/outerwear/bomber-jackets", label: "Bomber Jackets" },
      { href: "/cnfans-jacket-finds", label: "Jacket Finds Guide" },
    ],
  },
  {
    title: "Tops, Hoodies & Knitwear",
    desc: "T-shirts, hoodies, sweatshirts, jumpers, polos and shirts for everyday rotation.",
    links: [
      { href: "/category/tops/t-shirts", label: "T-Shirts" },
      { href: "/category/tops/hoodies", label: "Hoodies" },
      { href: "/category/tops/sweatshirts", label: "Sweatshirts" },
      { href: "/category/tops/jumpers", label: "Jumpers" },
      { href: "/cnfans-hoodie-finds", label: "Hoodie Finds Guide" },
    ],
  },
  {
    title: "Bottoms & Denim",
    desc: "Straight and relaxed jeans, casual trousers, cargo trousers, joggers and shorts.",
    links: [
      { href: "/category/bottoms/jeans", label: "Jeans" },
      { href: "/category/bottoms/trousers", label: "Trousers" },
      { href: "/category/bottoms/cargo-trousers", label: "Cargo Trousers" },
      { href: "/category/bottoms/joggers", label: "Joggers" },
      { href: "/category/bottoms/shorts", label: "Shorts" },
    ],
  },
  {
    title: "Co-ords & Sets",
    desc: "Coordinated tracksuits and casual co-ords designed to wear together or split as separates.",
    links: [
      { href: "/category/co-ords-sets/tracksuits", label: "Tracksuits" },
      { href: "/category/co-ords-sets/casual-co-ords", label: "Casual Co-ords" },
      { href: "/category/co-ords-sets", label: "All Co-ords & Sets" },
      { href: "/cnfans-tracksuit-finds", label: "Tracksuit Finds Guide" },
    ],
  },
];

export default async function CnfansFindsPage() {
  const { homepage } = await fetchSiteSettings();
  const { categoryImages } = homepage;
  const groupHrefs = ["/category/outerwear", "/category/tops", "/category/bottoms", "/category/co-ords-sets"];

  return (
    <div className="seo-page">
      <JsonLd
        data={buildGuidePageSchemas({
          path: "/cnfans-finds",
          name: "CNFans Finds UK",
          description:
            "Browse practical notes on CNFans finds for hoodies, jackets, T-shirts and everyday apparel for UK shoppers.",
        })}
      />
      <header className="seo-hero">
        <p className="eyebrow">CNFANS UK guide</p>
        <h1>CNFANS Finds UK</h1>
        <p className="seo-lead">
          A practical directory of our main clothing categories — jump directly into live Outerwear, Tops, Bottoms and
          Co-ords &amp; Sets without hunting through outdated spreadsheets.
        </p>
      </header>

      <section className="seo-section">
        <h2>Browse finds by clothing type</h2>
        <div className="finds-visual-grid">
          {findGroups.map((group, index) => {
            const visual = categoryImages[index];
            return (
              <article className="finds-visual-card" key={group.title}>
                {visual?.imageUrl ? (
                  <Link className="finds-visual-media" href={groupHrefs[index] || "/category/new-in"} aria-label={`Browse ${group.title}`} prefetch={false}>
                    <img
                      src={visual.imageUrl}
                      alt={visual.label || group.title}
                      loading="lazy"
                      decoding="async"
                      style={{ objectFit: visual.imageFit, objectPosition: visual.imagePosition || "center center" }}
                    />
                  </Link>
                ) : null}
                <div className="finds-visual-body">
                  <h3>{group.title}</h3>
                  <p>{group.desc}</p>
                  <div className="seo-shop-bar">
                    {group.links.map((item) => (
                      <Link className="seo-inline-link" href={item.href} key={item.href} prefetch={false}>
                        {item.label}
                      </Link>
                    ))}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="seo-section">
        <h2>How to evaluate a find before ordering</h2>
        <p>
          New styles are added weekly in <Link href="/category/new-in" prefetch={false}>New In</Link>. Before adding a piece to your bag,
          focus on three things that decide whether you will actually wear it: flat garment measurements, fabric weight for
          the season, and how it pairs with clothes already in your wardrobe.
        </p>
        <p>
          Use our <Link href="/cnfans-size-guide" prefetch={false}>CNFANS size guide</Link> to compare against a garment you already like,
          and read our <Link href="/cnfans-qc-photos" prefetch={false}>QC &amp; pre-dispatch photo guide</Link> for what to check on
          product pages and any order-based pre-dispatch photos. For country shipping rates and carriers across the UK,
          Europe and the US, visit <Link href="/delivery" prefetch={false}>Delivery &amp; Shipping</Link>.
        </p>
      </section>

      <GuideCta browseHref="/category/new-in" browseLabel="Browse New In" />

      <GuideRelated
        links={[
          { href: "/cnfans-spreadsheet", title: "CNFans Spreadsheet UK", blurb: "Live category totals vs third-party spreadsheets." },
          { href: "/cnfans-hoodie-finds", title: "CNFans Hoodie Finds UK", blurb: "Everyday hoodies, sweatshirts and layering picks." },
          { href: "/cnfans-jacket-finds", title: "CNFans Jacket Finds UK", blurb: "Outerwear, puffers and everyday layering." },
          { href: "/cnfans-size-guide", title: "CNFans UK Size Guide", blurb: "Fit notes before you choose a size." },
        ]}
      />
    </div>
  );
}
