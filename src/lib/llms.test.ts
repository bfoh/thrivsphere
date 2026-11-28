import test from "node:test";
import assert from "node:assert/strict";
import { llmsText } from "./llms";

const text = llmsText({
  prices: [{ name: "Initial Wellbeing Needs Review", label: "£30" }],
  posts: [{ title: "A post", slug: "a-post", excerpt: "About it." }],
});

test("opens with the name and a one-line summary", () => {
  const [title, , summary] = text.split("\n");
  assert.equal(title, "# ThriveSphere Wellbeing");
  assert.match(summary, /^> .*Registered Mental Health Nurses/);
});

test("says plainly what the service is not, and where to go in an emergency", () => {
  assert.match(text, /What ThriveSphere is not:\n\n- An emergency mental health service/);
  assert.match(text, /call 999/);
  assert.match(text, /116 123/);
});

test("lists prices, guides, posts and policies with full addresses", () => {
  assert.match(text, /- Initial Wellbeing Needs Review: £30/);
  assert.match(text, /\(https:\/\/thrivsphere\.org\/blog\/a-post\): About it\./);
  assert.match(text, /\(https:\/\/thrivsphere\.org\/resources\/setting-healthy-boundaries\)/);
  assert.match(text, /\(https:\/\/thrivsphere\.org\/privacy\)/);
});

test("leaves out the blog section when nothing is published", () => {
  assert.doesNotMatch(llmsText({ prices: [], posts: [] }), /## Blog/);
});
