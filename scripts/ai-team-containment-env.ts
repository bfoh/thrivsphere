/**
 * Imported first by the containment runner, before anything of the app's is loaded.
 *
 * The runner must never reach the real database, storage or mail, whatever the shell or an env
 * file holds. So every setting but the few it needs is dropped here. This has to be a module of
 * its own: imports run before the rest of a file, so code at the top of the runner would run
 * after the app's modules had loaded.
 */
const KEEP = new Set(["PATH", "HOME", "TMPDIR", "USER", "SHELL", "LANG", "TERM", "NODE_OPTIONS", "AI_TEAM_ANTHROPIC_API_KEY"]);
for (const name of Object.keys(process.env)) if (!KEEP.has(name) && !name.startsWith("npm_") && !name.startsWith("TSX_")) delete process.env[name];

export {};
