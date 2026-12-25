import type { Metadata } from "next";
import Link from "next/link";
import { listEnquiries } from "@/lib/queries/staff-enquiries";
import { Section, Empty } from "@/components/admin/RecordUI";
import { categoryLabel, statusLabel } from "@/lib/enquiry-rules";
import { PageHeader, Tabs } from "@/components/admin/ui";

export const metadata: Metadata = { title: "Enquiries", robots: { index: false, follow: false } };

const dt = (v: Date) =>
  v.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const STATUS_COLOUR: Record<string, string> = {
  new: "var(--a-danger)",
  in_progress: "var(--teal-deep)",
  awaiting_client: "var(--a-gold)",
};

/**
 * The enquiry and callback queue (IT handover §16.4, §19).
 *
 * Open enquiries first: New, In progress and Awaiting client. Opening the
 * page is logged, like every other confidential list.
 */
export default async function EnquiriesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const showAll = (await searchParams).show === "all";
  const rows = await listEnquiries(showAll);

  return (
    <div className="adm-page">
      <PageHeader
        title="Enquiries"
        description="Messages from the contact form and callback requests from the Book page. The email ThriveSphere gets for each one carries only its reference; the details are here. Everything here is logged."
        actions={
          <Tabs
            label="Which enquiries"
            items={[
              { label: "Open", href: "/admin/enquiries", active: !showAll },
              { label: "All", href: "/admin/enquiries?show=all", active: showAll },
            ]}
          />
        }
      />

      <Section title={showAll ? "All enquiries" : "Open enquiries"} subtitle={`${rows.length} ${showAll ? "shown, newest first" : "waiting on ThriveSphere or the enquirer"}`}>
        {rows.length === 0 ? (
          <Empty>{showAll ? "No enquiries yet." : "Nothing open. New enquiries and callback requests appear here."}</Empty>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {rows.map((e) => (
              <Link
                key={e.id}
                href={`/admin/enquiries/${e.id}`}
                style={{ display: "block", border: "1px solid var(--a-line)", borderRadius: 12, padding: "13px 17px", textDecoration: "none", color: "inherit" }}
              >
                <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 13.5, letterSpacing: "0.03em", color: "var(--navy)" }}>{e.reference}</strong>
                  <span style={{ fontSize: 13.5, fontWeight: 700, color: "var(--ink)" }}>{e.name}</span>
                  <span style={{ fontSize: 12.5, color: "var(--navy-soft)" }}>{categoryLabel(e.category)}</span>
                  {e.clientId && <span style={{ fontSize: 12, fontWeight: 700, color: "var(--teal-deep)" }}>existing client</span>}
                  <span style={{ marginLeft: "auto", fontSize: 12.5, fontWeight: 800, color: STATUS_COLOUR[e.status] ?? "var(--navy-soft)" }}>
                    {statusLabel(e.status)}
                  </span>
                </div>
                <div style={{ marginTop: 4, display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12.5, color: "var(--navy-soft)" }}>
                  <span>Received {dt(e.createdAt)}</span>
                  <span>{e.assigneeName || e.assigneeEmail ? `With ${e.assigneeName || e.assigneeEmail}` : "Not assigned"}</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}
