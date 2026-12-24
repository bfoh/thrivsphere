import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { ManagedRuntime } from "./managed";
import { RuntimeError, type EmployeeSpec } from "./types";

/**
 * What this application sends the provider, read from a stand-in for the provider's client.
 * Nothing here reaches the network. It shows the shape of each request; that the provider
 * accepts that shape is shown only by a real run.
 */
type Sent = { what: string; body: unknown };

function standIn(o: { outputs?: { id: string; filename: string; size_bytes: number; downloadable: boolean; created_at: string }[]; file?: Buffer } = {}) {
  const sent: Sent[] = [];
  const client = {
    beta: {
      environments: { create: async (body: unknown) => (sent.push({ what: "environment", body }), { id: "env_1" }) },
      agents: {
        create: async (body: unknown) => (sent.push({ what: "agent made", body }), { id: "agent_1", version: 1 }),
        update: async (id: string, body: unknown) => (sent.push({ what: `agent ${id} changed`, body }), { id, version: 2 }),
      },
      sessions: { create: async (body: unknown) => (sent.push({ what: "session", body }), { id: "sesn_1" }) },
      files: {
        upload: async (body: { file: { name: string } }) => (sent.push({ what: "file stored", body: body.file.name }), { id: "file_new" }),
        delete: async (id: string) => void sent.push({ what: "file deleted", body: id }),
        list: (query: unknown) => {
          sent.push({ what: "files listed", body: query });
          return (async function* () {
            yield* o.outputs ?? [];
          })();
        },
        retrieveMetadata: async (id: string) => ({ id, size_bytes: (o.file ?? Buffer.alloc(0)).length }),
        download: async (id: string) => (sent.push({ what: "file fetched", body: id }), new Response(new Uint8Array(o.file ?? Buffer.alloc(0)))),
      },
    },
  };
  let environment: string | null = null;
  const runtime = new ManagedRuntime(client as unknown as Anthropic, { read: async () => environment, save: async (id) => void (environment = id) });
  return { runtime, sent };
}

const SPEC: EmployeeSpec = {
  agentId: null,
  label: "AI employee 1",
  instructions: "You are an AI employee.",
  model: "claude-opus-5-6",
  effort: "high",
  tools: [{ name: "submit_result", description: "Say the task is finished.", inputSchema: { type: "object", properties: {} } }],
};
type AgentBody = { tools: { type: string; name?: string; configs?: unknown }[]; skills: unknown[] };

describe("what the provider is told about an AI employee", () => {
  it("gives one with no computer no computer tools and no guides, and says so every time", async () => {
    const { runtime, sent } = standIn();
    assert.deepEqual(await runtime.publishVersion(SPEC), { agentId: "agent_1", agentVersion: 1 });
    const body = sent[0].body as AgentBody;
    assert.deepEqual(body.tools.map((t) => [t.type, t.name]), [["custom", "submit_result"]]);
    // An empty list, not a list left out: left out, the provider keeps whatever the record held before.
    assert.deepEqual(body.skills, []);

    // Guides named for an AI employee without a computer are not sent: it could not open them.
    await runtime.publishVersion({ ...SPEC, agentId: "agent_1", skills: ["skill_a"] });
    assert.equal(sent[1].what, "agent agent_1 changed");
    assert.deepEqual((sent[1].body as AgentBody).skills, []);
  });

  it("gives one with a computer the computer's own tools with both web tools off, then ours, and its guides", async () => {
    const { runtime, sent } = standIn();
    await runtime.publishVersion({ ...SPEC, computer: "studio", skills: ["skill_a", "skill_b"] });
    const body = sent[0].body as AgentBody;
    assert.deepEqual(body.tools[0], { type: "agent_toolset_20260401", configs: [{ name: "web_fetch", enabled: false }, { name: "web_search", enabled: false }] });
    assert.deepEqual(body.tools.slice(1).map((t) => [t.type, t.name]), [["custom", "submit_result"]]);
    assert.deepEqual(body.skills, [
      { type: "custom", skill_id: "skill_a", version: "latest" },
      { type: "custom", skill_id: "skill_b", version: "latest" },
    ]);
  });
});

describe("a session", () => {
  it("is opened on a computer that can reach nothing, with a spending limit, and with the task's files where the kit expects them", async () => {
    const { runtime, sent } = standIn();
    await runtime.startTask({ agentId: "agent_1", agentVersion: 3, budgetCents: 960, taskId: "task-1", files: [{ name: "kit.tar.gz", fileId: "file_kit" }, { name: "narration.wav", fileId: "file_voice" }] });
    const [environment, session] = sent;
    assert.deepEqual(environment.body, { name: "ai-team", config: { type: "cloud", networking: { type: "limited", allowed_hosts: [], allow_mcp_servers: false, allow_package_managers: false } } });
    const body = session.body as { agent: unknown; environment_id: string; budget: { type: string; max_list_cost: { amount: string; currency: string } }; resources?: unknown; metadata: unknown };
    assert.deepEqual(body.agent, { type: "agent", id: "agent_1", version: 3 });
    assert.equal(body.environment_id, "env_1");
    assert.deepEqual([body.budget.type, body.budget.max_list_cost.currency, Number(body.budget.max_list_cost.amount)], ["limit", "USD", 960]);
    assert.deepEqual(body.resources, [
      { type: "file", file_id: "file_kit", mount_path: "/kit.tar.gz" },
      { type: "file", file_id: "file_voice", mount_path: "/narration.wav" },
    ]);
    assert.deepEqual(body.metadata, { task: "task-1" });

    // A task with no files sends none, and the environment is made once.
    await runtime.startTask({ agentId: "agent_1", agentVersion: 3, budgetCents: 200, taskId: "task-2" });
    assert.equal(sent.length, 3);
    assert.ok(!("resources" in (sent[2].body as object)));
  });
});

describe("the files of a session", () => {
  it("lists only what the session made, not its own copies of what it was given", async () => {
    const { runtime, sent } = standIn({
      outputs: [
        { id: "file_out", filename: "9x16.mp4", size_bytes: 1234, downloadable: true, created_at: "2026-12-24T10:00:00Z" },
        { id: "file_copy", filename: "kit.tar.gz", size_bytes: 99, downloadable: false, created_at: "2026-12-24T09:00:00Z" },
      ],
    });
    assert.deepEqual(await runtime.listOutputs("sesn_1"), [{ id: "file_out", name: "9x16.mp4", bytes: 1234, madeAt: Date.parse("2026-12-24T10:00:00Z") }]);
    assert.deepEqual((sent[0].body as { scope_id: string }).scope_id, "sesn_1");
  });

  it("fetches a file, and refuses one that is larger than it was told to expect before fetching it", async () => {
    const small = standIn({ file: Buffer.from("a small film") });
    assert.equal((await small.runtime.downloadOutput("file_out", 100)).toString(), "a small film");

    const large = standIn({ file: Buffer.alloc(200) });
    await assert.rejects(large.runtime.downloadOutput("file_out", 100), (err: unknown) => err instanceof RuntimeError && /larger than is allowed/.test(err.message));
    assert.deepEqual(large.sent.filter((s) => s.what === "file fetched"), [], "it was not fetched at all");
  });

  it("stores a file under the name it is given, and deletes one by its id", async () => {
    const { runtime, sent } = standIn();
    assert.deepEqual(await runtime.uploadFile("narration.wav", Buffer.from("sound")), { fileId: "file_new" });
    await runtime.deleteFile("file_new");
    assert.deepEqual(sent, [
      { what: "file stored", body: "narration.wav" },
      { what: "file deleted", body: "file_new" },
    ]);
  });
});
