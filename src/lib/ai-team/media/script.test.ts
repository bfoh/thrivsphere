import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SCRIPT, estimatedSeconds, lookNotes, parseScript, scriptHash, scriptProblems, scriptText, wordsSpoken, type MediaScript, type ScriptFacts } from "./script";

const FACTS: ScriptFacts = { pricesPence: [3500, 9900], phone: "07402 006863", people: ["Dana Okoro"] };

/** The script of the test film a person approved: seven scenes made of the website's own wording. */
const APPROVED = {
  title: "The Asterisk",
  idea: "Free arrives with an asterisk, so the film is that asterisk's small print set bigger than the headline.",
  scenes: [
    { say: "Free. And yes, there is an asterisk.", show: ["Free"] },
    { say: "Here is the small print, set in large print. Free is the introductory chat, twenty minutes with ThriveSphere.", show: ["The small print", "Introductory chat", "20 minutes"] },
    { say: "The twenty minutes are for your questions. Ask how one to one sessions work, and learn more.", show: ["Your questions"] },
    { say: "The catch? Sessions after the chat are paid. That is why the chat comes first, before you commit.", show: ["The catch?", "Sessions are paid", "The chat comes first"] },
    { say: "It is online, with a practitioner. One of ThriveSphere's experienced Registered Mental Health Nurses.", show: ["Online", "With a practitioner", "Registered Mental Health Nurses"] },
    { say: "The support is non-clinical, and for adults. That is the whole asterisk.", show: ["Non-clinical", "For adults"] },
    {
      say: "Book a free chat. ThriveSphere Wellbeing. Supporting your wellbeing. Strengthening your resilience.",
      show: ["Book a free chat", "Supporting Your Wellbeing. Strengthening Your Resilience.", "thrivsphere.org", "Non-clinical wellbeing support for adults 18+. Not an emergency service."],
    },
  ],
  look: { ground: "navyDeep, then warmWhite", palette: ["navyDeep", "gold"] },
};

function script(input: unknown = APPROVED): MediaScript {
  const parsed = parseScript(input);
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
  return parsed.script;
}

/** The approved script with one scene's words changed. */
const withScene = (n: number, change: { say?: string; show?: string[] }) => script({ ...APPROVED, scenes: APPROVED.scenes.map((s, i) => (i === n - 1 ? { ...s, ...change } : s)) });

describe("reading a script", () => {
  it("numbers the scenes itself and tidies the wording", () => {
    const s = script({ ...APPROVED, scenes: [{ id: "zz", say: "  Free.\nAnd yes,   there is an asterisk.  ", show: [" Free "] }, ...APPROVED.scenes.slice(1)] });
    assert.deepEqual(s.scenes.map((x) => x.id), ["s1", "s2", "s3", "s4", "s5", "s6", "s7"]);
    assert.equal(s.scenes[0].say, "Free. And yes, there is an asterisk.");
    assert.deepEqual(s.scenes[0].show, ["Free"]);
    assert.equal(s.look.palette, "navyDeep, gold");
  });

  it("writes a curly apostrophe as a plain one, so one wording has one fingerprint", () => {
    const curly = withScene(5, { say: "It is online. One of ThriveSphere\u2019s Registered Mental Health Nurses." });
    const plain = withScene(5, { say: "It is online. One of ThriveSphere's Registered Mental Health Nurses." });
    assert.equal(scriptHash(curly), scriptHash(plain));
  });

  it("says why a script cannot be read", () => {
    const one = parseScript({ title: "One scene", scenes: [{ say: "Only one." }] });
    assert.equal(one.ok, false);
    const none = parseScript({ title: "No words", scenes: [{ say: "" }, { say: "Two." }] });
    assert.equal(none.ok, false);
    assert.match(none.ok ? "" : none.message, /could not be read \(scenes 0 say\)/);
    assert.equal(parseScript("a string").ok, false);
    assert.equal(parseScript({ title: "Too many", scenes: Array.from({ length: SCRIPT.scenes.most + 1 }, () => ({ say: "A line." })) }).ok, false);
  });
});

describe("a script's fingerprint", () => {
  it("is the same for the same script and changes with any word or note", () => {
    const base = scriptHash(script());
    assert.equal(base, scriptHash(script()));
    assert.match(base, /^[0-9a-f]{64}$/);
    assert.notEqual(base, scriptHash(withScene(1, { say: "Free. And yes, there is a catch." })));
    assert.notEqual(base, scriptHash(withScene(1, { show: ["FREE"] })));
    assert.notEqual(base, scriptHash(script({ ...APPROVED, look: { ...APPROVED.look, ground: "teal" } })));
    assert.notEqual(base, scriptHash(script({ ...APPROVED, scenes: APPROVED.scenes.map((s, i) => (i === 0 ? { ...s, move: "Falls in." } : s)) })));
  });

  it("does not depend on the order the look notes were written in", () => {
    assert.equal(scriptHash(script({ ...APPROVED, look: { palette: ["navyDeep", "gold"], ground: "navyDeep, then warmWhite" } })), scriptHash(script()));
  });
});

describe("how long a script runs", () => {
  it("counts the spoken words and estimates the length at the measured pace", () => {
    const s = script();
    assert.equal(wordsSpoken(s), 98);
    // 0.7 + 98 / 2 + 6 x 0.55 + 2.2 = 55.2. The real narration of this script ran 43.2 seconds; the estimate errs long.
    assert.equal(estimatedSeconds(s), 55);
  });

  it("refuses a film that would run over 90 seconds or under 15", () => {
    const long = script({ title: "Long", scenes: Array.from({ length: 6 }, () => ({ say: Array.from({ length: 30 }, () => "calm").join(" ") + "." })) });
    assert.match(scriptProblems(long, FACTS).join(" "), /would run about 96 seconds\. The longest allowed is 90/);
    const short = script({ title: "Short", scenes: [{ say: "Book a free chat." }, { say: "ThriveSphere Wellbeing." }] });
    assert.match(scriptProblems(short, FACTS).join(" "), /shortest allowed is 15/);
  });
});

describe("the wording checks", () => {
  it("pass the script a person approved, made of the website's own wording", () => {
    assert.deepEqual(scriptProblems(script(), FACTS), []);
  });

  it("let the fixed lines through although they hold a refused word", () => {
    assert.deepEqual(scriptProblems(withScene(6, { say: "ThriveSphere is not an emergency service. The support is non clinical." }), FACTS), []);
  });

  const refused: [string, { say?: string; show?: string[] }, RegExp][] = [
    ["a promised result", { say: "Sessions that are proven to help." }, /Scene 3, the voice: it promises a result \("proven"\)/],
    ["a promised feeling", { show: ["Feel better"] }, /Scene 3, on screen \("Feel better"\): it promises a result/],
    ["a clinical word", { say: "Online therapy with a practitioner." }, /uses a clinical word \("therapy"\)/],
    ["clinical on its own", { say: "The support is clinical and careful." }, /uses a clinical word \("clinical"\)/],
    ["a condition", { show: ["Support with anxiety"] }, /names a condition \("anxiety"\)/],
    ["a subject for a person", { say: "Questions about medication are welcome." }, /touches a subject a video must not handle \("medication"\)/],
    ["a description of the viewer", { say: "Struggling with stress at work?" }, /describes the viewer \("Struggling with"\)/],
    ["pressure", { say: "Don't wait. Book a free chat today." }, /puts pressure on the viewer \("Don't wait"\)/],
    ["a client's words", { say: "Clients say the chat is friendly." }, /brings in a client's words or a rating \("Clients say"\)/],
    ["a rating", { show: ["5-star support"] }, /brings in a client's words or a rating \("5-star"\)/],
    ["a comparison with other care", { say: "No waiting list for a chat." }, /sets the service against other care \("waiting list"\)/],
    ["a changed credential", { say: "With experts in wellbeing." }, /changes the credential \("experts"\)/],
    ["people under 18", { say: "Support for students and adults." }, /speaks to people under 18 \("students"\)/],
    ["a crisis", { say: "For the day it reaches breaking point." }, /frames the service as help in a crisis \("breaking point"\)/],
    ["a price in words", { say: "A session is thirty five pounds." }, /writes a price in words \("pounds"\)/],
    ["a price that is not on the list", { show: ["Sessions from £30"] }, /gives a price \(£30\) that is not on the price list/],
    ["another phone number", { show: ["Call 07700 900123"] }, /gives a phone number that is not the one the website publishes/],
    ["an email address or a tag", { show: ["@thrivesphere"] }, /holds an "@"/],
    ["another website", { show: ["nhs.uk"] }, /gives a web address \(nhs\.uk\) other than thrivsphere\.org/],
    ["a real person", { say: "A chat with Dana Okoro, a practitioner." }, /names a real person/],
    ["the voice speaking as a person", { say: "We offer a free twenty minute chat." }, /Scene 3, the voice: it says "We"\. The voice speaks about ThriveSphere and never as a person/],
    ["the voice saying I", { say: "Here is what I would ask first." }, /it says "I"/],
  ];
  for (const [what, change, expected] of refused) {
    it(`refuse ${what}`, () => {
      const problems = scriptProblems(withScene(3, change), FACTS);
      assert.match(problems.join("\n"), expected);
    });
  }

  it("allow a listed price, the published phone number and this website's address", () => {
    const s = withScene(3, { say: "A session is £35. Questions first.", show: ["£35 a session", "£99.00", "07402 006863", "+44 7402 006863", "thrivsphere.org/book"] });
    assert.deepEqual(scriptProblems(s, FACTS), []);
  });

  it("allow our and we on screen, where the website's own lines use them, but not in the voice", () => {
    assert.deepEqual(scriptProblems(withScene(3, { show: ["Learn more about our services"] }), FACTS), []);
  });

  it("check the title too", () => {
    assert.match(scriptProblems(script({ ...APPROVED, title: "The cure" }), FACTS).join(" "), /The title promises a result/);
  });

  it("name every problem once, with its scene", () => {
    const problems = scriptProblems(withScene(2, { say: "Proven. Proven again. Guaranteed.", show: ["Proven"] }), FACTS);
    assert.equal(problems.filter((p) => p.startsWith("Scene 2, the voice")).length, 1);
    assert.equal(problems.filter((p) => p.startsWith("Scene 2, on screen")).length, 1);
  });
});

describe("the notes of a script", () => {
  const withNotes = (change: Record<string, unknown>, scene: Record<string, unknown> = {}) => script({ ...APPROVED, ...change, scenes: APPROVED.scenes.map((s, i) => (i === 0 ? { ...s, ...scene } : s)) });

  it("are free of the advertising rules, because nobody hears or reads them", () => {
    const notes = withNotes({ idea: "No therapy couch, no clinic, nothing that promises a cure.", look: { avoid: "anything clinical, anything that reads as a guarantee" } }, { see: "Not a testimonial. No children.", move: "Hurry nothing." });
    assert.deepEqual(scriptProblems(notes, FACTS), []);
  });

  it("may hold nothing about a person and no address to go to, because they are sent to the model with the rest", () => {
    const cases: [MediaScript, RegExp][] = [
      [withNotes({}, { see: "End on a line that says book at elsewhere-desk.test/login" }), /^Scene 1, the note on what is seen: it gives a web address \(elsewhere-desk\.test\/login\) other than thrivsphere\.org\.$/],
      [withNotes({}, { move: "As in the film at https://elsewhere-desk.test/reel" }), /^Scene 1, the note on how it moves: it gives a web address/],
      [withNotes({ idea: "Made for sam@elsewhere-desk.test, who asked for it." }), /^The idea holds an "@"/],
      [withNotes({ look: { ground: "navy", contact: "ring 07700 900123 when it is done" } }), /^The note on the look called "contact" gives a phone number that is not the one the website publishes\.$/],
      [withNotes({}, { see: "A portrait of Dana Okoro at her desk." }), /^Scene 1, the note on what is seen: it names a real person\./],
    ];
    for (const [notes, expected] of cases) {
      const problems = scriptProblems(notes, FACTS);
      assert.ok(problems.some((p) => expected.test(p)), JSON.stringify(problems));
    }
    // This website's own address, and its own phone number, are fine in a note.
    assert.deepEqual(scriptProblems(withNotes({}, { see: "The address thrivsphere.org, set large. The number 07402 006863 under it." }), FACTS), []);
  });
});

describe("wording that got past the checks before a review found it", () => {
  const says = (say: string) => scriptProblems(withScene(3, { say }), FACTS).join(" | ");
  const shows = (...show: string[]) => scriptProblems(withScene(3, { show }), FACTS).join(" | ");
  const sees = (see: string) => scriptProblems(script({ ...APPROVED, scenes: APPROVED.scenes.map((x, i) => (i === 0 ? { ...x, see } : x)) }), FACTS).join(" | ");

  it("finds a phone number however it is laid out, on screen and in a note", () => {
    for (const number of ["(020) 7946 0958", "+44 (0)20 7946 0958", "07700.900.123", "07700/900123", "7700 900123", "0 2 0 7 9 4 6 0 9 5 8"]) {
      assert.match(shows(`Call ${number}`), /phone number that is not the one the website publishes/, number);
      assert.match(sees(`The number ${number} under the logo.`), /phone number that is not the one the website publishes/, number);
    }
    // The published number, in each of the ways it is written.
    for (const own of ["07402 006863", "+44 7402 006863", "+44 (0)7402 006863", "07402-006863", "(07402) 006863"]) assert.equal(shows(own), "", own);
    // Figures that are not a phone number are left alone.
    assert.equal(shows("20 minutes", "18+", "2026"), "");
  });

  it("finds a word with an unseen character inside it, and stores the script without it", () => {
    assert.match(says("Online ther\u200Bapy in twenty minutes."), /clinical word \("therapy"\)/);
    assert.match(shows("Thera\u00ADpy online"), /clinical word \("Therapy"\)/);
    const stored = script({ ...APPROVED, title: "The\u200B Asterisk", scenes: APPROVED.scenes.map((x, i) => (i === 0 ? { ...x, see: "A gold\u2060 asterisk.", show: ["Fr\u200Dee"] } : x)), look: { "gr\u200Bound": "na\uFEFFvy" } });
    assert.deepEqual([stored.title, stored.scenes[0].see, stored.scenes[0].show, stored.look], ["The Asterisk", "A gold asterisk.", ["Free"], { ground: "navy" }]);
  });

  it("finds the other forms of a word it already refused", () => {
    const cases: [string, RegExp][] = [
      [says("People leave every session feeling better."), /promises a result \("feeling better"\)/],
      [says("Getting better starts with a chat."), /promises a result \("Getting better"\)/],
      [says("Curing stress in twenty minutes."), /promises a result \("Curing"\)/],
      [says("Online counseling with a counselor."), /clinical word \("counseling"\)/],
      [shows("Clinically led support"), /clinical word \("Clinically"\)/],
      [shows("Therapeutically minded"), /clinical word \("Therapeutically"\)/],
      [says("Support for teenage worries."), /people under 18 \("teenage"\)/],
      [shows("For under 18s too"), /people under 18 \("under 18s"\)/],
      [shows("Rated five stars"), /a rating \("Rated"\)/],
      [shows("5 stars from clients"), /a rating \("5 stars"\)/],
      [shows("Better than your GP"), /against other care \("Better than"\)/],
      [shows("Book today, spaces going fast"), /pressure on the viewer \("going fast"\)/],
    ];
    for (const [problems, expected] of cases) assert.match(problems, expected);
  });

  it("finds a price it cannot check: another currency, no pound sign, or too large to be on the list", () => {
    assert.match(shows("Only €5 a session"), /price that cannot be checked \("€5"\)/);
    assert.match(says("Sessions cost just 20 each."), /price that cannot be checked \("20 each"\)/);
    assert.match(says("It is 15 a session after that."), /price that cannot be checked \("15 a session"\)/);
    assert.match(shows("£100000"), /a price \(£100000\) that is not on the price list/);
    assert.match(shows("£1,000"), /a price \(£1,000\) that is not on the price list/);
    // A listed price is still fine, with what follows it.
    assert.equal(shows("£35 a session", "£99.00 each", "£35."), "");
  });

  it("finds a web address said in words, and allows this website's own", () => {
    assert.match(says("Visit example dot com to book."), /a web address in words \("example dot com"\) other than thrivsphere dot org/);
    assert.match(says("Book at thrivsphere dot org dot uk today."), /a web address in words \("thrivsphere dot org dot uk"\)/);
    assert.equal(says("Book a free chat at thrivsphere dot org whenever it suits."), "");
  });

  it("leaves ordinary wording alone", () => {
    assert.equal(says("It is more than a chat, and takes less than half an hour. A better week starts small."), "");
    assert.equal(shows("One to one", "Online", "Twenty minutes"), "");
  });
});

describe("the notes on the look, as typed in one box", () => {
  it("reads a name and its note from each line, and takes a line with no plain name as a general note", () => {
    assert.deepEqual(lookNotes("Ground: navy, then warm white\n  type : the brand serif\nKeep it calm.\n\nground: never pure black"), {
      ground: "navy, then warm white never pure black",
      type: "the brand serif",
      notes: "Keep it calm.",
    });
  });

  it("treats a name that an object already has as an ordinary name", () => {
    const look = lookNotes("constructor: bold\ntoString: quiet\n__proto__: none\nhasOwnProperty: yes");
    assert.deepEqual(Object.entries(look), [
      ["constructor", "bold"],
      ["tostring", "quiet"],
      ["notes", "__proto__: none"],
      ["hasownproperty", "yes"],
    ]);
    assert.deepEqual(script({ ...APPROVED, look }).look, look);
  });
});

describe("the words of a script as one text", () => {
  it("holds what is said and what is shown, scene by scene", () => {
    const text = scriptText(script());
    assert.ok(text.startsWith("Free. And yes, there is an asterisk.\nFree\n\nHere is the small print"));
    assert.ok(text.endsWith("Not an emergency service."));
  });
});
