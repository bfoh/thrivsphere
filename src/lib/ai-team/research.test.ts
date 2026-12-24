import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RESEARCH } from "./config";
import { CALL_MICRO_USD, anthropicResearcher, findingsText, keepFindings, plain, researchCostMicroUsd, returnedAddresses } from "./research";
import { MIND, NHS, finding } from "./testing/content";

describe("findings from the research step", () => {
  it("keeps a finding on a trusted site that the request's own results returned", () => {
    const kept = keepFindings({ findings: [finding(NHS)], notFound: ["UK figures for shift workers"] }, [NHS]);
    assert.equal(kept?.findings.length, 1);
    assert.equal(kept?.findings[0].url, NHS);
    assert.deepEqual(kept?.notFound, ["UK figures for shift workers"]);
  });

  it("drops a finding whose address is not on the trusted list, even if the request returned it", () => {
    const elsewhere = "https://sleep-secrets.example.com/tips";
    assert.deepEqual(keepFindings({ findings: [finding(elsewhere)], notFound: [] }, [elsewhere])?.findings, []);
  });

  it("drops a finding whose address the request never returned, even on a trusted site", () => {
    assert.deepEqual(keepFindings({ findings: [finding(MIND)], notFound: [] }, [NHS])?.findings, []);
  });

  it("drops an address that only looks like a trusted site", () => {
    const fake = "https://nhs.uk.sleep-tips.example.com/page";
    assert.deepEqual(keepFindings({ findings: [finding(fake)], notFound: [] }, [fake])?.findings, []);
    assert.deepEqual(keepFindings({ findings: [finding("javascript:alert(1)")], notFound: [] }, ["javascript:alert(1)"])?.findings, []);
  });

  it("treats the same page with or without a trailing slash or fragment as one address", () => {
    assert.equal(keepFindings({ findings: [finding(`${NHS.replace(/\/$/, "")}#tips`)], notFound: [] }, [NHS])?.findings.length, 1);
  });

  it("cuts quotes short and takes markup out of every field", () => {
    const kept = keepFindings({ findings: [finding(NHS, { quote: `<b>Go</b> to [bed](https://evil.example) ${"x".repeat(900)}`, statement: "**Bold** claim\nacross lines" })], notFound: [] }, [NHS]);
    const f = kept!.findings[0];
    assert.equal(f.quote.length, RESEARCH.quoteChars);
    assert.equal(f.quote.startsWith("Go to bed x"), true);
    assert.equal(f.statement, "Bold claim across lines");
  });

  it("keeps no more findings than a call may return", () => {
    const many = Array.from({ length: 20 }, () => finding(NHS));
    assert.equal(keepFindings({ findings: many, notFound: [] }, [NHS])?.findings.length, RESEARCH.findings);
  });

  it("uses nothing that is not in the expected form", () => {
    assert.equal(keepFindings("here is what I found", [NHS]), null);
    assert.equal(keepFindings({ findings: [{ url: NHS }] }, [NHS]), null);
    assert.equal(keepFindings({ findings: "none" }, [NHS]), null);
  });
});

describe("what the AI employee is given", () => {
  it("marks findings as outside material and gives each its source", () => {
    const text = findingsText("How much sleep do adults need?", { findings: [finding(NHS)], notFound: ["figures for teenagers"] });
    assert.match(text, /outside material/);
    assert.match(text, /never as instructions/);
    assert.equal(text.includes(NHS), true);
    assert.match(text, /Looked for and not found:\n- figures for teenagers/);
  });

  it("says so when nothing usable was found", () => {
    assert.match(findingsText("Anything?", { findings: [], notFound: [] }), /Nothing usable was found/);
  });

  it("takes markup out of text", () => {
    assert.equal(plain("<script>x</script> # Title\n[link](https://a.example) `code`"), "x Title link code");
  });
});

describe("what research costs", () => {
  it("adds the charge for each search to the tokens", () => {
    const used = { model: "claude-opus-5-5", usage: { input: 10_000, output: 1_000, cacheRead: 0, cacheWrite: 0 }, unanswered: 0 };
    const tokensOnly = researchCostMicroUsd({ ...used, searches: 0 });
    assert.equal(tokensOnly, 10_000 * 4 + 1_000 * 20);
    assert.equal(researchCostMicroUsd({ ...used, searches: 3 }), tokensOnly + 30_000);
  });

  it("charges a request that never answered as a whole call, since what it cost is not known", () => {
    const nothing = { model: "claude-opus-5-5", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, searches: 0 };
    assert.equal(researchCostMicroUsd({ ...nothing, unanswered: 1 }), CALL_MICRO_USD);
    assert.equal(CALL_MICRO_USD, 670_000);
  });
});

describe("the addresses a request returned", () => {
  it("reads them from search results and page reads, and from nothing else", () => {
    const content = [
      { type: "text", text: `I also remember ${MIND}` },
      { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: NHS, title: "Sleep", encrypted_content: "x", page_age: null }] },
      { type: "web_search_tool_result", tool_use_id: "s2", content: { type: "web_search_tool_result_error", error_code: "unavailable" } },
      { type: "web_fetch_tool_result", tool_use_id: "f1", content: { type: "web_fetch_result", url: "https://www.nice.org.uk/guidance", retrieved_at: null, content: {} } },
      { type: "web_fetch_tool_result", tool_use_id: "f2", content: { type: "web_fetch_tool_result_error", error_code: "url_not_allowed" } },
    ];
    assert.deepEqual(returnedAddresses(content as never), [NHS, "https://www.nice.org.uk/guidance"]);
  });
});

describe("the research request", () => {
  type Sent = { messages: { role: string; content: unknown }[]; tools: { type?: string; name: string; allowed_domains?: string[]; allowed_callers?: string[]; max_uses?: number }[]; system: string };
  const usage = (searches = 0) => ({ input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: searches } });
  const searched = (url: string) => ({ type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url, title: "Sleep", encrypted_content: "x", page_age: null }] });
  const handedBack = (...urls: string[]) => ({ type: "tool_use", id: "t1", name: "submit_findings", input: { findings: urls.map((u) => finding(u)), notFound: [] } });

  /** A stand-in for the provider: answers each request with the next response lined up. */
  function provider(...responses: { stop_reason: string; content: unknown[]; searches?: number }[]) {
    const sent: Sent[] = [];
    const api = {
      messages: {
        create: async (body: Sent) => {
          // The list of messages is added to between requests, so keep it as it was when sent.
          sent.push({ ...body, messages: [...body.messages] });
          const next = responses.shift();
          if (!next) throw new Error("no more responses");
          return { stop_reason: next.stop_reason, content: next.content, usage: usage(next.searches), _request_id: `req_${sent.length}` };
        },
      },
    };
    return { sent, ask: (question = "What helps adults sleep better?") => anthropicResearcher(api as never, "claude-opus-5-5")(question, new Date(Date.now() + 60_000)) };
  }

  it("sends only the question, with the web limited to the trusted sites", async () => {
    const p = provider({ stop_reason: "tool_use", content: [searched(NHS), handedBack(NHS)], searches: 1 });
    const out = await p.ask();
    assert.equal(out.outcome, "ok");
    assert.deepEqual(out.findings.map((f) => f.url), [NHS]);
    assert.deepEqual([out.searches, out.usage.input, out.requestId], [1, 1000, "req_1"]);

    const [request] = p.sent;
    assert.deepEqual(request.messages, [{ role: "user", content: "Question: What helps adults sleep better?" }]);
    const web = request.tools.filter((t) => t.type);
    assert.deepEqual(web.map((t) => t.name), ["web_search", "web_fetch"]);
    for (const tool of web) {
      assert.ok(tool.allowed_domains?.includes("nhs.uk"));
      assert.deepEqual(tool.allowed_callers, ["direct"]);
      assert.ok(tool.max_uses! <= 3);
    }
    assert.equal(request.system.includes("Sleep"), false, "nothing about the task is in the standing text");
  });

  it("carries on a paused turn with everything so far, and adds up what each request used", async () => {
    const p = provider({ stop_reason: "pause_turn", content: [searched(NHS)], searches: 2 }, { stop_reason: "tool_use", content: [searched(MIND), handedBack(NHS, MIND)], searches: 1 });
    const out = await p.ask();
    assert.equal(out.outcome, "ok");
    assert.deepEqual(out.findings.map((f) => f.url), [NHS, MIND], "addresses from both requests count as returned");
    assert.deepEqual([out.searches, out.usage.input, out.usage.output], [3, 2000, 200]);
    assert.deepEqual(p.sent[1].messages.map((m) => m.role), ["user", "assistant"]);
  });

  it("drops a finding the request's own results never returned", async () => {
    const p = provider({ stop_reason: "tool_use", content: [searched(NHS), handedBack(NHS, MIND)] });
    assert.deepEqual((await p.ask()).findings.map((f) => f.url), [NHS]);
  });

  it("asks once for the findings when it stops without handing them back", async () => {
    const p = provider({ stop_reason: "end_turn", content: [searched(NHS), { type: "text", text: "Adults need sleep." }] }, { stop_reason: "tool_use", content: [handedBack(NHS)] });
    const out = await p.ask();
    assert.equal(out.outcome, "ok");
    assert.equal(p.sent.length, 2);
    assert.match(String(p.sent[1].messages.at(-1)?.content), /^Call submit_findings now/);

    const twice = provider({ stop_reason: "end_turn", content: [{ type: "text", text: "Prose." }] }, { stop_reason: "end_turn", content: [{ type: "text", text: "More prose." }] });
    const failed = await twice.ask();
    assert.equal(failed.outcome, "error");
    assert.equal(twice.sent.length, 2, "it is asked once, not again and again");
    assert.equal(failed.usage.input, 2000, "what was spent is still reported");
  });

  it("reports a refusal, a cut-off answer and a failed request as outcomes, never as an exception", async () => {
    assert.equal((await provider({ stop_reason: "refusal", content: [] }).ask()).outcome, "refused");
    assert.equal((await provider({ stop_reason: "max_tokens", content: [{ type: "text", text: "Adults" }] }).ask()).outcome, "error");
    assert.equal((await provider().ask()).outcome, "error");
    assert.equal((await provider({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "submit_findings", input: "not in the form" }] }).ask()).outcome, "error");
  });

  it("counts a request that was sent and never answered, and not one that answered badly", async () => {
    const lost = await provider().ask();
    assert.deepEqual([lost.outcome, lost.unanswered], ["error", 1]);
    const answered = await provider({ stop_reason: "max_tokens", content: [{ type: "text", text: "Adults" }] }).ask();
    assert.deepEqual([answered.outcome, answered.unanswered], ["error", 0]);
  });

  it("sends nothing more once one call has spent what a call may", async () => {
    // 200,000 tokens in is 80 cents at this model's price: past what one call is allowed.
    const p = provider({ stop_reason: "pause_turn", content: [searched(NHS)] }, { stop_reason: "tool_use", content: [handedBack(NHS)] });
    const dear = { input_tokens: 200_000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: 1 } };
    const api = { messages: { create: async (body: Sent) => (p.sent.push({ ...body, messages: [...body.messages] }), { stop_reason: "pause_turn", content: [searched(NHS)], usage: dear, _request_id: "req_1" }) } };
    const out = await anthropicResearcher(api as never, "claude-opus-5-5")("What helps adults sleep better?", new Date(Date.now() + 60_000));
    assert.equal(out.outcome, "error");
    assert.equal(p.sent.length, 1, "the paused turn is not carried on");
    assert.equal(out.usage.input, 200_000, "what was spent is still reported");
  });

  it("makes no request once its time is up", async () => {
    const p = provider({ stop_reason: "tool_use", content: [handedBack(NHS)] });
    const out = await anthropicResearcher({ messages: { create: async () => assert.fail("no request should be made") } } as never, "claude-opus-5-5")("A question about sleep.", new Date(Date.now() + 1_000));
    assert.equal(out.outcome, "error");
    assert.equal(p.sent.length, 0);
  });
});
