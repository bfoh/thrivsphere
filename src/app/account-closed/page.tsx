import type { Metadata } from "next";
import Link from "next/link";
import { NotCrisisNotice } from "@/components/NotCrisisNotice";
import { brand } from "@/data/site";

export const metadata: Metadata = { title: "Account closed", robots: { index: false, follow: false } };

/** Where a closed account ends up. It says nothing about whose it was. */
export default function AccountClosedPage() {
  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: "90px 24px 72px" }}>
      <h1 style={{ margin: "0 0 12px", fontSize: "clamp(24px,4.6vw,30px)", fontWeight: 800, color: "var(--navy)" }}>This account is closed</h1>
      <p style={{ margin: "0 0 20px", fontSize: 16, lineHeight: 1.65, color: "var(--ink)" }}>
        It can no longer be opened. If you think that&apos;s wrong, or you have a question about your record, email{" "}
        <a href={`mailto:${brand.email}`} style={{ color: "var(--teal-deep)", fontWeight: 700 }}>{brand.email}</a>.
      </p>
      <p style={{ margin: 0, fontSize: 15 }}>
        <Link href="/" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>Back to the ThriveSphere website</Link>
      </p>
      <NotCrisisNotice style={{ marginTop: 34 }} />
    </main>
  );
}
