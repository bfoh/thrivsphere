import { brand, legal } from "@/data/site";

/**
 * The standard ThriveSphere signature. A person gives a name, a position
 * and, if they like, their own number; the logo, other contact details and company details are filled in here, so they
 * are the same on everyone's email and change in one place.
 *
 * It is ordinary HTML once it's in an email. Each part carries a `data-card`
 * name, and only these names bring a style with them: the editor and the
 * server both rebuild the styles from this list, so no other styling or
 * picture can come in through it. Tables and inline styles because that is
 * what mail apps show reliably.
 */

const FONT = "font-family:Arial,Helvetica,sans-serif";
export const CARD_STYLES: Record<string, string> = {
  card: "border-collapse:collapse",
  body: "",
  row: "",
  logo: "padding:4px 16px 4px 0;vertical-align:middle;border-right:2px solid #3d8a8a",
  text: `padding:4px 0 4px 16px;vertical-align:middle;${FONT}`,
  name: `${FONT};font-size:16px;line-height:1.3;font-weight:bold;color:#1f3a5f`,
  position: `${FONT};font-size:13px;line-height:1.4;color:#560d86`,
  contact: `${FONT};font-size:13px;line-height:1.6;color:#2b3a4d`,
  link: "color:#235f5f;text-decoration:none",
  legal: `${FONT};max-width:520px;padding-top:10px;font-size:11px;line-height:1.5;color:#5d7089`,
};
/** Which tag each part may be. */
export const CARD_TAGS: Record<string, string> = { card: "table", body: "tbody", row: "tr", logo: "td", text: "td", name: "div", position: "div", contact: "div", link: "a", legal: "div" };

/** The part's name, if this really is that part. */
export const cardPart = (tag: string, name: string | null | undefined): string | null => (name && Object.hasOwn(CARD_TAGS, name) && CARD_TAGS[name] === tag.toLowerCase() ? name : null);

export const LOGO = {
  src: `${(process.env.NEXT_PUBLIC_SITE_URL ?? "https://thrivsphere.org").replace(/\/$/, "")}/images/email/signature-logo.png`,
  alt: "ThriveSphere Mental Wellbeing",
  width: "152",
  height: "42",
  style: "display:block;width:152px;min-width:112px;height:auto;border:0",
};

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export type CardDetails = { name: string; position: string; /** Their own number. Blank means the business one. */ phone: string };
export const CARD_LIMIT = 100;

/** One line each: no line breaks or hidden characters. */
export const tidyDetail = (v: unknown) => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, CARD_LIMIT).trim() : "");

/** A number as a phone would dial it, or null if it isn't one. */
export function dialable(phone: string): string | null {
  const digits = phone.replace(/\(0\)/, "").replace(/[\s().-]/g, "");
  return /^\+?\d{6,15}$/.test(digits) ? digits : null;
}

export function signatureCard({ name, position, phone }: CardDetails, address: string): string {
  const part = (key: string, inner: string, extra = "") => `<${CARD_TAGS[key]} data-card="${key}"${extra}>${inner}</${CARD_TAGS[key]}>`;
  const link = (href: string, words: string) => part("link", escapeHtml(words), ` href="${escapeHtml(href)}"`);
  const dial = dialable(phone || brand.phoneIntl);
  const number = dial ? link(`tel:${dial}`, phone || brand.phone) : escapeHtml(phone);
  const text = [
    part("name", escapeHtml(name || brand.name)),
    position && part("position", escapeHtml(position)),
    part("contact", `${number} &middot; ${link("https://thrivsphere.org/", "thrivsphere.org")}`),
    part("contact", link(`mailto:${address}`, address)),
  ];
  const logo = `<img src="${escapeHtml(LOGO.src)}" alt="${LOGO.alt}">`;
  return (
    part("card", part("body", part("row", part("logo", logo) + part("text", text.filter(Boolean).join(""))))) +
    part("legal", escapeHtml(`${legal.statement} Registered office: ${legal.registeredOffice}.`))
  );
}
