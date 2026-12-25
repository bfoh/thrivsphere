/**
 * Put the studio kit and the media team's guides where their tasks can use them.
 *
 * A video is made on a sealed computer from a kit (the pages, type, pictures and recorder a video
 * is made with) and with written guides. Both are kept outside this repository. A task needs the
 * kit as a file at the AI provider, and the guides as records there; this application finds them
 * through the table `ai_media_assets`. This script uploads the kit and records its id, and the
 * guides' ids, in that table. Until it has been run, no script can be approved: the Videos page
 * says the computer a video is made on is not set up yet.
 *
 * It writes to the AI provider's workspace and to the database DATABASE_URL names, so it is run
 * by the developer, on purpose, once the owner has said yes to both. Without --apply it reads
 * the kit and the guides file and says what it would do: nothing is sent and nothing is stored.
 *
 *   npx tsx scripts/ai-team-studio-sync.ts --kit <the kit's folder> --guides <the guides' ids file>
 *   npx dotenv -e .env.local -- npx tsx scripts/ai-team-studio-sync.ts --kit <folder> --guides <file> --apply
 *
 * The guides' ids file is the one the studio test kit writes when it puts the guides at the
 * provider: { "<guide name>": { "id": "skill_…", "hash": "…" }, … }.
 *
 * Safe to run again. A kit whose content has not changed is not uploaded twice.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import Anthropic, { toFile } from "@anthropic-ai/sdk";
import { and, eq } from "drizzle-orm";
import { aiMediaAssets } from "../src/db/schema";
import { ENV } from "../src/lib/ai-team/config";
import { STUDIO } from "../src/lib/ai-team/media/studio";
import { SCRIPT_GUIDES } from "../src/lib/ai-team/tools/propose-video";
import { MOTION_GUIDES } from "../src/lib/ai-team/tools/submit-video";

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(name);
  return i === -1 ? null : (argv[i + 1] ?? null);
};
const apply = argv.includes("--apply");
const stop = (why: string): never => {
  console.error(why);
  process.exit(1);
};

/** Left out of the kit: other people's packages, and the folders a film's own work leaves behind. */
const LEFT_OUT = new Set(["node_modules", ".DS_Store", "look", "out"]);
/** Files the kit cannot work without. If one is missing, this is not the kit's folder. */
const MUST_HOLD = ["README.md", "record.mjs", "showcase.html", "kit.css", "lib.js"];

/** Every file of the kit, by its path inside it, in a fixed order. */
function filesOf(dir: string, at = dir): string[] {
  return readdirSync(at)
    .filter((name) => !LEFT_OUT.has(name))
    .sort()
    .flatMap((name) => {
      const path = join(at, name);
      return statSync(path).isDirectory() ? filesOf(dir, path) : [relative(dir, path)];
    });
}

/** A fingerprint of the kit's content: every file's path and bytes. It does not change when only dates do. */
function kitHash(dir: string, files: string[]): string {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(`${file}\0`);
    hash.update(readFileSync(join(dir, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

async function main() {
  const kit = flag("--kit") ?? stop("Say where the kit is: --kit <folder>. Nothing was done.");
  const guidesFile = flag("--guides") ?? stop("Say where the guides' ids are: --guides <file>. Nothing was done.");
  if (!existsSync(kit) || !statSync(kit).isDirectory()) stop(`There is no folder at ${kit}. Nothing was done.`);
  const missing = MUST_HOLD.filter((name) => !existsSync(join(kit, name)));
  if (missing.length) stop(`That folder does not look like the kit: it has no ${missing.join(", ")}. Nothing was done.`);

  const files = filesOf(kit);
  const bytes = files.reduce((n, f) => n + statSync(join(kit, f)).size, 0);
  const hash = kitHash(kit, files);

  const known = JSON.parse(readFileSync(guidesFile, "utf8")) as Record<string, { id?: unknown; hash?: unknown } | undefined>;
  const guides = [...new Set([...MOTION_GUIDES, ...SCRIPT_GUIDES])].map((name) => ({ name, id: known[name]?.id, hash: known[name]?.hash }));
  const bad = guides.filter((g) => typeof g.id !== "string" || !/^skill_[A-Za-z0-9]+$/.test(g.id));
  if (bad.length) stop(`The guides' ids file has no usable id for: ${bad.map((g) => g.name).join(", ")}. Put those guides at the provider first. Nothing was done.`);

  console.log(`The kit: ${files.length} files, ${(bytes / 1_048_576).toFixed(1)} MB, fingerprint ${hash.slice(0, 16)}.`);
  console.log(`The guides: ${guides.map((g) => g.name).join(", ")}.`);

  if (!apply) {
    console.log(`\nWith --apply this would:\n  1. upload the kit to the AI provider as ${STUDIO.kitFile}, unless a kit with this fingerprint is already recorded;\n  2. record the kit's id and the ${guides.length} guides' ids in ai_media_assets, in the database DATABASE_URL names.\nNothing was sent and nothing was stored.`);
    return;
  }

  const key = process.env[ENV.apiKey];
  if (!key) stop(`${ENV.apiKey} is not set. Nothing was done.`);
  if (!process.env.DATABASE_URL) stop("DATABASE_URL is not set. Nothing was done.");
  // Loaded only now, so that a run without --apply never opens the database.
  const { getDb } = await import("../src/db/client");
  const db = getDb();
  const now = new Date();

  const [recorded] = await db.select().from(aiMediaAssets).where(and(eq(aiMediaAssets.kind, "kit"), eq(aiMediaAssets.name, STUDIO.kit))).limit(1);
  if (recorded?.hash === hash) {
    console.log("\nThe kit: already recorded with this fingerprint. Not uploaded again.");
  } else {
    const work = mkdtempSync(join(tmpdir(), "kit-"));
    try {
      const archive = join(work, STUDIO.kitFile);
      // The same archive the test films were made from: the kit's own files at the top level.
      execFileSync("tar", ["-czf", archive, "-C", kit, ...[...LEFT_OUT].flatMap((name) => ["--exclude", name]), "."], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
      const client = new Anthropic({ apiKey: key });
      const file = await client.beta.files.upload({ file: await toFile(readFileSync(archive), STUDIO.kitFile, { type: "application/gzip" }) });
      // Said before it is recorded: if the next step fails, this is the id of the file that was left at the provider.
      console.log(`\nThe kit: uploaded (${file.id}). Recording it…`);
      await db
        .insert(aiMediaAssets)
        .values({ kind: "kit", name: STUDIO.kit, hash, remoteId: file.id, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: [aiMediaAssets.kind, aiMediaAssets.name], set: { hash, remoteId: file.id, updatedAt: now } });
      console.log("The kit: recorded.");
      // A task that is running was given the earlier file when it started, so that file is left where it is.
      if (recorded) console.log(`The earlier kit file is still at the provider (${recorded.remoteId}). Delete it there once no video is being made.`);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  for (const guide of guides) {
    const values = { hash: typeof guide.hash === "string" ? guide.hash : "", remoteId: guide.id as string, updatedAt: now };
    await db
      .insert(aiMediaAssets)
      .values({ kind: "guide", name: guide.name, createdAt: now, ...values })
      .onConflictDoUpdate({ target: [aiMediaAssets.kind, aiMediaAssets.name], set: values });
  }
  console.log(`The guides: ${guides.length} recorded.`);
  console.log("\nDone. A script can now be approved on the Videos page, once a motion designer is hired and switched on.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
