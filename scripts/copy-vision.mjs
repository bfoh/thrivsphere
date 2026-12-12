/**
 * Puts the background-blur program where the meeting page can load it.
 *
 * It comes with the @mediapipe/tasks-vision package and is too big to keep in
 * git, so it is copied before every build. Served from our own site, so no
 * other company learns who is in a meeting.
 */
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.resolve("@livekit/track-processors"));
const from = path.join(path.dirname(require.resolve("@mediapipe/tasks-vision")), "wasm");
const to = path.join(import.meta.dirname, "..", "public", "vision");
mkdirSync(to, { recursive: true });
for (const name of ["vision_wasm_internal.js", "vision_wasm_internal.wasm", "vision_wasm_nosimd_internal.js", "vision_wasm_nosimd_internal.wasm"]) {
  if (existsSync(path.join(from, name))) cpSync(path.join(from, name), path.join(to, name));
  else console.warn(`copy-vision: ${name} is missing, so background blur may not work`);
}
