import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { GuideCta } from "@/components/GuideCta";
import { GuideRelated } from "@/components/GuideRelated";
import { BUSINESS_POLICY } from "@/lib/businessPolicy";
import { buildGuideMetadata, buildGuidePageSchemas } from "@/lib/seoPage";

const PAGE_DESCRIPTION =
  "Learn how CNFANS UK quality checks work: what to inspect on product listings before ordering, and what to look for if pre-dispatch photos, videos or measurements are shared for your order.";

export const metadata: Metadata = buildGuideMetadata({
  path: "/cnfans-qc-photos",
  title: "CNFans QC & Pre-Dispatch Photos Guide | CNFans UK",
  description: PAGE_DESCRIPTION,
});

const inspectionChecklist = [
  {
    title: "Measurements & cut",
    text: "Compare chest width, shoulder seam, back length or waist against a garment you already wear — size labels alone vary across silhouettes.",
  },
  {
    title: "Stitching, seams & closures",
    text: "Inspect zip alignment, cuff ribbing, pocket seams, hems and collar shape for tidy construction and symmetry.",
  },
  {
    title: "Surface texture & structure",
    text: "Look at overall drape, knit finish, denim wash consistency or puffer baffle evenness across multiple photos rather than a single thumbnail.",
  },
  {
    title: "Colour under real light",
    text: "Screen calibration and studio lighting shift shades subtly. Compare multiple angles before making a final decision.",
  },
];

export default function CnfansQcPhotosPage() {
  return (
    <div className="seo-page">
      <JsonLd
        data={buildGuidePageSchemas({
          path: "/cnfans-qc-photos",
          name: "CNFans QC & Pre-Dispatch Photos Guide",
          description: PAGE_DESCRIPTION,
        })}
      />
      <header className="seo-hero">
        <p className="eyebrow">CNFANS UK guide</p>
        <h1>CNFANS QC &amp; Pre-Dispatch Photos Guide</h1>
        <p className="seo-lead">
          &ldquo;QC&rdquo; stands for quality check. This guide explains what to check on product listings before ordering,
          and what to look for when pre-dispatch photos, videos or measurements are shared for an order.
        </p>
        <nav className="seo-toc" aria-label="QC guide sections">
          <a href="#two-stage-check">How checks work here</a>
          <a href="#inspection-checklist">4-point checklist</a>
          <a href="#category-qc-guides">Checks by garment type</a>
          <a href="#before-dispatch">Flagging an issue early</a>
        </nav>
      </header>

      <section className="seo-section" id="two-stage-check">
        <h2>Listing checks and order-based pre-dispatch photos</h2>
        <div className="seo-callout-grid">
          <article className="seo-callout-card">
            <h3>Stage 1 · Before you order</h3>
            <p>
              Every product page shows listing images, available size options and product details. Compare cut and
              measurements with our <Link href="/cnfans-size-guide" prefetch={false}>size guide</Link>, and message our team if you are
              between sizes or unsure how a piece layers.
            </p>
          </article>
          <article className="seo-callout-card">
            <h3>Stage 2 · After preparation, before dispatch</h3>
            <p>
              Normal preparation or production takes {BUSINESS_POLICY.preparationEstimate}.{" "}
              {BUSINESS_POLICY.preDispatchReviewStatement} Where pre-dispatch confirmation has been agreed for a specific
              order, we follow that arrangement. {BUSINESS_POLICY.referenceImageBoundary}
            </p>
          </article>
        </div>
      </section>

      <section className="seo-section" id="inspection-checklist">
        <h2>Four details to inspect in every check</h2>
        <div className="seo-callout-grid">
          {inspectionChecklist.map((item) => (
            <article className="seo-callout-card" key={item.title}>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="seo-section" id="category-qc-guides">
        <h2>What to look for by garment type</h2>
        <div className="first-party-table-wrap">
          <table className="first-party-table seo-text-table">
            <caption>Key inspection points by clothing category</caption>
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Priority visual &amp; fit checks</th>
                <th scope="col">Detailed guide</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Hoodies &amp; sweatshirts</th>
                <td>Chest width, shoulder drop, ribbed cuff finish, hood shape and graphic alignment.</td>
                <td><Link href="/cnfans-hoodie-qc" prefetch={false}>Hoodie QC guide</Link></td>
              </tr>
              <tr>
                <th scope="row">Puffer jackets</th>
                <td>Even baffle distribution, zip track alignment, collar structure and armhole ease.</td>
                <td><Link href="/cnfans-puffer-qc" prefetch={false}>Puffer QC guide</Link></td>
              </tr>
              <tr>
                <th scope="row">Everyday jackets</th>
                <td>Shoulder seam balance, sleeve cuff finish, pocket symmetry and lining smoothness.</td>
                <td><Link href="/cnfans-jacket-qc" prefetch={false}>Jacket QC guide</Link></td>
              </tr>
              <tr>
                <th scope="row">Fit from flat photos</th>
                <td>Why camera angle can distort width and how to combine flat photos with measurements.</td>
                <td><Link href="/cnfans-qc-photos-fit" prefetch={false}>QC photos &amp; fit</Link></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="seo-section" id="before-dispatch">
        <h2>If you spot a concern before dispatch</h2>
        <p>
          If photos, video or measurements are shared for your order and a detail looks wrong, reply promptly in your order
          conversation before shipment. Raising a question early is always faster than resolving an exchange after delivery.
        </p>
        <p>
          For shipping rates, carrier options and transit estimates, visit{" "}
          <Link href="/delivery" prefetch={false}>Delivery &amp; Shipping</Link>. For ordering and WhatsApp confirmation steps, read{" "}
          <Link href="/how-to-order" prefetch={false}>How to Order</Link>.
        </p>
      </section>

      <GuideCta browseHref="/category/new-in" browseLabel="Browse New In" />

      <GuideRelated
        links={[
          { href: "/cnfans-hoodie-qc", title: "Hoodie Quality Check Guide", blurb: "Check seams, cuffs, prints and hood structure." },
          { href: "/cnfans-puffer-qc", title: "Puffer Jacket QC Guide", blurb: "Inspect baffles, zips, loft and sleeve proportions." },
          { href: "/cnfans-product-photos-vs-qc-photos", title: "Product Photos vs QC Photos", blurb: "How listing images differ from pre-dispatch item photos." },
          { href: "/cnfans-size-guide", title: "CNFans UK Size Guide", blurb: "Flat-lay measurement method for every category." },
        ]}
      />
    </div>
  );
}
