// dist/preload.js = the frozen kit v2 preload, byte for byte, followed by the
// microphone port in its own function scope. A sandboxed preload cannot
// require sibling files, so the two must live in one file.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const frozen = readFileSync(join(root, "frozen/v2/2.0.0/electron/preload.js"));
const microphone = readFileSync(join(root, "build/preload/preload-microphone.js"), "utf8");
const tail =
  "\n// ── BusymateMicrophone (wire 1, adapter 1.0.0) — @busymate/ai-electron ──\n" +
  "(function () {\n" + microphone.trimEnd() + "\n})();\n";
const events = readFileSync(join(root, "build/preload/preload-events.js"), "utf8");
const eventsTail =
  "\n// ── BusymateEvents (follow-ups + openers channel) — @busymate/ai-electron ──\n" +
  "(function () {\n" + events.trimEnd() + "\n})();\n";
mkdirSync(join(root, "dist"), { recursive: true });
// preload.js = identity + microphone + events; preload-events.js = identity + events (microphone: false).
writeFileSync(join(root, "dist/preload.js"), Buffer.concat([frozen, Buffer.from(tail + eventsTail, "utf8")]));
writeFileSync(join(root, "dist/preload-events.js"), Buffer.concat([frozen, Buffer.from(eventsTail, "utf8")]));
for (const name of ["launcher-preload.js", "launcher.global.js"]) copyFileSync(join(root, "build/launcher", name), join(root, "dist", name === "launcher.global.js" ? "launcher.js" : name));
console.log("wrote dist/preload.js, dist/preload-events.js, dist/launcher-preload.js, dist/launcher.js");
