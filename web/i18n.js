/**
 * i18n.js — English and Turkish. The HTML already holds the English text, so the
 * page reads correctly before, or without, JavaScript.
 */

const TR = {
  skip: "Canlı grafiğe geç",
  testnet: "Test ağı, gerçek değeri yok",
  title1: "Bu veriyi yazılım satın alıyor.",
  title2: "Ödeyen bir insan yok.",
  lede: "Bir telefon saniyede bir titreşim ölçüyor. Aşağıdaki her işaret bir ölçüm. Değeri, bir yazılım ajanı ödeyene kadar gizli kalıyor. 0,001 dolarlık tek bir ödeme son 30 saniyeyi açıyor.",
  liveTitle: "Titreşim, son 60 saniye",
  ago: "60 sn önce",
  now: "şimdi",
  legendPaid: "Ödendi: en yüksek değer, m/s²",
  legendUnpaid: "Ödenmedi: değer gizli",
  offlineTitle: "Bağlı telefon yok",
  offlineText: "Şu anda satılacak veri yok. Alıcı, ödeme istenmeden geri çevriliyor.",
  offlineHow: "Bağlamak için kodu telefonla okut ve eşleştirme kodunu gir:",
  buyTitle: "Son satın alma",
  capTitle: "Alıcının kendi limiti",
  capText: "Limit, alıcının kodunun içinde. Dolduğunda yapay zekâ ne isterse istesin alıcı ödemeyi reddeder.",
  payTitle: "Son ödemeler",
  thTime: "Zaman",
  thProduct: "Ürün",
  thBuyer: "Alıcı",
  thAmount: "Tutar",
  thTx: "İşlem",
  signTitle: "Notları al",
  signText: "Yazılım yazılıma ödeme yapınca ne işe yarıyor: ne yaptık, ne bozuldu, rakamlar ne diyor. Notlar İngilizce.",
  signEmail: "E-posta adresi",
  signButton: "Notları gönder",
  signConsent: "Evet, notları e-postayla gönderin. Herhangi birini yanıtlayarak ayrılabilirim. Adresim dışında bir şey saklamıyorsunuz.",
  fSource: "Kaynak kod",
  fPay: "Kendin öde",
  fCard: "Ajanların okuduğu kart",
  fBoard: "Araştırma panosu",
  pTitle: "Bu telefonu sensör olarak kullan",
  pText: "Saniyede bir, ne kadar sallandığını gönderir. Telefondan başka bir şey çıkmaz: ses yok, konum yok.",
  pCode: "Eşleştirme kodu",
  pConnect: "Bağlan",
  pOther: "Yeni kod gir",
  pLive: "Gönderiliyor",
  pKeep: "Telefonu masaya koy ve bu sayfayı açık tut. Masaya vurunca değer oynar.",
  pStop: "Durdur",
};

/** Text that only appears from code. */
const LIVE = {
  en: {
    docTitle: "x402 sensor: software buys this data",
    online: "Phone connected",
    offline: "No phone connected",
    lost: "Connection lost. Trying again.",
    chart: (n, paid, peak) => `${n} readings in the last 60 seconds. ${paid ? `${paid} are paid for, highest ${peak} m/s².` : "None are paid for yet."}`,
    hidden: "not paid for",
    step402: "Asked for the data and got a price",
    stepSign: "Signed a payment",
    stepSettle: "Settled on Base Sepolia",
    view: "View",
    stepOpen: (n) => `${n} readings opened, peak`,
    stepReading: "Received one simulated reading",
    stepInference: "Received one classification",
    who: { claude: "Bought by Claude", own: "Bought by our own agent", external: "Bought by someone else's agent" },
    noBuy: "No purchase yet.",
    capLine: (a, b) => `${a} of ${b} spent here in the last 24 hours`,
    capNone: "The latest buyer did not state a limit.",
    products: { vibration: "Phone vibration", readings: "Simulated reading", inference: "Classification" },
    ours: "ours",
    outsideWallet: "outside",
    outside: (n) => (n === 1 ? "1 outside wallet has paid" : `${n} outside wallets have paid`),
    loading: "Loading payments.",
    noPayments: "No payments yet.",
    payError: "Payments could not be loaded. Trying again.",
    consentNeeded: "Tick the box so we know it is a yes.",
    badEmail: "That address does not look right. Check it and try again.",
    tooMany: "Too many attempts from here. Try again in an hour.",
    signOk: "You are on the list.",
    signAlready: "You are already on the list.",
    signFail: "That did not go through. Try again in a moment.",
    pNeedCode: "Enter the pairing code.",
    pBadCode: "That code is not right.",
    pClosed: "Pairing is switched off on this site.",
    pDenied: "Motion access was refused. Allow it in the browser's site settings, then connect again.",
    pNoSensor: "No motion data is arriving. This device may not have a motion sensor, or the browser is blocking it.",
    pInsecure: "Motion sensors only work on a secure (https) address.",
    pEnded: "Another phone was connected. Enter the code to use this one again.",
    pRetry: "No connection. Trying again.",
    pFail: "Could not connect. Try again.",
    pContinue: "Continue",
  },
  tr: {
    docTitle: "x402 sensor: bu veriyi yazılım satın alıyor",
    online: "Telefon bağlı",
    offline: "Bağlı telefon yok",
    lost: "Bağlantı koptu. Yeniden deneniyor.",
    chart: (n, paid, peak) => `Son 60 saniyede ${n} ölçüm. ${paid ? `${paid} tanesi ödendi, en yükseği ${peak} m/s².` : "Henüz hiçbiri ödenmedi."}`,
    hidden: "ödenmedi",
    step402: "Veriyi istedi, karşılığında fiyat aldı",
    stepSign: "Ödemeyi imzaladı",
    stepSettle: "Base Sepolia ağında ödendi",
    view: "Gör",
    stepOpen: (n) => `${n} ölçüm açıldı, en yüksek`,
    stepReading: "Bir simüle ölçüm aldı",
    stepInference: "Bir sınıflandırma sonucu aldı",
    who: { claude: "Alan: Claude", own: "Alan: kendi ajanımız", external: "Alan: başkasının ajanı" },
    noBuy: "Henüz satın alma yok.",
    capLine: (a, b) => `Son 24 saatte burada ${a} harcandı, limit ${b}`,
    capNone: "Son alıcı bir limit bildirmedi.",
    products: { vibration: "Telefon titreşimi", readings: "Simüle ölçüm", inference: "Sınıflandırma" },
    ours: "bizim",
    outsideWallet: "dışarıdan",
    outside: (n) => `Dışarıdan ödeyen cüzdan: ${n}`,
    loading: "Ödemeler yükleniyor.",
    noPayments: "Henüz ödeme yok.",
    payError: "Ödemeler yüklenemedi. Yeniden deneniyor.",
    consentNeeded: "Onayladığını bilmemiz için kutuyu işaretle.",
    badEmail: "Adres doğru görünmüyor. Kontrol edip yeniden dene.",
    tooMany: "Buradan çok fazla deneme yapıldı. Bir saat sonra yeniden dene.",
    signOk: "Listeye eklendin.",
    signAlready: "Zaten listedesin.",
    signFail: "Gönderilemedi. Birazdan yeniden dene.",
    pNeedCode: "Eşleştirme kodunu gir.",
    pBadCode: "Kod doğru değil.",
    pClosed: "Bu sitede eşleştirme kapalı.",
    pDenied: "Hareket sensörüne izin verilmedi. Tarayıcının site ayarlarından izin verip yeniden bağlan.",
    pNoSensor: "Hareket verisi gelmiyor. Bu cihazda sensör olmayabilir ya da tarayıcı engelliyor olabilir.",
    pInsecure: "Hareket sensörü yalnızca güvenli (https) adreste çalışır.",
    pEnded: "Başka bir telefon bağlandı. Bunu yeniden kullanmak için kodu gir.",
    pRetry: "Bağlantı yok. Yeniden deneniyor.",
    pFail: "Bağlanılamadı. Yeniden dene.",
    pContinue: "Devam et",
  },
};

const EN = {};
const listeners = [];
let lang = "en";

export const t = () => LIVE[lang];
export const locale = () => (lang === "tr" ? "tr-TR" : "en-GB");
export const onLanguage = (fn) => listeners.push(fn);

export function setLanguage(next, remember = false) {
  lang = next === "tr" ? "tr" : "en";
  if (remember) {
    try {
      localStorage.setItem("lang", lang);
    } catch {}
  }
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll("[data-t]")) {
    EN[el.dataset.t] ??= el.textContent;
    el.textContent = lang === "tr" ? TR[el.dataset.t] : EN[el.dataset.t];
  }
  for (const b of document.querySelectorAll("[data-lang]")) b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
  for (const fn of listeners) fn();
}

export function startLanguage() {
  for (const b of document.querySelectorAll("[data-lang]")) b.addEventListener("click", () => setLanguage(b.dataset.lang, true));
  let saved = null;
  try {
    saved = localStorage.getItem("lang");
  } catch {}
  const asked = new URLSearchParams(location.search).get("lang");
  setLanguage(asked ?? saved ?? (navigator.language?.startsWith("tr") ? "tr" : "en"));
}

export const strings = { TR, LIVE };
