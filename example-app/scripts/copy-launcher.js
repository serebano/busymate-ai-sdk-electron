// Copies the SDK's optional launcher script next to the settings page, so the page's
// strict CSP (script-src 'self') can load it. Your app can bundle it the same way.
"use strict";
const { copyFileSync } = require("node:fs");
const { join } = require("node:path");
copyFileSync(require.resolve("@busymate/ai-electron/launcher"), join(__dirname, "..", "renderer", "launcher.js"));
