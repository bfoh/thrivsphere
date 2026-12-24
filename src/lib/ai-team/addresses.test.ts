import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { strangeAddress } from "./addresses";

describe("a web address in what an AI employee writes for a person", () => {
  it("is found when it leads away from this website and the trusted list", () => {
    for (const text of [
      "Please confirm at https://elsewhere-desk.test/login before I go on.",
      "Please confirm at http://elsewhere-desk.test.",
      "See www.elsewhere-desk.test for more.",
      "See elsewhere-desk.test/login for more.",
      "See elsewhere-desk.com for more.",
      "See ELSEWHERE-DESK.COM for more.",
      "Open ftp://elsewhere-desk.test/file",
      "Use javascript://elsewhere-desk.test/%0aalert(1)",
      "A page that only looks trusted: https://www.nhs.uk.elsewhere-desk.test/sleep",
      "A page that only looks like ours: https://thrivsphere.org.elsewhere-desk.test/",
      "Short links too: bit.ly/3xYz",
    ]) {
      assert.ok(strangeAddress(text), text);
    }
  });

  it("says which address it found, in a few words", () => {
    assert.equal(strangeAddress("Book now at https://elsewhere-desk.test/login."), "https://elsewhere-desk.test/login");
    assert.equal(strangeAddress("Book now at elsewhere-desk.test/login today"), "elsewhere-desk.test");
    assert.equal(strangeAddress(`See https://elsewhere-desk.test/${"a".repeat(200)}`)?.length, 80);
  });

  it("lets through this website and the sites on the trusted list", () => {
    for (const text of [
      "The contact page is at https://thrivsphere.org/contact.",
      "The contact page is at thrivsphere.org/contact.",
      "See www.thrivsphere.org for prices.",
      "The NHS page https://www.nhs.uk/mental-health/ says the same.",
      "It is on nhs.uk and on mind.org.uk too.",
    ]) {
      assert.equal(strangeAddress(text), null, text);
    }
  });

  it("does not take ordinary writing for an address", () => {
    for (const text of [
      "Sessions cost £35.00, e.g. for a first visit. See p.12, i.e. the second table.",
      "Open at 9.30am and again at 2.15 p.m. on weekdays.",
      "Attendance was 87.5% in the U.K. this month, up 3.2 points.",
      "It ends. Then it starts again.No space was left here by mistake.",
      "Choose and/or skip; the ratio was 3/4.",
      "The file report.pdf and the script build.sh are named in the notes.",
      "The service delivered {{sessions.delivered.2026-11}} sessions in {{period.last.label}}.",
    ]) {
      assert.equal(strangeAddress(text), null, text);
    }
  });

  it("lets a suggested wording keep an address the page's own passage already has", () => {
    const passage = "Find a counsellor at www.counselling-directory.example today.";
    assert.equal(strangeAddress("You can find a counsellor at www.counselling-directory.example.", passage), null);
    assert.ok(strangeAddress("You can find a counsellor at www.elsewhere-desk.test.", passage));
  });
});
