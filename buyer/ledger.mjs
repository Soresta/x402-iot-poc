/** ledger.mjs — the append-only purchase record both buyers share. */

import { appendFileSync, existsSync, readFileSync } from "node:fs";

export function fileLedger(path) {
  return {
    append: (entry) => appendFileSync(path, JSON.stringify(entry) + "\n", "utf8"),
    read() {
      if (!existsSync(path)) return [];
      return readFileSync(path, "utf8").split(/\r?\n/).flatMap((line) => {
        try {
          return line.trim() ? [JSON.parse(line)] : [];
        } catch {
          return []; // a half-written last line
        }
      });
    },
  };
}
