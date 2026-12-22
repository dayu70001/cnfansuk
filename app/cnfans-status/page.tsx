import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { buildGuideMetadata, buildGuidePageSchemas } from "@/lib/seoPage";

const pageDescription =
  "Looking for a CNFans status update? See our latest dated DNS and browser check for CNFans.com, what technical errors can and cannot establish, and independent UK clothing options.";

export const metadata: Metadata = buildGuideMetadata({
  path: "/cnfans-status",
  title: "Is CNFans Down? Website Status & Updates",
  description: pageDescription,
});

const checkedDate = "2026-12-09";
const checkedTimestampUtc = "2026-12-09 14:27 UTC";

const questions = [
  {
    question: "Can this check confirm that CNFans.com has shut down permanently?",
    answer:
      "No. Missing public A/AAAA DNS records or a failed HTTPS connection in one test environment does not establish permanent closure, nor does it show whether the operator is using a different domain or regional route. Check announcements from the operator's own verified channels for official updates.",
  },
  {
    question: "What should I do if a CNFans product link does not open?",
    answer:
      "A product link may have expired, moved, or encountered a DNS or regional access problem. Check the original source and current listing details; a failed link alone does not prove an entire business has closed.",
  },
  {
    question: "Can CNFANS.co.uk help recover a CNFans.com account, wallet or order?",
    answer:
      "No. CNFANS.co.uk is an independent clothing retailer, not CNFans.com or an official successor, and has no access to another platform's accounts, balances, warehouse items or order history.",
  },
];

const schemas = [
  ...buildGuidePageSchemas({
    path: "/cnfans-status",
    name: "CNFans Website Status",
    description: pageDescription,
  }),
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: questions.map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  },
];

export default function CnfansStatusPage() {
  return (
    <div className="seo-page">
      <JsonLd data={schemas} />
      <header className="seo-hero">
        <p className="eyebrow">CNFANS UK information</p>
        <h1>Is CNFans Down? What We Know About the Website Status</h1>
        <p className="seo-lead">
          A dated record of our latest technical check on CNFans.com, its exact limitations, and how CNFANS.co.uk operates
          as an independent clothing store.
        </p>
      </header>

      <section className="seo-status-card" aria-labelledby="current-status-heading">
        <h2 id="current-status-heading" style={{ margin: "0 0 14px", fontSize: "18px" }}>
          Latest Recorded Check
        </h2>
        <dl className="seo-status-meta">
          <div>
            <dt>Target checked</dt>
            <dd>
              <a href="https://cnfans.com/" target="_blank" rel="noreferrer">https://cnfans.com/</a>
            </dd>
          </div>
          <div>
            <dt>Last checked</dt>
            <dd>
              <time dateTime={checkedDate}>9 December 2026</time> ({checkedTimestampUtc})
            </dd>
          </div>
          <div>
            <dt>Public DNS (Cloudflare)</dt>
            <dd>No A/AAAA record on apex; NXDOMAIN on www</dd>
          </div>
          <div>
            <dt>Browser / HTTPS check</dt>
            <dd>Unreachable (ERR_CONNECTION_CLOSED)</dd>
          </div>
        </dl>
      </section>

      <section className="seo-section">
        <h2>What our 9 December 2026 check observed</h2>
        <p>
          <strong>Last checked: <time dateTime={checkedDate}>9 December 2026</time> ({checkedTimestampUtc}).</strong>{" "}
          Public DNS lookups via Cloudflare DNS-over-HTTPS showed active Cloudflare nameservers for{" "}
          <code>cnfans.com</code>, but returned no active A or AAAA web address records on the apex domain and{" "}
          <code>NXDOMAIN</code> for <code>www.cnfans.com</code>. Direct HTTPS and headless Chrome navigation to{" "}
          <a href="https://cnfans.com/" target="_blank" rel="noreferrer">https://cnfans.com/</a> from our test environment
          closed at the network/TLS handshake (<code>ERR_CONNECTION_CLOSED</code>) without rendering an HTTP page.
        </p>
        <p>
          <strong>Limitations of this check:</strong> this records a single point-in-time technical check from one test
          environment alongside a public DNS query. It does not establish whether visitors on other networks can reach an
          alternate domain, why DNS records were absent, or whether the service has closed permanently. We could not verify
          an official status announcement during this check. Never share login or recovery details with an unrelated site.
        </p>
        <p>
          <em>Historical note (not current status):</em> in an earlier check on{" "}
          <time dateTime="2026-11-28">28 November 2026</time>, an external page-check service received an HTTP 502 Bad
          Gateway response from <code>cnfans.com</code>. If you are troubleshooting an individual saved URL, read our{" "}
          <Link href="/cnfans-dead-links" prefetch={false}>dead-links troubleshooting guide</Link>.
        </p>
      </section>

      <section className="seo-section">
        <h2>Is CNFANS.co.uk the same website as CNFans.com?</h2>
        <p>
          No. CNFANS.co.uk is an independent clothing retailer with its own catalogue, customer service and order process.
          It is not an official replacement or successor to CNFans.com, and cannot access, transfer or retrieve another
          service&rsquo;s account, wallet, warehouse stock, refund or order history.
        </p>
      </section>

      <section className="seo-section">
        <h2>Independent clothing shopping options</h2>
        <p>
          If you are looking for a separate direct-retail clothing store serving the UK, Europe and the US, explore how our{" "}
          <Link href="/cnfans-alternative" prefetch={false}>direct-shopping model works</Link>, browse the live{" "}
          <Link href="/category/new-in" prefetch={false}>New In clothing catalogue</Link>, or view live category totals in our{" "}
          <Link href="/cnfans-spreadsheet" prefetch={false}>CNFans spreadsheet &amp; catalogue guide</Link>.
        </p>
      </section>

      <section className="seo-section" id="frequently-asked-questions">
        <h2>Frequently Asked Questions</h2>
        <div className="seo-faq-list">
          {questions.map(({ question, answer }, index) => (
            <details className="seo-faq-item" key={question} open={index === 0}>
              <summary>{question}</summary>
              <div className="seo-faq-answer">
                <p>{answer}</p>
              </div>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
