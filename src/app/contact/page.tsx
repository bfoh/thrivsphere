import type { Metadata } from "next";
import { JsonLd } from "@/components/JsonLd";
import { coreGraph, ids } from "@/lib/structured-data";
import { coreMetadata } from "@/lib/seo";
import { PageShell } from "@/components/PageShell";
import { NotCrisisNotice } from "@/components/NotCrisisNotice";
import { SignpostList } from "@/components/SignpostList";
import { EnquiryForm } from "@/components/EnquiryForm";
import { Icon } from "@/components/icons";
import { WhatsAppLink } from "@/components/WhatsAppLink";
import Link from "next/link";
import { bookCta, brand, legal } from "@/data/site";

export const metadata: Metadata = coreMetadata("/contact");

export default function ContactPage() {
  const graph = coreGraph("/contact", {
    type: "ContactPage",
    extra: { about: { "@id": ids.organisation }, mainEntity: { "@id": ids.organisation } },
  });

  return (
    <PageShell
      eyebrow="Contact Us"
      watermark="Contact"
      title="Get in touch, in confidence"
      intro="Send us a general enquiry and we'll be in touch. Please don't include detailed health information in your message — we'll talk about that privately."
    >
      <JsonLd data={graph} />
      <NotCrisisNotice style={{ marginBottom: 34 }} />

      <div className="support-grid" style={{ display: "grid", gridTemplateColumns: "1.15fr 0.85fr", gap: 26 }}>
        <EnquiryForm />

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div className="card" style={{ padding: 24 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 18, color: "var(--navy)", display: "flex", alignItems: "center", gap: 8 }}>
              <Icon name="mail" size={20} stroke="var(--teal)" /> Email us
            </h2>
            <a
              href={`mailto:${brand.email}`}
              style={{ fontSize: 15.5, fontWeight: 700, color: "var(--teal-deep)", textDecoration: "none" }}
            >
              {brand.email}
            </a>
            <p style={{ margin: "12px 0 0", fontSize: 13.5, lineHeight: 1.55, color: "var(--navy-soft)" }}>
              Please don&apos;t send sensitive personal details by email — ordinary email is not a
              secure channel. Share only what you need to, and we&apos;ll arrange a secure way to
              talk.
            </p>
          </div>

          <div className="card" style={{ padding: 24 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 18, color: "var(--navy)", display: "flex", alignItems: "center", gap: 8 }}>
              <Icon name="phone" size={20} stroke="var(--teal)" /> Call us
            </h2>
            <a
              href={`tel:${brand.phoneIntl.replace(/\s/g, "")}`}
              style={{ fontSize: 15.5, fontWeight: 700, color: "var(--teal-deep)", textDecoration: "none" }}
            >
              {brand.phone}
            </a>
            <p style={{ margin: "12px 0 0", fontSize: 13.5, lineHeight: 1.55, color: "var(--navy-soft)" }}>
              For general enquiries and arranging appointments. This is not an emergency line: if you
              need urgent help, call 999 or Samaritans on 116 123.
            </p>
          </div>

          <div className="card" style={{ padding: 24 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 18, color: "var(--navy)", display: "flex", alignItems: "center", gap: 8 }}>
              <Icon name="heart" size={20} stroke="var(--gold)" /> Arranging an appointment
            </h2>
            <p style={{ margin: "0 0 14px", fontSize: 14.5, lineHeight: 1.6, color: "var(--ink)" }}>
              {brand.availabilityLine} Book online by creating an account, or ask us to arrange a
              time for you by enquiry form, email, phone or WhatsApp.
            </p>
            <Link href={bookCta.href} className="pill pill-gold" style={{ padding: "10px 20px", fontSize: 13.5 }}>
              {bookCta.label} <Icon name="arrow" size={16} />
            </Link>
          </div>

          <WhatsAppLink />

          <div className="card" style={{ padding: 24 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 18, color: "var(--navy)", display: "flex", alignItems: "center", gap: 8 }}>
              <Icon name="compass" size={20} stroke="var(--teal)" /> Where we work
            </h2>
            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.6, color: "var(--ink)" }}>
              {brand.location}. All sessions are delivered online by secure video, so you can access
              support from anywhere in the UK.
            </p>
          </div>

          <div className="card" style={{ padding: 24 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 18, color: "var(--navy)", display: "flex", alignItems: "center", gap: 8 }}>
              <Icon name="users" size={20} stroke="var(--teal)" /> Who we support
            </h2>
            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.6, color: "var(--ink)" }}>
              {brand.audienceLine} We do not currently provide services to under-18s.
            </p>
          </div>

          <div className="card" style={{ padding: 24 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 18, color: "var(--navy)", display: "flex", alignItems: "center", gap: 8 }}>
              <Icon name="shield" size={20} stroke="var(--teal)" /> Who we are
            </h2>
            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.6, color: "var(--ink)" }}>
              {brand.name} is a trading name of {legal.companyName}, registered in{" "}
              {legal.jurisdiction}, company number {legal.companyNumber}.
            </p>
          </div>
        </div>
      </div>

      <h2 style={{ margin: "52px 0 6px", fontSize: 26, fontWeight: 800, color: "var(--navy)" }}>
        Where else you can turn
      </h2>
      <p style={{ margin: "0 0 26px", fontSize: 15.5, lineHeight: 1.6, color: "var(--ink)", maxWidth: 700 }}>
        If what you need sits outside what ThriveSphere offers, these organisations can help. We will
        always help you find the right support — signposting is part of what we do.
      </p>
      <SignpostList />
    </PageShell>
  );
}
