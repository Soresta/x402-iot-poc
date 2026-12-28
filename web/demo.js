/**
 * demo.js — the public page.
 *
 * It asks /api/phone/feed, which never includes a value nobody paid for. So the
 * hidden marks are hidden for real: there is nothing in this page to un-hide.
 */

import { animate } from "motion/mini";
import { locale, onLanguage, startLanguage, t } from "./i18n.js";
import { qrSvg } from "./qr.js";

const $ = (id) => document.getElementById(id);
const EXPLORER = "https://sepolia.basescan.org/tx/";
const WINDOW_MS = 60_000;
const EASE_OUT = [0.16, 1, 0.3, 1];
const still = matchMedia("(prefers-reduced-motion: reduce)");

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const number = (v, digits) => v.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
const usd = (v, digits = 3) => "$" + number(v, digits);
const amount = (text) => parseFloat(String(text ?? "").replace(/[^0-9.]/g, "")) || 0;
const clock = (iso) => new Date(iso).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" });

// --- Chart -----------------------------------------------------------------

const track = $("track");
const tip = $("tip");
const bars = new Map(); // seq → { node, reading }
let feed = null;
let feedFailed = false;
let clockOffset = null; // server time minus this computer's time
let base = 0; // server time that sits at the track's left edge
let scaleMax = 0;

const serverNow = () => Date.now() + (clockOffset ?? 0);

/** 1, 2, 5, 10, 20, 50 … so the gridline labels are round numbers. */
function roundUp(v) {
  const power = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].find((m) => m * power >= v) * power;
}

function drawGrid(max) {
  $("grid").replaceChildren(
    ...[1, 0.5].map((part) => {
      const line = el("div", "gridline");
      line.style.bottom = `${part * 88}%`;
      line.append(el("span", "", number(max * part, max < 2 ? 1 : max * part % 1 ? 1 : 0)));
      return line;
    })
  );
}

const heightOf = (reading) => `${Math.max(3, (reading.peak / scaleMax) * 88)}%`;

function drawChart() {
  const readings = feed.readings.filter((r) => serverNow() - Date.parse(r.ts) < WINDOW_MS + 2000);
  const paid = readings.filter((r) => r.sold);
  const highest = paid.reduce((a, b) => (!a || b.peak > a.peak ? b : a), null);
  // The number over the tallest bar would be cut off as the bar slides out.
  const labelled = highest && serverNow() - Date.parse(highest.ts) < WINDOW_MS * 0.94 ? highest : null;

  const max = roundUp(Math.max(1, highest?.peak ?? 0));
  const rescaled = max !== scaleMax;
  scaleMax = max;
  if (rescaled) drawGrid(max);

  const live = new Set(readings.map((r) => r.seq));
  for (const [seq, bar] of bars) {
    if (!live.has(seq)) {
      bar.node.remove();
      bars.delete(seq);
    }
  }

  const opened = [];
  for (const reading of readings) {
    let bar = bars.get(reading.seq);
    if (!bar) {
      const node = el("div", "mark");
      node.style.left = `${((Date.parse(reading.ts) - base) / WINDOW_MS) * 100}%`;
      track.append(node);
      bar = { node, reading: { sold: false } };
      bars.set(reading.seq, bar);
    }
    if (reading.sold && !bar.reading.sold) opened.push({ bar, reading });
    else if (reading.sold && rescaled) bar.node.style.height = heightOf(reading);
    bar.reading = reading;
    bar.node.classList.toggle("top", reading === labelled);
    if (reading === labelled) bar.node.dataset.value = number(reading.peak, 1);
  }

  // The one animated moment: a payment opens its thirty seconds, left to right.
  opened.forEach(({ bar, reading }, i) => {
    bar.node.classList.add("paid");
    const height = heightOf(reading);
    if (!still.matches) {
      animate(bar.node, { height: ["14px", height] }, { duration: 0.7, delay: i * 0.03, ease: EASE_OUT });
    }
    bar.node.style.height = height;
  });

  $("chart").setAttribute("aria-label", t().chart(readings.length, paid.length, highest ? number(highest.peak, 1) : ""));
}

function slide() {
  if (feed) track.style.transform = `translateX(${-((serverNow() - WINDOW_MS - base) / WINDOW_MS) * 100}%)`;
}
function frame() {
  if (!still.matches) slide();
  requestAnimationFrame(frame);
}

$("chart").addEventListener("pointermove", (e) => {
  const box = $("chart").getBoundingClientRect();
  let near = null;
  for (const { node, reading } of bars.values()) {
    const b = node.getBoundingClientRect();
    const distance = Math.abs(b.left + b.width / 2 - e.clientX);
    if (distance < 10 && (!near || distance < near.distance)) near = { distance, reading, x: b.left + b.width / 2 - box.left };
  }
  tip.hidden = !near;
  if (!near) return;
  const { reading, x } = near;
  tip.textContent = `${clock(reading.ts)}  ${reading.sold ? `${number(reading.peak, 2)} m/s²` : t().hidden}`;
  tip.style.left = `${Math.min(Math.max(x, 80), box.width - 80)}px`;
});
$("chart").addEventListener("pointerleave", () => (tip.hidden = true));

// --- Latest purchase and limit ---------------------------------------------

let receipts = null;
let receiptsFailed = false;
let payers = null;
let shownPurchase; // tx of the purchase whose steps are on screen

/** The newest payment of any kind, with the phone's extra detail when it has one. */
function latestPurchase() {
  const phone = feed?.purchases[0] ?? null;
  const other = receipts?.[0] ?? null;
  if (phone && (!other || phone.ts >= other.timestamp || phone.tx === other.txHash)) return phone;
  if (!other) return null;
  return { ts: other.timestamp, tx: other.txHash, amount: other.amount, payer: other.payer, resource: other.resource, buyer: isOutside(other.payer) ? "external" : "own", daily_cap: null };
}

const short = (address) => (address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "");
const isOutside = (address) => payers?.payers.find((p) => p.address.toLowerCase() === short(address).toLowerCase())?.external ?? false;

function txLink(tx, text) {
  const a = el("a", "", text);
  a.href = EXPLORER + encodeURIComponent(tx);
  a.target = "_blank";
  a.rel = "noopener";
  return a;
}

function drawPurchase() {
  if (!feed && !receipts) return;
  const p = latestPurchase();
  $("buy-who").textContent = p ? `${t().who[p.buyer]}, ${new Date(p.ts).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "medium" })}` : t().noBuy;

  const step = (text, right) => {
    const li = el("li");
    li.append(el("span", "", text));
    const value = el("span", "right");
    value.append(right);
    li.append(value);
    return li;
  };
  const got = !p
    ? null
    : p.readings
      ? step(t().stepOpen(p.readings), `${number(p.peak, 1)} m/s²`)
      : step(p.resource === "inference" ? t().stepInference : t().stepReading, "");
  $("steps").replaceChildren(
    ...(p ? [step(t().step402, "402"), step(t().stepSign, usd(amount(p.amount))), step(t().stepSettle, txLink(p.tx, t().view)), got] : [])
  );
  const fresh = shownPurchase !== undefined && p && p.tx !== shownPurchase;
  if (fresh && !still.matches) {
    [...$("steps").children].forEach((li, i) =>
      animate(li, { opacity: [0, 1], transform: ["translateX(-8px)", "none"] }, { duration: 0.45, delay: i * 0.18, ease: EASE_OUT })
    );
  }
  shownPurchase = p?.tx ?? null;

  const cap = feed?.purchases[0]?.daily_cap ? feed.purchases[0] : null;
  if (!cap || !receipts) {
    $("cap-line").textContent = p ? t().capNone : "";
    $("cap-fill").style.width = "0";
    return;
  }
  const dayAgo = serverNow() - 86_400_000;
  const spent = receipts
    .filter((r) => r.payer?.toLowerCase() === cap.payer?.toLowerCase() && Date.parse(r.timestamp) > dayAgo)
    .reduce((sum, r) => sum + amount(r.amount), 0);
  $("cap-line").textContent = t().capLine(usd(spent), usd(cap.daily_cap));
  $("cap-fill").style.width = `${Math.min(100, (spent / cap.daily_cap) * 100)}%`;
}

function drawPayments() {
  $("payments-note").textContent = receiptsFailed ? t().payError : !receipts ? t().loading : receipts.length ? "" : t().noPayments;
  $("outside").textContent = payers ? t().outside(payers.external_payers) : "";
  $("payments").replaceChildren(
    ...(receipts ?? []).slice(0, 8).map((r) => {
      const row = el("tr");
      const buyer = el("td", "", short(r.payer));
      if (payers) buyer.append(" ", el("span", isOutside(r.payer) ? "whose out" : "whose", isOutside(r.payer) ? t().outsideWallet : t().ours));
      const tx = el("td");
      tx.append(txLink(r.txHash, short(r.txHash)));
      row.append(
        el("td", "", new Date(r.timestamp).toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })),
        // Receipts from before week 5 name no product; readings were the only one.
        el("td", "", t().products[r.resource ?? "readings"] ?? r.resource),
        buyer,
        el("td", "num", usd(amount(r.amount))),
        tx
      );
      return row;
    })
  );
}

function drawStatus() {
  const online = Boolean(feed?.online);
  const status = feedFailed ? t().lost : feed ? (online ? t().online : t().offline) : "";
  if ($("phone-status").textContent !== status) $("phone-status").textContent = status;
  $("phone-status").classList.toggle("on", online && !feedFailed);
  $("offline").hidden = !feed || online;
  // An empty chart says nothing. Without a phone, the way to connect one takes its place.
  const empty = Boolean(feed) && !online && bars.size === 0;
  for (const id of ["chart", "axis", "legend"]) $(id).hidden = empty;
}

function drawAll() {
  document.title = t().docTitle;
  if (feed) {
    drawGrid(scaleMax);
    drawChart();
  }
  drawStatus();
  drawPurchase();
  drawPayments();
}

// --- Data ------------------------------------------------------------------

async function getJson(path) {
  const res = await fetch(path, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

async function loadFeed() {
  try {
    const next = await getJson("/api/phone/feed");
    const offset = Date.parse(next.now) - Date.now();
    // Follow the server's clock, but do not let network jitter shake the chart.
    if (clockOffset === null || Math.abs(offset - clockOffset) > 1500) {
      clockOffset = offset;
      base = serverNow() - WINDOW_MS;
      for (const { node } of bars.values()) node.remove();
      bars.clear();
    }
    const newSale = feed && next.purchases[0]?.tx !== feed.purchases[0]?.tx;
    feed = next;
    feedFailed = false;
    drawChart();
    slide();
    if (newSale) loadPayments();
    else drawPurchase();
  } catch {
    feedFailed = true;
  }
  drawStatus();
}

async function loadPayments() {
  try {
    [receipts, payers] = await Promise.all([getJson("/api/receipts?limit=100"), getJson("/api/payers")]);
    receiptsFailed = false;
  } catch {
    receiptsFailed = true;
  }
  drawPayments();
  drawPurchase();
}

/** Repeat while the tab is visible. A forgotten tab should not use up the free plan. */
function repeat(task, delay) {
  let timer;
  let busy = false;
  const run = async () => {
    clearTimeout(timer);
    if (document.hidden || busy) return;
    busy = true;
    await task();
    busy = false;
    timer = setTimeout(run, delay());
  };
  document.addEventListener("visibilitychange", run);
  run();
}

// --- Start -----------------------------------------------------------------

const sensorUrl = `${location.origin}/sensor`;
$("sensor-link").textContent = sensorUrl.replace(/^https?:\/\//, "");
$("qr").append(qrSvg(sensorUrl));

onLanguage(drawAll);
startLanguage();
repeat(loadFeed, () => (feed?.online ? 1500 : 4000));
repeat(loadPayments, () => 10_000);
requestAnimationFrame(frame);

// One counter per day and source. No identifier, no cookie.
{
  const q = new URLSearchParams(location.search);
  const visit = { source: q.get("utm_source") || "direct", campaign: q.get("utm_campaign") || "none" };
  navigator.sendBeacon?.("/api/visit", new Blob([JSON.stringify(visit)], { type: "application/json" }));
}

$("signup").addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("sign-status");
  const button = e.target.querySelector("button");
  const say = (text, ok = false) => {
    status.textContent = text;
    status.className = ok ? "ok" : "bad";
  };
  if (!$("consent").checked) return say(t().consentNeeded);
  button.disabled = true;
  try {
    const res = await fetch("/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: $("email").value.trim(), consent: true, source: "demo-page" }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      say(body.already_subscribed ? t().signAlready : t().signOk, true);
      e.target.reset();
    } else {
      say(body.error === "subscribe_invalid_email" ? t().badEmail : res.status === 429 ? t().tooMany : t().signFail);
    }
  } catch {
    say(t().signFail);
  } finally {
    button.disabled = false;
  }
});
