import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["cjs", "esm"],
    dts: true,
    shims: true,
    clean: true,
    platform: "node",
    target: "node20",
    external: ["electron"],
    outDir: "dist",
  },
  {
    // Compiled separately and appended to the frozen preload by scripts/build-preload.mjs.
    entry: { "preload-microphone": "src/preload-microphone.ts", "preload-events": "src/preload-events.ts" },
    format: ["cjs"],
    clean: true,
    platform: "node",
    target: "chrome120",
    external: ["electron"],
    outDir: "build/preload",
  },
  {
    // The optional launcher: a preload for the host's renderer and the script that draws it (copied to dist/ by build-preload.mjs).
    entry: { "launcher-preload": "src/launcher-preload.ts" },
    format: ["cjs"],
    platform: "node",
    target: "chrome120",
    external: ["electron"],
    outDir: "build/launcher",
  },
  {
    entry: { launcher: "src/launcher-ui.ts" },
    format: ["iife"],
    platform: "browser",
    target: "chrome120",
    minify: true,
    outDir: "build/launcher",
  },
]);
