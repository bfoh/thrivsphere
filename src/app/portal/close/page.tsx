import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CloseAccountForm } from "@/components/portal/CloseAccountForm";
import { NotCrisisNotice } from "@/components/NotCrisisNotice";
import { whatClosingMeans } from "@/lib/close-account";
import { CLOSE_AGREE, CLOSE_TITLE, closingWords } from "@/lib/close-account-words";
import { getCurrentActor } from "@/lib/session";

export const metadata: Metadata = { title: CLOSE_TITLE, robots: { index: false, follow: false } };

/**
 * Where a client deletes their account. Also the web address Google Play asks
 * for, so it is open to someone who never finished registering.
 */
export default async function CloseAccountPage() {
  const actor = await getCurrentActor();
  if (!actor) redirect("/sign-in");
  if (actor.status !== "active") redirect("/account-closed");
  if (actor.role !== "client") redirect("/admin");
  const { warnings, facts } = closingWords(await whatClosingMeans(actor.clientId, new Date()));

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: "40px 24px 72px" }}>
      <h1 style={{ margin: "0 0 22px", fontSize: "clamp(24px,4.6vw,30px)", fontWeight: 800, color: "var(--navy)" }}>{CLOSE_TITLE}</h1>
      {warnings.length > 0 && (
        <ul style={{ margin: "0 0 18px", padding: "16px 20px", listStyle: "none", display: "flex", flexDirection: "column", gap: 10, borderRadius: 12, background: "rgba(180,85,63,0.07)", border: "1px solid rgba(180,85,63,0.25)" }}>
          {warnings.map((w) => <li key={w} style={{ fontSize: 15, lineHeight: 1.6, color: "var(--ink)" }}>{w}</li>)}
        </ul>
      )}
      <div className="card" style={{ padding: 28 }}>
        {facts.map((f) => (
          <div key={f.heading} style={{ marginBottom: 18 }}>
            <h2 style={{ margin: "0 0 4px", fontSize: 16.5, fontWeight: 800, color: "var(--navy)" }}>{f.heading}</h2>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: "var(--ink)" }}>{f.text}</p>
          </div>
        ))}
        <CloseAccountForm agree={CLOSE_AGREE} label={CLOSE_TITLE} />
      </div>
      <p style={{ margin: "20px 0 0", fontSize: 14.5 }}>
        <Link href="/portal" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>Keep my account</Link>
      </p>
      <NotCrisisNotice style={{ marginTop: 30 }} />
    </div>
  );
}
