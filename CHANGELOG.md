# Changelog

All notable changes to this project. Dates are the day the work was done and
verified, not the day it was planned.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning is [semantic](https://semver.org/spec/v2.0.0.html).

**Testnet only.** Every version in this file settles on Base Sepolia with faucet
USDC. No release has ever been wired for real value.

---

## [Unreleased]

Work done in December 2026, after the nine-week programme ended. Deployed 2026-12-28
as `671737ea`. Not yet tried with a real phone or from a Claude session.

### Fixed: the buyer signed whatever the seller asked for

The buyer compared its limits with the price in the Agent Card. The x402 client
then signed the amount in the `402`, which nobody compared with anything. Shown on
2026-12-28 with a stand-in seller and an empty wallet: advertised `$0.001`, asked for
`$5.00`, got a signature for `$5.00`. The per-call limit and the 24-hour cap therefore
held only against honest sellers. All buyers now go through `buyer/purchase.mjs`,
which refuses to sign for more than the advertised price, for any other token or
network, or for a resource on another site. `pay.mjs` had the same hole and is limited
by `MAX_PER_CALL`.

Also fixed there: two purchases started at the same moment could both fit under a cap
with room for one, and a request that failed before anything was signed was counted as
spent.

### Added

- **A real sensor.** A phone measures vibration, signs one reading a second with a key
  it cannot export, and the seller sells the last 30 seconds at `GET /api/vibration`.
  Nothing is for sale while no phone is connected.
- **A buyer that decides.** `buyer/mcp-server.mjs` lets Claude look at the catalogue, buy
  and check its spending. The limits are in code that Claude cannot reach.
- **A new demo page**, in English and Turkish. Unpaid readings are shown without a value,
  and the server does not send one. A payment opens them.
- 37 tests and 5 mutations.

### Changed

- The pages are static files built from `web/`; `src/demo.ts` keeps only the feed.
- The test suite no longer needs a Cloudflare login.
- `mutation-check.mjs` counted a suite that never started as a caught mutation. It now
  counts only a test that ran and failed.

### Documentation

- **Friday demos #1–#8 and the W4 midpoint gate recorded as held**: online meetings, with a weekly report each week and the manager reviewing the repo. Recorded as reported by the intern on 2026-09-15; it corrects the "NOT HELD" entries in the W4–W8 reports, each of which now carries a dated correction note. Programme tasks: 41 of 56, 261 of 360 h. Demo Day is still open.

- `OPEN-ITEMS.md` and `PENDING-HUMAN-TESTS.md` now list only what is still open.
  `OPEN-ITEMS.md` ends with a done / not-done summary for the manager. Closed items
  and their write-ups stay in `VERIFICATION.md`, this changelog, and both files as
  tagged at v1.2.0, which each file links.
- References elsewhere to closed items (the Agent Card "still to sign", the human
  tests "open since Week 3") updated in the revenue memo, role proposal, funnel
  fixes, distribution calendar, handoff and clean-exit checklist.

## [1.2.0] — 2026-09-14

The stranger-test release. v1.1.0 was checked by the people who built it. This
release is what happened when people who had not built it followed the docs: two
first-time users, one quickstart, one README, one 30-second look at the demo page.
Every stop they hit was a documentation defect, and each is fixed below.

### Changed — the demo page says the one thing a visitor missed

The 30-second test answer was *"we make a payment in exchange for data read from a
sensor"*. The tester understood the transaction and missed that no person is
paying. The page now opens with **"No human is paying here. A piece of software is
buying data from this API on its own."** Deployed `cb0a79fc`; the live smoke test
from HANDOFF §2.2 passed.

### Documentation — submission scan

- Removed claims that the Agent Card is unsigned from the launch post draft, the
  readiness deck and the research board. It has been signed since 2026-09-11.
- A dated status banner on each weekly report (W3–W9) points at the later state.
  The reports themselves are kept as written.
- B6 (24 h run) is recorded as a decision: left PARTIAL and reported with the real
  numbers, with acceptance left to the manager.
- `ERRORS.md` re-checked against the code: 28 codes emitted, 0 undocumented.
- Stale lines in the role proposal fixed: signed cards "to implement" and "four" findings.

### Added — the Demo Day slide file

`docs/week9/demo-day-deck.pptx`: 15 slides with speaker notes, following the
programme's deck spine (use-case → live run with an external agent paying → funnel
numbers → memo highlights → months 3–6 → the ask). It uses the real evidence
screenshots, and every figure is taken from the verified documents. Rendered through
PowerPoint and checked slide by slide. Not yet rehearsed (B7).

### Fixed — the quickstart could not work as written

Found by the first stranger test (B1). The tester stalled at step 4 with
`ECONNREFUSED 127.0.0.1:8787`. `QUICKSTART.md` told them to set `SELLER_URL`, but
`buyer/pay.mjs` only ever read `RESOURCE_URL`: unset it throws, and copied from
`.env.example` it points at localhost. The quickstart has shipped like this since
Week 7, and nobody had followed it from scratch.

- `pay.mjs` falls back to `${SELLER_URL}/api/readings` when `RESOURCE_URL` is unset,
  prints the URL it is about to pay, and on a refused connection says which
  variable caused it. Checked both paths: the localhost case prints the hint and
  pays nothing; the quickstart's two-line `.env` returns `200` against the live
  Worker.
- `QUICKSTART.md`: "exactly these two lines", do not start from `.env.example`.
  Troubleshooting now gives the real cause, and the expected output matches what
  the script prints.
- `.env.example`: `RESOURCE_URL` commented out, both `SELLER_URL` values explained.

### Added — a wallet walkthrough for people who have never used one

Same tester. **The wallet was the hardest part:** adding Base Sepolia to MetaMask
and finding the private key. The quickstart said "create an account and copy its
private key" and nothing more.

- `QUICKSTART.md` step 1 is now five sub-steps, checked against MetaMask's own
  help pages and Base's network documentation: create an account, copy the
  address, the faucet (20 USDC every 2 hours), adding the network and the USDC
  token (marked optional, because paying does not need it), and exporting the key.
  Safety notes (throwaway account, `.env` only) and three new troubleshooting
  entries: address pasted instead of key, wrong account funded, wrong network at
  the faucet.
- **`buyer/buyer-key.mjs`**: MetaMask shows exported keys without `0x`, which viem
  rejects with a stack trace. Keys are now accepted with or without `0x`, with
  stray quotes or spaces. An address pasted by mistake gets a plain message.
  Nothing about the key is ever printed. Checked: `0x`, no `0x`, and quoted keys
  give the same address; an address and an empty value are refused. Used by
  `pay.mjs`, `agent.mjs` and the test harness.
- The README and the tutorial link to the walkthrough. The quickstart no longer
  promises five minutes to someone starting without a wallet.

### Fixed — "Run your own seller" could not start without a Cloudflare login

Same tester, README path. Step 5, `npx wrangler dev`, failed with *"Failed to start
the remote proxy session … Timed out waiting for authorization code"*. The Workers
AI binding always runs remotely, even in local development, so `wrangler dev`
needs Cloudflare credentials before it serves anything. The README listed "a
Cloudflare account" as a requirement but never said to log in, or why.

- README step 5 now offers two paths: `npx wrangler login` then `npx wrangler dev`,
  or **`npm run dev:local`** with no account at all.
- **`scripts/dev-local.mjs`** generates `wrangler.local.jsonc` (gitignored) from
  `wrangler.jsonc` on every run, minus the `ai` binding, so it cannot drift from
  the real config, and starts `wrangler dev` with it.
- Reproduced with no credentials present (empty home directory, `CI=true`): the
  real config exits in 1.9 s asking for `wrangler login`. `dev:local` serves in
  15 s: `/api/readings` `402`, `/api/device/status` `200`, `/api/inference` `402`
  unpaid. A paid inference request gets `503 inference_unavailable`. The middleware
  does not settle responses of `400` and above, which is the path verified on-chain
  for a failing device. Not yet observed end to end with the agent against `dev:local`.
- The requirements line and a new gotcha say which parts need an account.
- **Second stop on the same path.** After logging in, the tester's new account
  failed with *"You need to register a workers.dev subdomain before running the dev
  command in remote mode"*. The AI proxy uses a remote preview, and a fresh account
  has no subdomain. README step 5 and gotcha 11 now say to register the free
  subdomain once in the dashboard, or to use `npm run dev:local`.

## [1.1.0] — 2026-09-14

The verification and submission release. v1.0.0 was the point at which the
README's claims could be reproduced. This release is what re-checking those claims
against the chain, a concurrent burst and a real browser turned up, fixed and
pinned by tests. Status of every check: [`docs/VERIFICATION.md`](./docs/VERIFICATION.md).

### Documentation

- **README restructured.** The architecture diagram showed the idempotency key
  written *after* settlement, which is the claim withdrawn below. It now follows
  the real order, and includes the rate limiter and card verification. Stale
  statements are gone: "four defects", an unverified `Ctrl+C`, and an Agent Card
  that "activates when the key is generated". Gotchas are renumbered, with four
  new ones. The full results table moved to `docs/VERIFICATION.md`.
- **`docs/README.md`**: a map of every document, with what each is for.
- **Removed `subscribers.csv`** from the repo root. It held no addresses, only an
  `export_unauthorized` error response saved by the handoff's export command, which
  wrote into the working tree. The command now writes to Downloads.
- `docs/402-transcript.txt` moved to `docs/evidence/week2-402-transcript.txt`.
- Final-state figures refreshed in `HANDOFF.md`, `CLEAN-EXIT-CHECKLIST.md`,
  `OPEN-ITEMS.md`, the Demo Day deck, the revenue memo and post #3: 382 purchases
  and $0.405 (was 189 and $0.191), 81 tests, 11/11 mutations. A secrets scan of
  the full history: 312 matches (270 distinct), all Base Sepolia transaction
  hashes.

### Fixed

- **The spending cap reset at UTC midnight.** The buyer summed ledger entries
  dated "today" in UTC, so an agent running across midnight could spend up to
  twice its cap inside 24 hours. It is now a rolling 24-hour window
  (`buyer/budget.mjs`), pinned by regression test 5.

### Added

- **HTTP integration tests** (`test/http.spec.ts`, 19 tests) through `SELF.fetch`,
  including the concurrent rate-limit burst through the real Durable Object.
- **`scripts/mutation-check.mjs`** — reintroduces seven known defects one at a
  time and expects the suite to go red. **7 of 7 caught.** Restores in `finally`
  and refuses to report if any file differs afterwards, because the first,
  throwaway version of this check crashed mid-mutation and left a bug in the tree.
- **Per-IP rate-limit bucket** (`IP_RATE_LIMIT_QUOTA`). The payer address the
  limiter keys on comes from an unverified proof, so it could be rotated.

- **Agent Card signing** (`src/card-signing.ts`), using the A2A v1.0 §8.4
  signature format read from the specification source: detached JWS over the
  JCS-canonicalized card minus `signatures`, ES256, `kid` as the RFC 7638
  thumbprint, `jku` pointing at the new `/.well-known/jwks.json`. The buyer
  verifies against a **pinned** public key and refuses to buy on an unsigned or
  invalid card. **Activated the same day** by the key holder with
  `node scripts/generate-card-key.mjs --yes`, which stores the private key via
  stdin and never prints it. The buyer exits at startup if the pinned key is not a
  valid P-256 public key. Not a claim of A2A v1.0 schema compliance for the
  card body.

### Changed

- **Rate limiting moved from KV to a `RateLimiter` Durable Object.** Measured on
  the deployed Worker: 30 simultaneous requests from one payer passed a quota of
  10 **30 times out of 30** with KV; **exactly 10** with the Durable Object.
- **Inference input is validated before the `402`** via a `validate` hook on the
  payment gate. Empty or over-length text is `400`; the old silent sample
  substitution and truncation are gone.

### Fixed — an ad blocker hid the live feed, and the page kept saying "Reconnecting…"

A browser extension on the maintainer's own machine refused `/api/events` with
`net::ERR_BLOCKED_BY_CLIENT`, most likely because the path looks like an analytics
endpoint to tracker filter lists. The feed never connected, the Live Events panel
stayed empty through real purchases, and the status said "Reconnecting…"
indefinitely. A professor or a stranger with a common blocker would have seen
the same thing.

- The feed moved to `/api/feed/settlements`, and the page and Agent Card use it.
  `/api/events` stays as an alias.
- After three failed attempts the status reads **"Polling"**, with a tooltip saying
  the live feed is unavailable and receipts still refresh every 10 s. That is
  what the page is doing at that point.
- `/favicon.ico` returns 204 instead of a 404 in the console.

After a reload, the maintainer reported the live feed working in that same browser.
Checked here: the new path streams on the deployed Worker (`57efe9ed`),
the card advertises it, and `/api/readings` is still 402. 81 tests.

### Fixed — the Live Events panel replayed one settlement every 25 seconds

Every SSE stream started without a cursor and sent the stored `latest_event` on
its first poll. Workers streams close after 25 s and the page reconnects, so the
panel filled with copies of one payment: **31 copies of the same 12:18:29
settlement** on 2026-09-14. The planned close also went through the error path,
which is why screenshots showed "Reconnecting…".

The page now sends the last event it has seen as `?since=`. A first connection
starts at the latest stored event instead of replaying it. The server announces
its planned close, so the page reconnects at once without touching the status.
Checked on the deployed Worker over 145 s: the panel stayed empty through several
reconnects, one real payment appeared once within a second and was not repeated,
and the status read "Live" throughout. 4 regression tests, 2 HTTP tests over the
real stream, and a mutation. **79 tests, 11 of 11 mutations caught.**

### Fixed — demo page stat cards said "today" and meant "last 20"

"Settlements today", "Total volume" and "Distinct payers" were computed from the
last 20 receipts the page had fetched. A 2026-09-14 screenshot showed 20 on a day
with two purchases. The SSE handler also kept its own since-page-load counter,
which overwrote the cards between polls. The cards are relabelled to what they
measure, and only the poll writes them. Evidence: `docs/evidence/`.

### Fixed — the spending cap missed a payment, and counted refusals

From the 2026-09-11 unattended run (`docs/soak-runs/SOAK-2026-09-11.md`). The run
shows 147 buyer → seller transfers on-chain and 146 successes in the ledger. The
odd one out settled at 16:49, and the seller logged a receipt for it. The buyer
went offline mid-request, saw `fetch failed`, and recorded nothing, so the cap
undercounted it. A network error during a paid request is now recorded as
`payment_unconfirmed` and counts against the cap.

The fix exposed a second bug: `cap_reached` entries carry the price that was
refused, and the cap summed them as spend. Only `success` and
`payment_unconfirmed` count now. Regression test and mutation added.

Soak runs now write `docs/soak-runs/soak-<date>.log` instead of appending to the
week 3 evidence file.

### Fixed — failed settlements were counted as sales

The middleware sets a `payment-response` header on failure as well as success,
and `recordSettlement` recorded anything carrying one. Since week 3, every
failed settlement became a receipt with no transaction hash, and the demo page,
`/api/payers` and `/api/metrics/daily` counted it as a sale. On the deployed
Worker: **100 settlements / $0.101 before the fix, 97 / $0.098 after.** Two of
the three were the "transient failures" in the week 5 soak run.

Only `success:true` with a transaction is recorded now. Old entries are kept and
filtered on read, not deleted. The buyer-side figures quoted elsewhere (189
purchases; 111 in the soak run) were never affected — the ledger only records
`200` responses.

### Corrected — two limitations this project stated were wrong

Both were published in this changelog, the README, `ERRORS.md`, the real-value
memo, the tutorial and three post drafts. Both have been corrected everywhere they
appeared, and are recorded here rather than silently removed.

- **"Paid but undelivered" does not happen.** The claim was that a device failure
  after settlement left the buyer charged with no data. The x402 middleware in
  fact settles only when the handler returns a status below 400, and cancels
  otherwise. Verified on-chain: two paid requests against a deliberately broken
  device returned `503`, and the buyer's USDC balance was `40757000` before and
  after. The Week 3 evidence had shown no `payment-response` header on the failed
  request all along; it was misread.
- **There is no "write-after-settle window."** The claim — inherited from the
  original project brief — was that the replay key is written after settlement,
  leaving a crash window. The key is written inside the handler, which runs
  before settlement. Proven by resending a proof whose request had failed: it
  returned `payment_already_used` although nothing had settled.

The real side effect runs the other way and is small: a proof whose request fails
is already recorded, so resending that exact proof returns
`payment_already_used` although nothing was charged. Documented in `ERRORS.md`
and tracked as open item A7.

---

## [1.0.0] — 2026-09-08

First tagged release. The payment path is complete, the controls that protect it
are verified, and the regressions that reached production are covered by tests.

This is not "finished". It is the point at which the claims in the README can be
reproduced by someone else, and the known gaps are written down rather than
discovered.

### Added

- **A2A price negotiation** (`GET /api/negotiate`). A buyer whose mandate cannot
  cover the asking price can counter-offer; the seller accepts at or above list
  price and otherwise declines with the real price attached. This seller does not
  discount, and says so. Negotiation is free, non-binding, and re-checked at
  payment.
- **Regression test suite** (`test/regressions.spec.ts`) — 26 tests, one per bug
  that actually shipped. Verified by mutation: reintroducing each defect turns
  the suite red.
- **Seller binding on mandates.** A mandate names the seller it authorizes; the
  seller now checks that name against its own origin and returns
  `403 mandate_wrong_seller` if they differ. Without it, a mandate written for a
  cheap API was spendable at an expensive one.

### Changed

- `pickTopClass()` extracted from the inference handler so the classifier's
  label selection can be tested without paying for an inference.
- `screenPayment()` exported for direct testing.

### Fixed

- **Mandate suite flakiness.** `test_mandate.mjs` tripped its own rate limiter
  when run twice inside a minute and reported a red that was the limiter working.
  The bearer-token case now waits out a `429` and retries once.

### Known limitations

Listed in full in [`docs/OPEN-ITEMS.md`](./docs/OPEN-ITEMS.md). At the time of
tagging, this entry also listed a "write-after-settle window" and a
"paid-but-undelivered" case. **Both were wrong** — see 1.1.0.

---

## [0.7.0] — 2026-09-08 (Week 7)

### Added

- `GET /api/payers` — settlements grouped by wallet, split into ours and
  external using an `OWN_WALLETS` allow-list, and emitting
  `milestone_w7_met` so the external-adoption milestone cannot be claimed in a
  report while the API says otherwise. **It reads `false`.**
- "Who is paying" panel on the demo page, labelling every wallet `ours` or
  `external`.
- `distinct_external_payers` in the daily metrics.
- `QUICKSTART.md` — pay this API in five minutes.

---

## [0.6.0] — 2026-09-06 (Week 6)

### Added

- Funnel instrumentation: `POST /api/visit` and `GET /api/metrics/daily`.
  Stores one counter per (day, source, campaign) and nothing else — no IP, no
  user agent, no cookie, no session.
- Demo page fires the beacon on load; footer links the tutorial and readiness
  board.

### Notes

- Metrics are a **floor, not a measurement**: KV has no atomic increment and its
  reads are eventually consistent. Both undercount. The endpoint says so in its
  own response.

---

## [0.5.0] — 2026-09-06 (Week 5)

### Added

- **Second priced resource**: `GET /api/inference`, a sentiment classification
  on Workers AI at $0.002 against $0.001 for a reading. The price gap is what
  makes `max_per_call` mean something.
- Consent-first email capture: `POST /api/subscribe`,
  `GET /api/subscribers/count`, `GET /api/subscribers.csv`. Stores email,
  timestamp and source — nothing else. **Export fails closed** without
  `EXPORT_TOKEN`.
- Buyer rotates across every resource its mandate can afford.

### Changed

- Payment gate extracted into `createPaidRoute()`. Both resources share rate
  limiting, identity, mandate verification, the payment screen, settlement,
  receipts and the fail-closed path, so a control cannot exist on one route and
  silently not the other.
- Demo page: receipts gain a Resource column; volume sums real amounts instead
  of assuming every settlement was $0.001.

### Fixed

- **Classifier reported the least likely label.** The model returns one entry
  per class in a fixed order, not sorted by confidence; the code read
  `output[0]`. Status 200, well-formed JSON, wrong answer every time.

---

## [0.4.0] — 2026-09-06 (Week 4)

### Added

- **Seller-side mandate verification.** The buyer presents its signed mandate in
  `X-Agent-Mandate`; the seller verifies it before any payment:
  `401 identity_unverified`, `401 identity_mismatch`,
  `403 mandate_expired` / `mandate_scope_exceeded` / `mandate_malformed` /
  `mandate_invalid_caps`, and `403 mandate_required` when `REQUIRE_MANDATE` is on.

### Why

Week 3 checked the mandate on the buyer only, which is an honour system: a
compromised agent skips its own check and the seller never finds out. The
identity check also binds the mandate holder to the paying address — without it a
mandate is a bearer token usable by anyone who copies it out of a request log.

---

## [0.3.1] — 2026-08-14 (Week 3 verification)

### Fixed

- **The seller read the payment proof from the wrong header.** `@x402/core` v2
  sends `payment-signature`; the code read `X-PAYMENT`. Payments settled
  perfectly while KV replay protection and rate limiting **never executed** — for
  a week. The replay test passed the whole time, because the rejection was coming
  from the chain refusing a reused authorization, not from our protection.
- **Documented error codes were never emitted.** `payment_amount_invalid` and
  `payment_network_invalid` were in `ERRORS.md` and produced by nothing;
  underpayments returned an empty `{}`. A pre-settlement screen now emits them.

### Added

- Verification scripts the Week 3 report had cited but which never existed:
  `test_replay.mjs`, `test_fresh_after_replay.mjs`, `test_negative.mjs`,
  `test_ratelimit.mjs`, `test_failclosed.mjs`, `soak.mjs`, and the shared
  `x402-harness.mjs`.

---

## [0.3.0] — 2026-08-08 (Week 3)

### Added

- `DeviceTwin` Durable Object with alarm-driven telemetry and a ring buffer.
- `GET /api/readings` behind the x402 gate, with KV idempotency (SHA-256 of the
  payment proof, 24 h TTL), a receipt log, and per-payer rate limiting.
- A2A Agent Card at `/.well-known/agent-card.json`.
- Live demo page with an SSE settlement feed.
- Autonomous buyer agent with a signed mandate, daily cap and kill switch.

---

## [0.2.0] — 2026-07-27 (Week 2)

### Added

- `GET /reading` — the first x402-gated route, and the first settlement on Base
  Sepolia. Preserved unchanged since, as the Week 2 evidence artefact.

---

## [0.1.0] — 2026-07-14 (Week 1)

### Added

- Repository scaffold, hello-world Worker.
