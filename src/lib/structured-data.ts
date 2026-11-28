import { brand, faqs, homeTopics, legal, team, type Service, type TeamMember } from "@/data/site";
import { corePages, SITE_URL, type CorePath } from "@/lib/seo";
import { TEAM_AUTHOR } from "@/lib/blog-rules";

/**
 * Structured data (schema.org JSON-LD) for the public pages.
 *
 * Search engines and AI assistants read this to learn who runs the site, who
 * the practitioners are, what is offered and at what price, without having to
 * infer it from the layout. Every page carries the organisation and the
 * website, its own WebPage and breadcrumb, and the things that page is about.
 * Nodes refer to each other by stable `@id`s, so the pages add up to one
 * connected description of ThriveSphere.
 *
 * Pure: facts come from `src/data/site.ts` or from what the page already
 * loaded (services, prices, posts), so nothing is typed twice. Wording stays
 * non-clinical, as everywhere else on the site.
 */

type Node = Record<string, unknown>;

/** An absolute address for a site path; the homepage matches its canonical. */
export const abs = (path: string) => (path === "/" ? SITE_URL : `${SITE_URL}${path}`);

export const ids = {
  organisation: `${SITE_URL}/#organisation`,
  website: `${SITE_URL}/#website`,
  logo: `${SITE_URL}/#logo`,
  person: (slug: string) => `${SITE_URL}/team#${slug}`,
  service: (slug: string) => `${SITE_URL}/services#${slug}`,
  page: (path: string) => `${abs(path)}#webpage`,
  breadcrumb: (path: string) => `${abs(path)}#breadcrumb`,
  article: (path: string) => `${abs(path)}#article`,
};

const ref = (id: string) => ({ "@id": id });
const tel = (n: string) => n.replace(/\s/g, "");
const LANGUAGE = "en-GB";
const UK = { "@type": "Country", name: "United Kingdom" };
const NMC = { "@type": "Organization", name: "Nursing and Midwifery Council", url: "https://www.nmc.org.uk" };
const PREVIEW_IMAGE = `${SITE_URL}/opengraph-image`;

const founder = team.find((m) => m.role.startsWith("Founder"));

/**
 * Other names people search for. The web address is spelt "thrivsphere"
 * (no e), so that spelling and "Thrive Sphere" are listed too, telling
 * search engines they all mean this organisation and this site.
 */
export const ALTERNATE_NAMES = [brand.short, "Thrive Sphere", "ThrivSphere", "thrivsphere.org"];

export function organisation(): Node {
  // "9 Shapland, Tadpole Garden Village, Swindon, Wiltshire, SN25 2SD"
  const [street, area, town, county, postcode] = legal.registeredOffice.split(", ");
  return {
    // An organisation that serves its clients online. The address is the
    // registered office, a legal requirement, not somewhere to visit.
    "@type": "OnlineBusiness",
    "@id": ids.organisation,
    name: brand.name,
    alternateName: ALTERNATE_NAMES,
    legalName: legal.companyName,
    url: SITE_URL,
    logo: {
      "@type": "ImageObject",
      "@id": ids.logo,
      url: `${SITE_URL}/images/logo/thrivesphere-logo.png`,
      caption: brand.name,
    },
    image: ref(ids.logo),
    description: brand.positioning,
    slogan: brand.tagline,
    email: brand.email,
    telephone: tel(brand.phoneIntl),
    address: {
      "@type": "PostalAddress",
      streetAddress: `${street}, ${area}`,
      addressLocality: town,
      addressRegion: county,
      postalCode: postcode,
      addressCountry: "GB",
    },
    identifier: { "@type": "PropertyValue", propertyID: "Companies House company number", value: legal.companyNumber },
    // The site says sessions are available "from anywhere in the UK".
    areaServed: UK,
    contactPoint: [
      {
        "@type": "ContactPoint",
        contactType: "customer service",
        email: brand.email,
        telephone: tel(brand.phoneIntl),
        availableLanguage: LANGUAGE,
        areaServed: UK,
      },
      {
        "@type": "ContactPoint",
        contactType: "customer service",
        name: "WhatsApp",
        telephone: tel(brand.whatsappIntl),
        url: `https://wa.me/${tel(brand.whatsappIntl).replace("+", "")}`,
        availableLanguage: LANGUAGE,
      },
    ],
    knowsAbout: [...homeTopics, "Emotional wellbeing", "Psychoeducation", "Coping skills", "Resilience"],
    ...(founder ? { founder: { "@type": "Person", "@id": ids.person(founder.slug), name: founder.name } } : {}),
    employee: team.map((m) => ({ "@type": "Person", "@id": ids.person(m.slug), name: m.name })),
  };
}

export function website(): Node {
  return {
    "@type": "WebSite",
    "@id": ids.website,
    url: SITE_URL,
    name: brand.name,
    alternateName: ALTERNATE_NAMES,
    inLanguage: LANGUAGE,
    publisher: ref(ids.organisation),
  };
}

/**
 * A credential as the team data writes it: "BSc Mental Health Nursing —
 * Bournemouth University", or a registration such as "Registered Mental
 * Health Nurse" (on the Nursing and Midwifery Council's register).
 */
function credential(text: string): Node {
  const [name, institution] = text.split(" — ");
  const degree = /^(BA|BSc|MA|MSc|Postgraduate)\b/.test(name);
  return {
    "@type": "EducationalOccupationalCredential",
    name,
    credentialCategory: degree ? "degree" : "professional qualification",
    ...(institution ? { recognizedBy: { "@type": "CollegeOrUniversity", name: institution } } : {}),
    ...(name === "Registered Mental Health Nurse" ? { recognizedBy: NMC } : {}),
  };
}

export function person(m: TeamMember, image?: string): Node {
  const universities = m.credentials.map((c) => c.split(" — ")[1]).filter(Boolean);
  return {
    "@type": "Person",
    "@id": ids.person(m.slug),
    name: m.name,
    jobTitle: m.role,
    url: `${SITE_URL}/team#${m.slug}`,
    ...(image ? { image: image.startsWith("http") ? image : `${SITE_URL}${image}` } : {}),
    description: m.bio[0],
    worksFor: ref(ids.organisation),
    hasCredential: m.credentials.map(credential),
    ...(universities.length ? { alumniOf: universities.map((name) => ({ "@type": "CollegeOrUniversity", name })) } : {}),
  };
}

/** Both practitioners, with portraits where the page has them (`teamPhotos`). */
export function people(images: Record<string, string | undefined> = {}): Node[] {
  return team.map((m) => person(m, images[m.slug]));
}

/**
 * A team member by the name shown on a blog byline. Display names may leave
 * out the final initial ("Patience Barning" for "Patience Barning T").
 */
export function teamMemberNamed(name: string | null | undefined): TeamMember | undefined {
  if (!name) return undefined;
  const words = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);
  const want = words(name);
  return team.find((m) => {
    const have = words(m.name);
    return want.join(" ") === have.join(" ") || (want.length >= 2 && want[0] === have[0] && want[1] === have[1]);
  });
}

/** Who wrote or reviewed something: a practitioner, the team (the organisation) or a named person. */
function byline(name: string): Node {
  if (name === TEAM_AUTHOR) return ref(ids.organisation);
  const m = teamMemberNamed(name);
  return m ? { "@type": "Person", "@id": ids.person(m.slug), name: m.name } : { "@type": "Person", name };
}

export type Crumb = { name: string; path: string };

export function breadcrumbs(path: string, trail: Crumb[]): Node {
  const all = [{ name: "Home", path: "/" }, ...trail];
  return {
    "@type": "BreadcrumbList",
    "@id": ids.breadcrumb(path),
    itemListElement: all.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: abs(c.path) })),
  };
}

export type PageType = "WebPage" | "AboutPage" | "ContactPage" | "FAQPage" | "CollectionPage" | "ItemPage";

export type PageInput = {
  path: string;
  /** The page's title, without the brand. */
  name: string;
  description: string;
  type?: PageType;
  /** The trail after Home; empty for the homepage. */
  trail?: Crumb[];
  /** Extra WebPage fields: about, mainEntity, reviewedBy, lastReviewed… */
  extra?: Node;
};

export function webPage(p: PageInput): Node {
  return {
    "@type": p.type ?? "WebPage",
    "@id": ids.page(p.path),
    url: abs(p.path),
    name: p.name,
    description: p.description,
    inLanguage: LANGUAGE,
    isPartOf: ref(ids.website),
    ...(p.path === "/" ? {} : { breadcrumb: ref(ids.breadcrumb(p.path)) }),
    ...p.extra,
  };
}

/** The whole description of one page: organisation, website, the page itself and what it is about. */
export function pageGraph(p: PageInput, nodes: Node[] = []): Node {
  return {
    "@context": "https://schema.org",
    "@graph": [
      organisation(),
      website(),
      webPage(p),
      ...(p.path === "/" ? [] : [breadcrumbs(p.path, p.trail ?? [])]),
      ...nodes,
    ],
  };
}

/** How each main page appears in breadcrumb trails. */
const LABELS: Record<CorePath, string> = {
  "/": "Home",
  "/about": "About Us",
  "/team": "Our Team",
  "/services": "Our Services",
  "/how-it-works": "How It Works",
  "/pricing": "Pricing",
  "/book": "Book",
  "/faq": "FAQ",
  "/resources": "Resource Centre",
  "/contact": "Contact Us",
  "/blog": "Blog",
};

/** A main page's description, its name and summary taken from its search title and description. */
export function coreGraph(path: CorePath, opts: { type?: PageType; extra?: Node; nodes?: Node[] } = {}): Node {
  const p = corePages[path];
  return pageGraph(
    {
      path,
      name: p.title,
      description: p.description,
      type: opts.type,
      trail: path === "/" ? [] : [{ name: LABELS[path], path }],
      extra: opts.extra,
    },
    opts.nodes,
  );
}

/** For a `<script type="application/ld+json">`: `<` escaped so no text can close the tag. */
export function toJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/** The FAQ page's questions and answers, from the same data the page renders. */
export function faqEntities(list: { q: string; a: string }[] = faqs): Node[] {
  return list.map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.a },
  }));
}

const ADULTS = { "@type": "PeopleAudience", suggestedMinAge: 18 };
const ONLINE = { "@type": "ServiceChannel", name: "Online, by secure video", serviceUrl: abs("/book") };

/** Each service on the Services page, worded as the owner set it in the back office. */
export function serviceNodes(services: Service[]): Node[] {
  return services.map((s) => ({
    "@type": "Service",
    "@id": ids.service(s.slug),
    name: s.title,
    description: s.desc || s.summary,
    url: abs(`/services#${s.slug}`),
    serviceType: "Non-clinical wellbeing support",
    provider: ref(ids.organisation),
    audience: ADULTS,
    areaServed: UK,
    availableChannel: ONLINE,
  }));
}

export type PriceRow = { slug: string; name: string; amountPence: number; sessions: number; blurb?: string | null };

const gbp = (pence: number) => (pence / 100).toFixed(2);

/** A plan on the price list, as an offer of 50-minute online sessions. */
export function offer(p: PriceRow): Node {
  return {
    "@type": "Offer",
    name: p.name,
    ...(p.blurb ? { description: p.blurb } : {}),
    price: gbp(p.amountPence),
    priceCurrency: "GBP",
    url: abs(p.sessions > 1 ? "/pricing" : "/book"),
    availability: "https://schema.org/InStock",
    seller: ref(ids.organisation),
    itemOffered: {
      "@type": "Service",
      name: p.name,
      provider: ref(ids.organisation),
      audience: ADULTS,
      availableChannel: ONLINE,
    },
  };
}

/** The price list, from the live plans (`getActivePlans()`). */
export function offerCatalogue(plans: PriceRow[]): Node {
  return {
    "@type": "OfferCatalog",
    "@id": `${abs("/pricing")}#offers`,
    name: "Online wellbeing sessions and packages",
    numberOfItems: plans.length,
    itemListElement: plans.map(offer),
  };
}

/** A list of pages, for the blog and Resource Centre indexes. */
export function itemList(items: { name: string; path: string }[]): Node {
  return {
    "@type": "ItemList",
    numberOfItems: items.length,
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, url: abs(it.path) })),
  };
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** A Resource Centre guide. It has no named author; the organisation stands behind it. */
export function guideArticle(g: { slug: string; title: string; seoDescription: string; category: string; body: string[] }): Node {
  const path = `/resources/${g.slug}`;
  return {
    "@type": "Article",
    "@id": ids.article(path),
    headline: g.title,
    description: g.seoDescription,
    articleSection: g.category,
    inLanguage: LANGUAGE,
    wordCount: words(g.body.join(" ")),
    image: PREVIEW_IMAGE,
    author: ref(ids.organisation),
    publisher: ref(ids.organisation),
    mainEntityOfPage: ref(ids.page(path)),
    isPartOf: ref(ids.page("/resources")),
  };
}

export type PostInput = {
  slug: string;
  title: string;
  description: string;
  body: string;
  category: string;
  authorName: string;
  reviewerName: string | null;
  reviewedAt: Date | null;
  firstPublishedAt: Date;
  publishedAt: Date;
  coverImage: string | null;
};

/** One blog post: the article itself. The reviewer belongs on its WebPage (`postPageExtra`). */
export function blogPosting(post: PostInput): Node {
  const path = `/blog/${post.slug}`;
  return {
    "@type": "BlogPosting",
    "@id": ids.article(path),
    headline: post.title,
    description: post.description,
    articleSection: post.category,
    inLanguage: LANGUAGE,
    wordCount: words(post.body),
    datePublished: post.firstPublishedAt.toISOString(),
    dateModified: post.publishedAt.toISOString(),
    // The cover photo, or else the preview picture drawn for the post.
    image: post.coverImage ? abs(`/blog/images/${post.coverImage}`) : abs(`${path}/opengraph-image`),
    author: byline(post.authorName),
    publisher: ref(ids.organisation),
    mainEntityOfPage: ref(ids.page(path)),
    isPartOf: ref(ids.page("/blog")),
  };
}

/** Who approved the published version, and when: "Reviewed by" on the page, for machines. */
export function postPageExtra(post: PostInput): Node {
  return {
    mainEntity: ref(ids.article(`/blog/${post.slug}`)),
    ...(post.reviewerName ? { reviewedBy: byline(post.reviewerName) } : {}),
    ...(post.reviewedAt ? { lastReviewed: post.reviewedAt.toISOString() } : {}),
  };
}
