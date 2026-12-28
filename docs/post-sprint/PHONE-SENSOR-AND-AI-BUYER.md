# A real sensor and an AI buyer

Added after the nine-week programme (December 2026). It is not part of the programme's results.

## Why

Three claims were weaker than they sounded. The sensor was `Math.random()`. The autonomous buyer rotated through a product list and made no decision. The demo page was counters and tables. This change makes the first two true and makes the third show what the project does.

## What was decided

| Question | Decision | Why |
|---|---|---|
| What does the phone measure? | Vibration, in m/s² | No web API for room temperature was found. Motion is available to a page over HTTPS, and tapping a table is visible to an audience |
| What does one payment buy? | The last 30 seconds, for `PRICE_PER_VIBRATION` ($0.001) | A one-second sample misses the tap by the time anyone has asked about it |
| Who can be the sensor? | Whoever has `PHONE_PAIR_CODE`. Unset means nobody | The page is public. Without a code, a stranger could replace the sensor mid-demo |
| How are readings trusted? | The phone creates a P-256 key it cannot export, and signs every reading | The seller refuses unsigned, altered, replayed and out-of-order readings, and the buyer can check the same signatures |
| What if the phone stops? | After 10 s the product leaves the Agent Card and the route answers `503 phone_offline` before asking for payment | Nobody should sign a payment for data that does not exist |
| What does the public page show? | Unpaid readings have a time and no value. Paid ones have a value | The page would otherwise give away what the API sells |
| How does Claude pay? | An MCP server on the buyer's computer, with the wallet, cap and stop switch in code | Claude chooses what to buy. It never sees the key and cannot raise the cap |
| React? | No. Plain HTML, CSS and Motion's small `animate` | One page with one animated moment does not need a framework |

Rejected: moving the page to React with React Bits (time spent on a migration nobody sees), and selling through the existing `/api/readings` (it would change a product that external buyers already use).

## Parts

| File | Responsibility |
|---|---|
| `src/phone-sensor.ts` | `PhoneSensor` Durable Object: pairing, signature check, the last 60 readings, what has been sold |
| `src/phone-routes.ts` | `POST /api/phone/pair`, `POST /api/phone/readings`, `GET /api/phone/feed`, and the handler behind `GET /api/vibration` |
| `buyer/purchase.mjs` | One purchase, with every check before the money. No file or network access of its own |
| `buyer/mcp-server.mjs` | Three tools for Claude: `list_products`, `buy_product`, `check_spending` |
| `web/` | The demo page (`/`) and the phone page (`/sensor`), in English and Turkish |
| `scripts/build-web.mjs` | Bundles `web/` into `dist/web`, which Workers serves as static assets |

## Limits

- The phone page has to stay open and on screen. Browsers stop motion events in the background.
- The signature proves a reading came from the paired key and was not changed. It does not prove the phone was on the table.
- The values are not calibrated. They show change, not a certified measurement.
- Two buyer processes sharing one ledger can each pass the cap check in the same second. One process cannot: purchases in it run one at a time.
