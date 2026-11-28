import { brand, faqs, legal, policyLinks, resources, scopeOfPractice, team } from "@/data/site";
import { corePages, SITE_URL, type CorePath } from "@/lib/seo";

/**
 * /llms.txt: a plain summary of the site and its main pages for AI assistants
 * (the llms.txt convention). Few assistants read it today and search engines
 * don't need it, but it costs nothing and is built from the same data as the
 * pages, so it cannot drift from them.
 */

const link = (name: string, path: string, note?: string) => `- [${name}](${SITE_URL}${path === "/" ? "" : path})${note ? `: ${note}` : ""}`;

const MAIN: [CorePath, string][] = [
  ["/about", "About Us"],
  ["/team", "Our Team"],
  ["/services", "Our Services"],
  ["/how-it-works", "How It Works"],
  ["/pricing", "Pricing and Packages"],
  ["/book", "Book an Initial Wellbeing Consultation"],
  ["/faq", "Frequently Asked Questions"],
  ["/contact", "Contact Us"],
];

export type LlmsInput = {
  prices: { name: string; label: string }[];
  posts: { title: string; slug: string; excerpt: string }[];
};

export function llmsText({ prices, posts }: LlmsInput): string {
  const lines = [
    `# ${brand.name}`,
    "",
    `> ${corePages["/"].description}`,
    "",
    `${brand.name} is a trading name of ${legal.companyName}, registered in ${legal.jurisdiction} (company number ${legal.companyNumber}). Sessions are one-to-one, 50 minutes, online by secure video, for adults aged 18 and above. ${brand.availabilityLine}`,
    "",
    `${scopeOfPractice.isNotTitle}:`,
    "",
    ...scopeOfPractice.isNot.map((s) => `- ${s}`),
    "",
    "Not an emergency service: if someone is in immediate danger, call 999. Samaritans are free, 24/7, on 116 123.",
    "",
    `Practitioners: ${team.map((m) => `${m.name} (${m.role})`).join("; ")}.`,
    "",
    `Contact: ${brand.email}; calls ${brand.phone}; WhatsApp ${brand.whatsapp}.`,
    "",
    "## Main pages",
    "",
    ...MAIN.map(([path, name]) => link(name, path, corePages[path].description)),
    "",
    "## Prices",
    "",
    ...prices.map((p) => `- ${p.name}: ${p.label}`),
    "",
    "## Frequently asked questions",
    "",
    ...faqs.map((f) => `- ${f.q} ${f.a}`),
    "",
    "## Free guides",
    "",
    ...resources.map((r) => link(r.title, `/resources/${r.slug}`, r.seoDescription)),
    "",
  ];
  if (posts.length) {
    lines.push("## Blog", "", ...posts.map((p) => link(p.title, `/blog/${p.slug}`, p.excerpt)), "");
  }
  lines.push("## Policies", "", ...policyLinks.map((p) => link(p.label, p.href)), "");
  return lines.join("\n");
}
