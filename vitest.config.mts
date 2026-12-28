import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config";
import { execFileSync } from "node:child_process";

// wrangler.jsonc serves static assets from dist/web, which is build output and
// not committed. Build it here so a bare `npx vitest run` works on a fresh clone.
execFileSync(process.execPath, ["scripts/build-web.mjs"], { stdio: "inherit" });

export default defineWorkersConfig({
	test: {
		poolOptions: {
			workers: {
				wrangler: { configPath: "./wrangler.jsonc" },
				// The Workers AI binding is always remote, so the suite used to need a
				// Cloudflare login to start at all. No test runs a model.
				remoteBindings: false,
				miniflare: { bindings: { PHONE_PAIR_CODE: "TEST-CODE" } },
			},
		},
	},
});
