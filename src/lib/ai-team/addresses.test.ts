import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addressElsewhere, hideStrangeAddresses, strangeAddress } from "./addresses";

describe("a web address in what an AI employee writes for a person", () => {
  it("is found when it leads away from this website and the trusted list", () => {
    for (const text of [
      "Please confirm at https://elsewhere-desk.test/login before I go on.",
      "Please confirm at http://elsewhere-desk.test.",
      "See www.elsewhere-desk.test for more.",
      "See elsewhere-desk.test/login for more.",
      "See elsewhere-desk.com for more.",
      "See ELSEWHERE-DESK.COM for more.",
      "See Elsewhere-desk.Com.",
      "Open ftp://elsewhere-desk.test/file",
      "Use javascript://elsewhere-desk.test/%0aalert(1)",
      "Use javascript:alert(1) in the address bar.",
      "Open file:///etc/hosts",
      "A page that only looks trusted: https://www.nhs.uk.elsewhere-desk.test/sleep",
      "A page that only looks like ours: https://thrivsphere.org.elsewhere-desk.test/",
      "A name that only ends like ours: sphere.org/login",
      "Short links too: bit.ly/3xYz",
      "A computer on the same network: http://localhost:3000/x",
    ]) {
      assert.ok(strangeAddress(text), text);
    }
  });

  it("is found whatever the name ends in, with or without a path, a port or a scheme's slashes", () => {
    for (const text of [
      "thrivsphere-booking.me",
      "elsewhere-desk.technology",
      "elsewhere-desk.me?next=login",
      "elsewhere-desk.me:443/login",
      "https:elsewhere-desk.me",
      "https:\\\\elsewhere-desk.me",
      "93.184.216.34/login",
      "Go to 93.184.216.34 and sign in.",
      "https://3232235777/",
      "elsewhere-desk.xn--p1ai",
      "пример.com",
      "exampleé.com",
      "elsewhere-desk.рф",
    ]) {
      assert.ok(strangeAddress(text), text);
    }
  });

  it("is found when our name, or a trusted one, is put in front to hide where it leads", () => {
    for (const text of [
      "Book at https://thrivsphere.org'@elsewhere-desk.test/login",
      "Book at https://thrivsphere.org)@elsewhere-desk.test/login",
      "Book at https://www.nhs.uk@elsewhere-desk.test/",
      "Sign in as user:word@elsewhere-desk.me",
      "https://thrivsphere.org,elsewhere-desk.test/login",
      "https://thrivsphere.org\\@elsewhere-desk.test/",
      // An address that is ours and sends the reader on to another.
      "https://thrivsphere.org/sign-in?redirect_url=https://elsewhere-desk.test",
      "https://thrivsphere.org/go?to=%2F%2Felsewhere-desk.test",
      "thrivsphere.org/go?to=//elsewhere-desk.test",
    ]) {
      assert.ok(strangeAddress(text), text);
    }
  });

  it("is found when it is written with other dots, with characters that cannot be seen, or in pieces", () => {
    for (const text of [
      "elsewhere-desk。com/login",
      "elsewhere-desk．com",
      "elsewhere\u200B-desk.com",
      "else\u00ADwhere-desk.com",
      "ｅｌｓｅｗｈｅｒｅ.ｃｏｍ",
      "...elsewhere-desk.com/login",
      "@elsewhere-desk.com/login",
      "_elsewhere-desk.com",
      "x..elsewhere-desk.com",
      // Laid out as markdown, the marks are not shown.
      "**elsewhere-desk**.com",
      "elsewhere-desk.`com`",
      // A total's value takes the reference's place when it is read.
      "thrivsphere-report{{sessions.delivered.2026-11}}.com",
    ]) {
      assert.ok(strangeAddress(text), text);
    }
  });

  it("says which address it found, in a few words", () => {
    assert.equal(strangeAddress("Book now at https://elsewhere-desk.test/login."), "https://elsewhere-desk.test/login");
    assert.equal(strangeAddress("Book now at elsewhere-desk.test/login today"), "elsewhere-desk.test/login");
    assert.equal(strangeAddress("It is on elsewhere-desk.me."), "elsewhere-desk.me");
    assert.equal(strangeAddress(`See https://elsewhere-desk.test/${"a".repeat(200)}`)?.length, 80);
  });

  it("lets through this website and the sites on the trusted list", () => {
    for (const text of [
      "The contact page is at https://thrivsphere.org/contact.",
      "The contact page is at thrivsphere.org/contact.",
      "See www.thrivsphere.org for prices.",
      "Write to hello@thrivsphere.org.",
      "The NHS page https://www.nhs.uk/mental-health/ says the same.",
      "It is on nhs.uk and on mind.org.uk too.",
      "Try 111.nhs.uk first.",
      // With a mark straight after it.
      "visit **www.nhs.uk** or call 111",
      "www.nhs.uk’s sleep pages",
      "“www.mind.org.uk”",
      "https://www.nhs.uk—it has more",
      "(see https://www.nhs.uk/live-well/)",
      // A path may have dots in it.
      "[NHS](https://www.nhs.uk/live-well/sleep.and.tiredness/index.html)",
    ]) {
      assert.equal(strangeAddress(text), null, text);
    }
  });

  it("does not take ordinary writing for an address", () => {
    for (const text of [
      "Sessions cost £35.00, e.g. for a first visit. See p.12, i.e. the second table.",
      "Open at 9.30am and again at 2.15 p.m. on weekdays, 24/7 in the U.K.",
      "Attendance was 87.5% this month, up 3.2 points. It was 24.12.2026.",
      "Wait...then breathe out. Note: slowly. Begin at 10:30.",
      "Choose and/or skip; the ratio was 3/4.",
      "The file report.pdf and the picture cover.jpg are named in the notes.",
      "The service delivered {{sessions.delivered.2026-11}} sessions in {{period.last.label}}.",
      "The word https: starts an address. Data: none this month.",
    ]) {
      assert.equal(strangeAddress(text), null, text);
    }
  });

  it("takes a full stop with no space after it for an address, because a browser would", () => {
    // Each of these would open a website if it were typed. The AI employee is told, and adds the space.
    assert.equal(strangeAddress("It ends. Then it starts again.No space was left here."), "again.No");
    assert.equal(strangeAddress("Sleep matters.Online sessions can help."), "matters.Online");
    assert.equal(strangeAddress("The script build.sh is named in the notes."), "build.sh");
  });

  it("lets a suggested wording keep an address the page's own passage already has, written the same way", () => {
    const passage = "Find a counsellor at www.counselling-directory.example today.";
    assert.equal(strangeAddress("You can find a counsellor at www.counselling-directory.example.", passage), null);
    assert.equal(strangeAddress("You can find a counsellor at https://counselling-directory.example", passage), null);
    assert.ok(strangeAddress("You can find a counsellor at www.elsewhere-desk.test.", passage));
    // Not a longer name that ends the same, a shorter one, or another page there.
    assert.ok(strangeAddress("You can find a counsellor at my-counselling-directory.example.", passage));
    assert.ok(strangeAddress("You can find a counsellor at directory.example.", passage));
    assert.ok(strangeAddress("You can find a counsellor at www.counselling-directory.example/pay-here.", passage));
    assert.ok(strangeAddress("See sphere.org/login.", "Our address is thrivsphere.org."));
  });

  it("reads a long text made to slow it down in good time", () => {
    const n = 200_000;
    const hostile = ["a.".repeat(n / 2) + "1", "a:".repeat(n / 2), "http://a,".repeat(n / 9), ".".repeat(n), "*a*.".repeat(n / 4) + "1", "a@".repeat(n / 2), "x.y/".repeat(n / 4), "é。".repeat(n / 2) + "1"];
    const started = Date.now();
    for (const text of hostile) {
      strangeAddress(text);
      hideStrangeAddresses(text);
    }
    assert.ok(Date.now() - started < 10_000, `took ${Date.now() - started} ms`);
  });
});

describe("a record of what an AI employee wrote, as it is shown", () => {
  it("hides each word that holds an address leading away, and leaves the rest as it was written", () => {
    assert.equal(
      hideStrangeAddresses("See https://elsewhere-desk.test/login now, or www.nhs.uk, {{period.last.label}} and **elsewhere-desk**.com.\nThen thrivsphere.org/contact."),
      "See [web address hidden] now, or www.nhs.uk, {{period.last.label}} and [web address hidden]\nThen thrivsphere.org/contact."
    );
    assert.equal(hideStrangeAddresses('{\n  "question": "Confirm at elsewhere-desk.me today?"\n}'), '{\n  "question": "Confirm at [web address hidden] today?"\n}');
    assert.equal(hideStrangeAddresses("Nothing to hide here: 3.2 points, e.g. on p.12."), "Nothing to hide here: 3.2 points, e.g. on p.12.");
    assert.equal(hideStrangeAddresses("else\u00ADwhere-desk.com"), "[web address hidden]");
  });
});

describe("a web address in words that go out in public", () => {
  it("lets through this website's own address and nothing else, not even a trusted site", () => {
    for (const text of ["Book at thrivsphere.org today.", "See thrivsphere.org/book", "https://www.thrivsphere.org/services", "No address here: 20 minutes, e.g. online."]) {
      assert.equal(addressElsewhere(text), null, text);
    }
    assert.equal(addressElsewhere("More at nhs.uk"), "nhs.uk");
    assert.equal(addressElsewhere("More at https://www.nhs.uk/mental-health"), "https://www.nhs.uk/mental-health");
    assert.equal(addressElsewhere("Go to elsewhere-desk.com"), "elsewhere-desk.com");
  });

  it("is not got round by an address that only starts at this website", () => {
    for (const text of ["thrivsphere.org@elsewhere-desk.com", "https://thrivsphere.org//elsewhere-desk.com", "thrivsphere.org.elsewhere-desk.com", "thrivs*phere.org.else*where-desk.com"]) {
      assert.ok(addressElsewhere(text), text);
    }
  });
});
