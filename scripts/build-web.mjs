/**
 * build-web.mjs — bundle web/ into dist/web, which Workers serves as static assets.
 *
 * Runs by itself before `wrangler dev`, `wrangler deploy` and the test suite, so
 * nobody has to remember it and dist/ never needs committing.
 */

import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WEB = join(ROOT, "web");
const OUT = join(ROOT, "dist", "web");

// Overwrite in place. `wrangler dev` watches this folder, and on Windows deleting a
// watched folder fails with EPERM and leaves the dev server hanging.
mkdirSync(OUT, { recursive: true });

for (const file of ["index.html", "sensor.html", "_headers"]) cpSync(join(WEB, file), join(OUT, file));

await build({
  entryPoints: [join(WEB, "demo.js"), join(WEB, "sensor.js"), join(WEB, "style.css")],
  outdir: join(OUT, "assets"),
  bundle: true,
  minify: true,
  format: "esm",
  target: ["es2022", "safari16"],
  logLevel: "warning",
});
