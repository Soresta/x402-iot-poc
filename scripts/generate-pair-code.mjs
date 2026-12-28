/**
 * generate-pair-code.mjs — create the code that lets a phone become the sensor.
 *
 * Stores it as the Worker secret PHONE_PAIR_CODE and shows it once, because
 * someone has to type it on the phone. Run this yourself; do not have an agent
 * session run it, or the code ends up in the transcript.
 *
 * Running it again replaces the code. A phone that is already paired stays
 * paired until another phone connects.
 *
 * Usage:
 *   node scripts/generate-pair-code.mjs          explains, changes nothing
 *   node scripts/generate-pair-code.mjs --yes    create and store a new code
 */

import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";

if (!process.argv.includes("--yes")) {
  console.log("This creates a new pairing code, stores it as the Worker secret PHONE_PAIR_CODE\nand shows it once. Any earlier code stops working. Run again with --yes to do it.");
  process.exit(0);
}

// No 0/O, 1/I/L or U/V: people read this off one screen and type it on another.
const LETTERS = "ABCDEFGHJKMNPQRSTWXYZ23456789";
const block = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
const code = `${block()}-${block()}`;

const put = spawn("npx", ["wrangler", "secret", "put", "PHONE_PAIR_CODE"], { shell: true, stdio: ["pipe", "inherit", "inherit"] });
put.stdin.end(code);
const exit = await new Promise((resolve) => put.on("close", resolve));
if (exit !== 0) {
  console.error(`\nwrangler exited with ${exit}. Nothing was stored.`);
  process.exit(1);
}
console.log(`\nPairing code: ${code}\nOpen /sensor on the phone and type it there.`);
