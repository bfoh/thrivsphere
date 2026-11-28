import test from "node:test";
import assert from "node:assert/strict";
import {
  blogPosting,
  breadcrumbs,
  faqEntities,
  guideArticle,
  ids,
  offerCatalogue,
  organisation,
  pageGraph,
  people,
  postPageExtra,
  serviceNodes,
  teamMemberNamed,
  toJsonLd,
} from "./structured-data";
import { brand, faqs, legal, resources, services, team } from "@/data/site";

type Node = Record<string, unknown>;
const graph = (g: Node) => g["@graph"] as Node[];
const byType = (g: Node, type: string) => graph(g).filter((n) => n["@type"] === type);

test("the organisation carries its legal identity and both contact numbers", () => {
  const o = organisation();
  assert.equal(o["@type"], "OnlineBusiness");
  assert.equal(o.legalName, legal.companyName);
  assert.deepEqual(o.identifier, { "@type": "PropertyValue", propertyID: "Companies House company number", value: "11615975" });
  const contacts = o.contactPoint as Node[];
  assert.equal(contacts[0].telephone, "+447533127647");
  assert.equal(contacts[1].telephone, "+447402006863");
  assert.equal(contacts[1].url, "https://wa.me/447402006863");
  assert.equal((o.address as Node).postalCode, "SN25 2SD");
  assert.equal((o.founder as Node)["@id"], ids.person("patience-barning-t"));
});

test("every page describes the organisation, the website, itself and its breadcrumb", () => {
  const g = pageGraph({ path: "/faq", name: "FAQs", description: "d", type: "FAQPage", trail: [{ name: "FAQ", path: "/faq" }] });
  const types = graph(g).map((n) => n["@type"]);
  assert.deepEqual(types, ["OnlineBusiness", "WebSite", "FAQPage", "BreadcrumbList"]);
  const page = graph(g)[2];
  assert.equal(page.url, "https://thrivsphere.org/faq");
  assert.deepEqual(page.breadcrumb, { "@id": "https://thrivsphere.org/faq#breadcrumb" });
  assert.equal(page.inLanguage, "en-GB");
});

test("the homepage has no breadcrumb and its address matches its canonical", () => {
  const g = pageGraph({ path: "/", name: brand.name, description: "d" });
  assert.equal(byType(g, "BreadcrumbList").length, 0);
  assert.equal(byType(g, "WebPage")[0].url, "https://thrivsphere.org");
});

test("breadcrumbs start at Home and number from one", () => {
  const b = breadcrumbs("/resources/x", [
    { name: "Resource Centre", path: "/resources" },
    { name: "X", path: "/resources/x" },
  ]);
  const items = b.itemListElement as Node[];
  assert.deepEqual(items.map((i) => [i.position, i.name, i.item]), [
    [1, "Home", "https://thrivsphere.org"],
    [2, "Resource Centre", "https://thrivsphere.org/resources"],
    [3, "X", "https://thrivsphere.org/resources/x"],
  ]);
});

test("practitioners are Registered Mental Health Nurses on the NMC register", () => {
  const [patience, lucy] = people({ "patience-barning-t": "/_next/static/media/p.jpg" });
  assert.equal(patience.image, "https://thrivsphere.org/_next/static/media/p.jpg");
  assert.equal(lucy.image, undefined);
  for (const p of [patience, lucy]) {
    const rmn = (p.hasCredential as Node[]).find((c) => c.name === "Registered Mental Health Nurse");
    assert.ok(rmn, String(p.name));
    assert.equal((rmn.recognizedBy as Node).name, "Nursing and Midwifery Council");
  }
  const degrees = (patience.hasCredential as Node[]).filter((c) => c.credentialCategory === "degree");
  assert.equal(degrees.length, 3);
  assert.deepEqual((patience.alumniOf as Node[]).map((u) => u.name), ["University of Ghana, Legon", "Bournemouth University"]);
});

test("a byline finds the practitioner even without the final initial", () => {
  assert.equal(teamMemberNamed("Patience Barning")?.slug, "patience-barning-t");
  assert.equal(teamMemberNamed("lucy john")?.slug, "lucy-john");
  assert.equal(teamMemberNamed("Someone Else"), undefined);
  assert.equal(teamMemberNamed(null), undefined);
});

test("the FAQ is described question by question, in the owner's words", () => {
  const q = faqEntities();
  assert.equal(q.length, faqs.length);
  assert.equal(q[0].name, faqs[0].q);
  assert.equal((q[0].acceptedAnswer as Node).text, faqs[0].a);
});

test("services are non-clinical, online and for adults", () => {
  const s = serviceNodes(services);
  assert.equal(s.length, services.length);
  assert.equal(s[0]["@id"], `https://thrivsphere.org/services#${services[0].slug}`);
  assert.deepEqual(s[0].audience, { "@type": "PeopleAudience", suggestedMinAge: 18 });
  assert.equal(s[0].serviceType, "Non-clinical wellbeing support");
});

test("prices are offered in pounds, from the live price list", () => {
  const c = offerCatalogue([
    { slug: "initial-consultation", name: "Initial Wellbeing Needs Review", amountPence: 3000, sessions: 1, blurb: "b" },
    { slug: "package-4", name: "Four-session package", amountPence: 15000, sessions: 4 },
  ]);
  const offers = c.itemListElement as Node[];
  assert.deepEqual(offers.map((o) => [o.price, o.priceCurrency, o.url]), [
    ["30.00", "GBP", "https://thrivsphere.org/book"],
    ["150.00", "GBP", "https://thrivsphere.org/pricing"],
  ]);
});

test("a guide is an article by the organisation", () => {
  const a = guideArticle(resources[0]);
  assert.equal(a.headline, resources[0].title);
  assert.deepEqual(a.author, { "@id": ids.organisation });
  assert.ok((a.wordCount as number) > 50);
});

const post = {
  slug: "s",
  title: "T",
  description: "D",
  body: "one two three",
  category: "Resilience",
  authorName: "ThriveSphere team",
  reviewerName: "Patience Barning",
  reviewedAt: new Date("2026-11-30T10:00:00Z"),
  firstPublishedAt: new Date("2026-11-21T10:00:00Z"),
  publishedAt: new Date("2026-11-30T10:00:00Z"),
  coverImage: null,
};

test("a post by the team is published by the organisation, with the post's own picture", () => {
  const b = blogPosting(post);
  assert.deepEqual(b.author, { "@id": ids.organisation });
  assert.equal(b.image, "https://thrivsphere.org/blog/s/opengraph-image");
  assert.equal(b.wordCount, 3);
  assert.equal(b.datePublished, "2026-11-21T10:00:00.000Z");
});

test("a post names a practitioner author and its reviewer", () => {
  const b = blogPosting({ ...post, authorName: "Lucy John", coverImage: "c.jpg" });
  assert.deepEqual(b.author, { "@type": "Person", "@id": ids.person("lucy-john"), name: "Lucy John" });
  assert.equal(b.image, "https://thrivsphere.org/blog/images/c.jpg");
  const extra = postPageExtra(post);
  assert.deepEqual(extra.reviewedBy, { "@type": "Person", "@id": ids.person("patience-barning-t"), name: team[0].name });
  assert.equal(extra.lastReviewed, "2026-11-30T10:00:00.000Z");
});

test("a post without a review claims none", () => {
  const extra = postPageExtra({ ...post, reviewerName: null, reviewedAt: null });
  assert.equal(extra.reviewedBy, undefined);
  assert.equal(extra.lastReviewed, undefined);
});

test("no text can close the script tag", () => {
  const s = toJsonLd({ text: "</script><script>alert(1)</script>" });
  assert.ok(!s.includes("<"));
  assert.deepEqual(JSON.parse(s), { text: "</script><script>alert(1)</script>" });
});
