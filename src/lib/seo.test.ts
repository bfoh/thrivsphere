import test from "node:test";
import assert from "node:assert/strict";
import { corePages, fullTitle, pageMetadata, policyMetadata, resourceMetadata, TITLE_MAX, TITLE_SUFFIX } from "./seo";
import { policies } from "@/data/policies";
import { policyLinks, resources } from "@/data/site";

/*
 * The limits behind launch checklist §5 ("update page titles, descriptions and
 * relevant search keywords"). Google cuts titles at about 60–65 characters and
 * descriptions at about 155–160, so anything longer loses its ending in
 * search results; a description much shorter than 110 wastes the space.
 */
const DESC_MIN = 110;
const DESC_MAX = 165;

const searchPages = [
  ...Object.values(corePages),
  ...resources.map((r) => ({ path: `/resources/${r.slug}`, title: r.title, description: r.seoDescription })),
];

test("every main page and guide has a title that fits in search results", () => {
  for (const p of searchPages) {
    const t = fullTitle(p);
    assert.ok(t.length <= TITLE_MAX, `${p.path}: "${t}" is ${t.length} characters`);
  }
});

test("every main page and guide has a description Google shows in full", () => {
  for (const p of searchPages) {
    const n = p.description.length;
    assert.ok(n >= DESC_MIN && n <= DESC_MAX, `${p.path}: description is ${n} characters`);
  }
});

test("no two pages share a title or a description", () => {
  const titles = searchPages.map((p) => p.title);
  const descriptions = searchPages.map((p) => p.description);
  assert.equal(new Set(titles).size, titles.length);
  assert.equal(new Set(descriptions).size, descriptions.length);
});

test("policy titles fit in search results too", () => {
  for (const { href } of policyLinks) {
    const p = policies[href.slice(1)];
    assert.ok(p, href);
    const t = `${p.title}${TITLE_SUFFIX}`;
    assert.ok(t.length <= TITLE_MAX, `${href}: "${t}" is ${t.length} characters`);
  }
});

test("each page's shared preview carries its own title, description and address", () => {
  const m = pageMetadata(corePages["/about"]);
  assert.deepEqual(m.alternates?.canonical, "/about");
  const og = m.openGraph as Record<string, unknown>;
  assert.equal(og.url, "/about");
  assert.equal(og.title, corePages["/about"].title);
  assert.equal(og.description, corePages["/about"].description);
  assert.equal(og.siteName, "ThriveSphere Wellbeing");
  assert.equal(og.locale, "en_GB");
  const tw = m.twitter as Record<string, unknown>;
  assert.equal(tw.title, corePages["/about"].title);
  // Setting openGraph drops the layout's picture, so every page names it.
  assert.equal((og.images as { url: string }[])[0].url, "/opengraph-image");
  assert.equal((tw.images as { url: string }[])[0].url, "/opengraph-image");
});

test("the homepage title is used as written, without the brand suffix", () => {
  const m = pageMetadata(corePages["/"]);
  assert.deepEqual(m.title, { absolute: corePages["/"].title });
  assert.ok(corePages["/"].title.startsWith("ThriveSphere Wellbeing"));
});

test("policy and guide pages name themselves as canonical", () => {
  assert.equal(policyMetadata("privacy").alternates?.canonical, "/privacy");
  const slug = resources[0].slug;
  assert.equal(resourceMetadata(slug).alternates?.canonical, `/resources/${slug}`);
  assert.equal((resourceMetadata(slug).openGraph as Record<string, unknown>).type, "article");
});

test("a guide that does not exist is not indexed and names no canonical", () => {
  const m = resourceMetadata("no-such-guide");
  assert.equal(m.alternates, undefined);
  assert.deepEqual(m.robots, { index: false, follow: false });
});

test("every page advertises the blog feed", () => {
  const types = pageMetadata(corePages["/faq"]).alternates?.types as Record<string, unknown>;
  assert.ok(types["application/rss+xml"]);
});

test("a page with its own preview picture does not name the site's", () => {
  const m = pageMetadata({ path: "/blog/x", title: "X", description: "Y", type: "article", ownImage: true });
  assert.equal((m.openGraph as Record<string, unknown>).images, undefined);
  assert.equal((m.twitter as Record<string, unknown>).images, undefined);
});

test("a title too long for the brand suffix goes without it", () => {
  const long = "Small steps, real change: building resilience gently";
  assert.equal(fullTitle({ title: long }), long);
  assert.deepEqual(pageMetadata({ path: "/blog/x", title: long, description: "Y" }).title, { absolute: long });
  assert.equal(fullTitle({ title: "Setting healthy boundaries" }), `Setting healthy boundaries${TITLE_SUFFIX}`);
});
