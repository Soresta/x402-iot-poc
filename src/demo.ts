/**
 * demo.ts — the live settlement feed behind the demo page.
 *
 * GET /api/feed/settlements — SSE stream; emits settlement events polled from KV.
 *     (/api/events is the same handler, kept as an alias.)
 *
 * The page itself used to be a string in this file. It is now static: see web/.
 *
 * SSE architecture note:
 *   Workers cannot share in-memory state across requests. The SSE stream
 *   polls KV at 2-second intervals for the latest event written by the
 *   payment handler. This is the correct pattern for Workers-based SSE
 *   without a Durable Object broadcast layer.
 */

import type { Context } from "hono";
import type { Env } from "./types";

// ---------------------------------------------------------------------------
// SSE endpoint — GET /api/feed/settlements[?since=<ISO ts>]
// ---------------------------------------------------------------------------

/**
 * Where a new stream starts reading. THE BUG this replaces: every stream began
 * with no cursor, so its first poll re-sent whatever `latest_event` was. Streams
 * close every 25 s and the page reconnects, so the panel got the same
 * settlement again every ~25 s. Observed 2026-09-14: 31 copies of one 12:18:29
 * payment, and nothing else.
 *
 * - The client passes the last event it has seen as `since`; resume from there.
 * - No `since` (first connection): start at the current latest event, so a page
 *   shows settlements that happen while it is open, not a stale one as "live".
 * - Nothing in KV yet: start at the server's now.
 */
export function sseStartCursor(since: string | null, latestTs: string | null, nowIso: string): string {
  return since || latestTs || nowIso;
}

/** Send only events strictly newer than the cursor. ISO-8601 UTC strings sort as time. */
export function sseShouldEmit(eventTs: unknown, cursor: string): eventTs is string {
  return typeof eventTs === "string" && eventTs > cursor;
}

export async function sseHandler(c: Context<{ Bindings: Env }>) {
  if (!c.env.IOT_KV) {
    return c.json({ error: "kv_unavailable", docs_url: "https://github.com/Soresta/x402-iot-poc#errors" }, 503);
  }

  const kvRef = c.env.IOT_KV;
  const since = c.req.query("since") || null;
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();

      function send(eventType: string, data: unknown) {
        if (closed) return;
        const payload = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
        controller.enqueue(encoder.encode(payload));
      }

      function heartbeat() {
        if (closed) return;
        controller.enqueue(encoder.encode(": ping\n\n"));
      }

      let latestTs: string | null = null;
      try {
        const raw = await kvRef.get("latest_event");
        latestTs = raw ? (JSON.parse(raw).ts ?? null) : null;
      } catch {}
      let cursor = sseStartCursor(since, latestTs, new Date().toISOString());

      // Heartbeat every 15 s to keep proxies alive
      const hbInterval = setInterval(heartbeat, 15_000);

      // Poll KV every 2 s for new events
      const pollInterval = setInterval(async () => {
        if (closed) {
          clearInterval(pollInterval);
          clearInterval(hbInterval);
          return;
        }
        try {
          const raw = await kvRef.get("latest_event");
          if (raw) {
            const event = JSON.parse(raw);
            if (sseShouldEmit(event.ts, cursor)) {
              cursor = event.ts;
              send("payment_settled", event);
            }
          }
        } catch {
          // KV unavailable — emit a connection_issue event
          send("connection_issue", { ts: new Date().toISOString() });
        }
      }, 2_000);

      // Send initial connection event
      send("connected", {
        ts: new Date().toISOString(),
        cursor,
        message: "SSE stream established",
      });

      // Workers have a max response duration; after 25 s close gracefully.
      // Announce it, so the page reconnects at once, with its cursor, instead of
      // treating a planned close as an error and showing "Reconnecting…".
      setTimeout(() => {
        send("reconnect", { cursor });
        clearInterval(pollInterval);
        clearInterval(hbInterval);
        closed = true;
        try {
          controller.close();
        } catch {}
      }, 25_000);
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
      "X-Accel-Buffering": "no",
    },
  });
}
