import type { Metadata } from "next";
import { policies } from "@/data/policies";
import { brand, resources } from "@/data/site";

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://thrivsphere.org";

/** The suffix the root layout's title template adds to every page but the homepage. */
export const TITLE_SUFFIX = ` — ${brand.name}`;

/**
 * The site's preview picture (`src/app/opengraph-image.tsx`). A page that sets
 * `openGraph` loses the layout's picture along with the rest, so it is named
 * here. A page with an `opengraph-image` file of its own (blog posts) must set
 * `ownImage`: a configured picture replaces the file's, it does not give way.
 */
const PREVIEW_IMAGE = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  type: "image/png",
  alt: `${brand.name}: ${brand.tagline}`,
};

/** The blog feed, advertised from every page so feed readers and crawlers find it. */
const FEED = { "application/rss+xml": [{ url: "/blog/rss.xml", title: `${brand.name} blog` }] };

export type PageSeo = {
  /** The page's own title. The layout adds " — ThriveSphere Wellbeing" unless `absolute`. */
  title: string;
  description: string;
  /** Site-relative, starting with "/". The page's canonical address and og:url. */
  path: string;
  /** Use the title as written, without the brand suffix (the homepage). */
  absolute?: boolean;
  type?: "website" | "article";
  /** The page has its own `opengraph-image` file, so the site's picture is not named. */
  ownImage?: boolean;
  /** Article fields for og: published and modified times, section and authors. */
  article?: { publishedTime?: string; modifiedTime?: string; section?: string; authors?: string[] };
};

/** Google shows about this many characters of a title before cutting it short. */
export const TITLE_MAX = 65;

/**
 * Whether the title goes without the brand suffix: the homepage, and any page
 * whose title would otherwise be cut short in search results (a long blog
 * title, say). The brand still shows beside the result, from the site name.
 */
function isAbsolute(page: Pick<PageSeo, "title" | "absolute">): boolean {
  return !!page.absolute || page.title.length + TITLE_SUFFIX.length > TITLE_MAX;
}

/** The title as it appears in the browser tab and in search results. */
export function fullTitle(page: Pick<PageSeo, "title" | "absolute">): string {
  return isAbsolute(page) ? page.title : `${page.title}${TITLE_SUFFIX}`;
}

/**
 * Search and sharing metadata for one public page.
 *
 * Next merges metadata shallowly: a page that sets `openGraph` replaces the
 * layout's whole `openGraph`, and a page that sets none inherits the
 * homepage's title and description. Before this helper existed, every page
 * shared the homepage's preview when posted on WhatsApp, LinkedIn or anywhere
 * else. So every page sets all of it, through here.
 *
 * The preview picture is the site's own (`PREVIEW_IMAGE`) unless the page has
 * an `opengraph-image` file of its own.
 */
export function pageMetadata(page: PageSeo): Metadata {
  const { title, description, path } = page;
  const images = page.ownImage ? {} : { images: [PREVIEW_IMAGE] };
  // Shared cards show the site name separately (og:site_name), so the title goes without it.
  const shareTitle = title;
  const openGraph: Metadata["openGraph"] =
    page.type === "article"
      ? {
          type: "article",
          siteName: brand.name,
          locale: "en_GB",
          url: path,
          title: shareTitle,
          description,
          ...images,
          ...page.article,
        }
      : { type: "website", siteName: brand.name, locale: "en_GB", url: path, title: shareTitle, description, ...images };
  return {
    title: isAbsolute(page) ? { absolute: title } : title,
    description,
    alternates: { canonical: path, types: FEED },
    openGraph,
    twitter: { card: "summary_large_image", title: shareTitle, description, ...images },
  };
}

/**
 * Titles and descriptions for the main pages (launch checklist §5: "Update
 * page titles, descriptions and relevant search keywords").
 *
 * Titles lead with what people search for, then the brand; at most 65
 * characters with the suffix. Descriptions say what the page offers, who it
 * is for and the next step, in about 150 characters, which is roughly what
 * Google shows. `seo.test.ts` holds both limits.
 */
export const corePages = {
  "/": {
    path: "/",
    absolute: true,
    title: `${brand.name} — Online Support from Mental Health Nurses`,
    description:
      "Professional, compassionate online wellbeing support for adults 18+ from experienced Registered Mental Health Nurses. Non-clinical; not an emergency service.",
  },
  "/about": {
    path: "/about",
    title: "About Our Nurse-Led Wellbeing Service",
    description:
      "ThriveSphere Wellbeing offers compassionate, personalised online wellbeing support for adults 18+, led by experienced Registered Mental Health Nurses.",
  },
  "/team": {
    path: "/team",
    title: "Our Registered Mental Health Nurses",
    description:
      "Meet Patience Barning T and Lucy John, the experienced Registered Mental Health Nurses who provide ThriveSphere's online wellbeing support for adults.",
  },
  "/services": {
    path: "/services",
    title: "Online Wellbeing Services for Adults",
    description:
      "Online wellbeing support for adults 18+: Wellbeing Needs Reviews, emotional support, coping skills, resilience and workplace wellbeing, led by nurses.",
  },
  "/how-it-works": {
    path: "/how-it-works",
    title: "How Online Wellbeing Sessions Work",
    description:
      "How it works: enquire or book, have a 50-minute Initial Wellbeing Needs Review, agree an action plan, then continue with online support and progress reviews.",
  },
  "/pricing": {
    path: "/pricing",
    title: "Wellbeing Session Prices and Packages",
    description:
      "Clear prices for online wellbeing support: the Initial Wellbeing Needs Review, 50-minute individual sessions, and optional four- and six-session packages.",
  },
  "/book": {
    path: "/book",
    title: "Book Your Initial Wellbeing Consultation",
    description:
      "Book a 50-minute Initial Wellbeing Consultation online or request a callback. Flexible appointments, including evenings and weekends, subject to availability.",
  },
  "/faq": {
    path: "/faq",
    title: "FAQs About Online Wellbeing Support",
    description:
      "Common questions about ThriveSphere's online wellbeing support: who it is for, our nurses, sessions, packages, appointment times, confidentiality and urgent help.",
  },
  "/resources": {
    path: "/resources",
    title: "Free Wellbeing Guides and Exercises",
    description:
      "Free wellbeing guides and exercises: grounding, a calming breath practice, healthy boundaries, self-worth, a weekly planner, and where to find specialist help.",
  },
  "/contact": {
    path: "/contact",
    title: "Contact Our Wellbeing Team",
    description:
      "Contact ThriveSphere Wellbeing in confidence by message, email, phone or WhatsApp, or find emergency and specialist support if you need help right now.",
  },
  "/blog": {
    path: "/blog",
    title: "Wellbeing Blog: Insights and Guidance",
    description:
      "Practical, gentle wellbeing articles from ThriveSphere Wellbeing on resilience, relationships, mindfulness, life transitions and everyday self-care.",
  },
} satisfies Record<string, PageSeo>;

export type CorePath = keyof typeof corePages;

export function coreMetadata(path: CorePath): Metadata {
  return pageMetadata(corePages[path]);
}

/**
 * A policy page: its own title, its own description (the policy's opening
 * paragraph, in the owner's words) and its own canonical address.
 *
 * Every public page must name itself as canonical. A page that names another
 * address — as all of them once named the homepage, through the root layout —
 * tells Google it is a duplicate of that address, and it is left out of search.
 */
export function policyMetadata(slug: string): Metadata {
  const p = policies[slug];
  return pageMetadata({ path: `/${slug}`, title: p.title, description: p.intro });
}

/** One Resource Centre guide. A missing slug gets no canonical: the page is a 404. */
export function resourceMetadata(slug: string): Metadata {
  const r = resources.find((x) => x.slug === slug);
  if (!r) return { title: "Resource not found", robots: { index: false, follow: false } };
  return pageMetadata({ path: `/resources/${r.slug}`, title: r.title, description: r.seoDescription, type: "article" });
}
