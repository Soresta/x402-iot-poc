/**
 * sensor.js — the phone's side: measure, sign, send, once a second.
 *
 * The signing key is created here as non-extractable and kept in IndexedDB. The
 * browser will use it but will not hand it over, not even to this script.
 */

import { onLanguage, locale, startLanguage, t } from "./i18n.js";
import { vibrationOf } from "./vibration.js";

const $ = (id) => document.getElementById(id);
const BARS = 30;
const NO_DATA_AFTER_S = 4;

let samples = [];
let timer = null;
let lastN = 0;
let quietSeconds = 0;
let wakeLock = null;
let paired = null; // { privateKey, session }
let message = null; // key into t(), so it follows the language

const say = (key) => {
  message = key;
  $("p-status").textContent = key ? t()[key] : "";
  $("p-live").hidden = Boolean(key); // never "Sending" next to a problem
};

// --- Storage ---------------------------------------------------------------

function store(mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("x402-sensor", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("phone");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("phone", mode);
      const request = action(tx.objectStore("phone"));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}
const loadPairing = () => store("readonly", (s) => s.get("pairing")).catch(() => null);
// Private browsing may refuse storage. The phone still works, until a reload.
const savePairing = (value) => store("readwrite", (s) => (value ? s.put(value, "pairing") : s.delete("pairing"))).catch(() => {});

// --- Pairing ---------------------------------------------------------------

async function pair(code) {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const res = await fetch("/api/phone/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, public_key: { kty, crv, x, y } }),
  });
  if (!res.ok) {
    throw { 401: "pBadCode", 429: "tooMany", 503: "pClosed" }[res.status] ?? "pFail";
  }
  paired = { privateKey: keys.privateKey, session: (await res.json()).session };
  await savePairing(paired);
}

// --- Measuring -------------------------------------------------------------

function onMotion(e) {
  const a = e.acceleration?.x != null ? e.acceleration : e.accelerationIncludingGravity;
  if (a?.x != null) samples.push([a.x, a.y, a.z]);
}

async function everySecond() {
  const second = vibrationOf(samples);
  samples = [];
  if (document.hidden) return;
  if (!second) {
    if (++quietSeconds === NO_DATA_AFTER_S) say("pNoSensor");
    return;
  }
  quietSeconds = 0;
  show(second);

  lastN = Math.max(lastN + 1, Date.now());
  const payload = JSON.stringify({ session: paired.session, n: lastN, ...second });
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    paired.privateKey,
    new TextEncoder().encode(payload)
  );
  try {
    const res = await fetch("/api/phone/readings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payload, signature: btoa(String.fromCharCode(...new Uint8Array(signature))) }),
      signal: AbortSignal.timeout(5000),
    });
    if (timer === null) return; // stopped meanwhile
    if (res.status === 401) {
      stop();
      paired = null;
      await savePairing(null);
      showForm();
      say("pEnded");
    } else {
      // 409 and 429 mean one reading arrived late or too close to the last one.
      say(res.status >= 500 ? "pRetry" : null);
    }
  } catch {
    if (timer !== null) say("pRetry");
  }
}

function show({ peak }) {
  $("value").textContent = peak.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const bar = document.createElement("i");
  bar.style.height = `${Math.min(100, 4 + peak * 16)}%`;
  $("bars").append(bar);
  while ($("bars").children.length > BARS) $("bars").firstChild.remove();
}

async function keepAwake() {
  try {
    if (timer !== null && !document.hidden) wakeLock = await navigator.wakeLock?.request("screen");
  } catch {}
}

function start() {
  $("connect").hidden = true;
  $("running").hidden = false;
  quietSeconds = 0;
  samples = [];
  addEventListener("devicemotion", onMotion);
  timer = setInterval(everySecond, 1000);
  keepAwake();
}

function stop() {
  clearInterval(timer);
  timer = null;
  removeEventListener("devicemotion", onMotion);
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}

function showForm() {
  $("running").hidden = true;
  $("connect").hidden = false;
  $("code-row").hidden = Boolean(paired);
  $("other").hidden = !paired;
  labelButton();
}
// "Connect" lives in the HTML; "Continue" only makes sense once paired.
function labelButton() {
  if (paired) $("go").textContent = t().pContinue;
}

$("connect").addEventListener("submit", async (e) => {
  e.preventDefault();
  say(null);
  if (!isSecureContext || typeof DeviceMotionEvent === "undefined") return say(isSecureContext ? "pNoSensor" : "pInsecure");
  const code = $("code").value.trim();
  if (!paired && !code) return say("pNeedCode");
  $("go").disabled = true;
  try {
    // iPhones ask the person, and only straight after a tap. So this comes first,
    // before anything else is awaited.
    const permission = (await DeviceMotionEvent.requestPermission?.().catch(() => "denied")) ?? "granted";
    if (permission !== "granted") throw "pDenied";
    if (!paired) await pair(code);
    $("code").value = "";
    start();
  } catch (reason) {
    say(typeof reason === "string" ? reason : "pFail");
  } finally {
    $("go").disabled = false;
  }
});
$("other").addEventListener("click", () => {
  paired = null;
  savePairing(null);
  showForm();
  document.querySelector('[data-lang][aria-pressed="true"]').click(); // restores the button's own label
  $("code").focus();
});
$("stop").addEventListener("click", () => {
  stop();
  say(null);
  showForm();
});
document.addEventListener("visibilitychange", keepAwake);

onLanguage(() => {
  labelButton();
  say(message);
});
startLanguage();
loadPairing().then((saved) => {
  paired = saved ?? null;
  showForm();
});
