import Link from "next/link";
import { PageShell } from "@/components/PageShell";
import { PillButton } from "@/components/PillButton";
import { bookCta } from "@/data/site";

/**
 * The page for an address that does not exist (or a post that has been taken
 * down). It still returns a 404, which Next marks noindex, but instead of a
 * dead end it points to the places people usually look for.
 */
const places = [
  { label: "Our Services", href: "/services" },
  { label: "Pricing", href: "/pricing" },
  { label: "Resource Centre", href: "/resources" },
  { label: "Blog", href: "/blog" },
  { label: "FAQ", href: "/faq" },
  { label: "Contact Us", href: "/contact" },
];

export default function NotFound() {
  return (
    <PageShell eyebrow="Page not found" watermark="404" title="We can't find that page" intro="The page may have moved, or the address may be mistyped. These links may help.">
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexWrap: "wrap", gap: 12 }}>
        {places.map((p) => (
          <li key={p.href}>
            <Link href={p.href} className="card" style={{ display: "inline-block", padding: "12px 18px", fontWeight: 700, color: "var(--teal-deep)", textDecoration: "none" }}>
              {p.label}
            </Link>
          </li>
        ))}
      </ul>
      <div style={{ marginTop: 32 }}>
        <PillButton variant="gold" size="lg" href={bookCta.href} icon="arrow">
          {bookCta.label}
        </PillButton>
      </div>
    </PageShell>
  );
}
