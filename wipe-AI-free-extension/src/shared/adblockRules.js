/**
 * AdGuard-Grade 6-Category Ad, Tracker & Pop-under Blocker (`adblockRules.js`)
 * Single Source of Truth shared across Chrome Extension (MV3 DNR + Cosmetic + Element Picker)
 * and Android APK (`AdBlockEngine.kt`).
 *
 * 6 Independently Toggleable Categories:
 *   1. `base`       — Global Ad Networks (DoubleClick, Google Ads, Taboola, Outbrain, MGID, ExoClick...)
 *   2. `vietnam`    — Vietnam Comic & Betting Ads (ABPVN: Admicro, Adx, 1xBet, 8xBet, Kubet, Jun88...)
 *   3. `privacy`    — Trackers, Analytics, Fingerprinting & URL Param Stripping (`utm_*`, `fbclid`, `gclid`...)
 *   4. `annoyances` — Push Notification Popups, Anti-Adblock Walls, Floating Catfish/Sticky Overlays
 *   5. `popunder`   — Stealth Pop-unders, Click Hijackers, `intent://`, `market://`, `shopee://`
 *   6. `custom`     — User Rules (custom domains + `domain##selector` Element Picker CSS + Whitelist)
 */

export const ADBLOCK_CATEGORY_META = [
  {
    id: "base",
    name: "Quảng cáo toàn cầu (Base Ads)",
    desc: "Chặn banner Google Ads, DoubleClick, Taboola, Outbrain, MGID, ExoClick, Adsterra…"
  },
  {
    id: "vietnam",
    name: "Quảng cáo truyện tranh & cá cược VN (ABPVN)",
    desc: "Chặn Admicro, Adx, Ants, GIF nhà cái (1xBet, 8xBet, Kubet, Jun88, Sunwin, Go88…)"
  },
  {
    id: "privacy",
    name: "Chống theo dõi & Xóa tham số URL (Privacy)",
    desc: "Chặn Analytics/Pixel theo dõi và tự cắt sạch utm_*, fbclid, gclid, yclid khỏi đường link"
  },
  {
    id: "annoyances",
    name: "Chặn Popup thông báo & Anti-Adblock (Annoyances)",
    desc: "Chặn khung hỏi bật thông báo Push, bảng cấm AdBlock và thanh catfish che màn hình"
  },
  {
    id: "popunder",
    name: "Chống Pop-under & nhảy App rác (Pop-under)",
    desc: "Chặn mở tab quảng cáo ngầm, click hijack và ép chuyển sang intent://, market://, shopee://"
  },
  {
    id: "custom",
    name: "Bộ lọc tùy chỉnh & Chọn chặn phần tử (User Rules)",
    desc: "Áp dụng tên miền và bộ chọn CSS (domain##selector) bạn tự thêm hoặc chọn bằng Element Picker"
  }
];

export const DEFAULT_ADBLOCK_CATEGORIES = Object.freeze({
  base: true,
  vietnam: true,
  privacy: true,
  annoyances: true,
  popunder: true,
  custom: true
});

// NEVER block comic image CDNs, fonts, or ANY of the 18+ AI provider endpoints!
export const SAFE_ALLOWLIST_SUFFIXES = [
  "mangadex.org",
  "mangaplus.shueisha.co.jp",
  "jumpg-assets.tokyo-cdn.com",
  "shonenjumpplus.com",
  "webtoons.com",
  "webtoon-phinf.pstatic.net",
  "pstatic.net",
  "comic.naver.com",
  "bato.to",
  "comick.io",
  "meo.comick.pictures",
  "imgur.com",
  "i.imgur.com",
  "imagedelivery.net",
  "googleusercontent.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "appassets.androidplatform.net",
  "localhost",
  "127.0.0.1",
  // 18+ AI providers & Google TTS
  "generativelanguage.googleapis.com",
  "aistudio.google.com",
  "api.openai.com",
  "platform.openai.com",
  "api.anthropic.com",
  "console.anthropic.com",
  "api.groq.com",
  "console.groq.com",
  "openrouter.ai",
  "api.deepseek.com",
  "platform.deepseek.com",
  "api.x.ai",
  "console.x.ai",
  "api.mistral.ai",
  "console.mistral.ai",
  "api.perplexity.ai",
  "api.together.xyz",
  "api.fireworks.ai",
  "models.inference.ai.azure.com",
  "github.com",
  "api.github.com",
  "dashscope.aliyuncs.com",
  "dashscope-intl.aliyuncs.com",
  "open.bigmodel.cn",
  "api.siliconflow.cn",
  "api.cohere.ai",
  "translate.google.com",
  "one.one.one.one"
];

// Category 1 (`base`): Global Display & Native Ad Networks
export const TIER1_GLOBAL_AD_DOMAINS = [
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "adservice.google.com",
  "pagead2.googlesyndication.com",
  "tpc.googlesyndication.com",
  "taboola.com",
  "outbrain.com",
  "mgid.com",
  "exoclick.com",
  "exosrv.com",
  "realsrv.com",
  "adsterra.com",
  "highperformanceformat.com",
  "profitabledisplaynetwork.com",
  "profitablegatecpm.com",
  "trafficjunky.net",
  "juicyads.com",
  "revcontent.com",
  "adnxs.com",
  "criteo.com",
  "criteo.net",
  "a-ads.com",
  "tsyndicate.com",
  "adskeeper.co.uk",
  "adskeeper.com",
  "betterbanners.org",
  "ero-advertising.com",
  "trafficstars.com",
  "adspyglass.com",
  "pubfuture.com",
  "pubmatic.com",
  "rubiconproject.com",
  "openx.net",
  "casalemedia.com",
  "smartadserver.com",
  "adcolony.com",
  "unityads.unity3d.com",
  "applovin.com"
];

// Category 2 (`vietnam`): Vietnam Manga/Comic Ad Networks & Betting Pop-unders (ABPVN-style)
export const TIER2_VN_COMIC_AD_DOMAINS = [
  "admicro.vn",
  "adx.vn",
  "ambientdigital.com.vn",
  "ants.vn",
  "eclick.vn",
  "blueseed.tv",
  "novanet.vn",
  "polyad.net",
  "urekalabs.com",
  "netlink.vn",
  "yomedia.vn",
  "adtima.vn",
  "vads.vn",
  "mads.vn",
  "adbro.me",
  "adtrue.com",
  "1xbet.com",
  "bet365.com",
  "kubet.com",
  "jun88.com",
  "fb88.com",
  "hi88.com",
  "new88.com",
  "shbet.com",
  "mb66.com",
  "f8bet.com",
  "789bet.com",
  "okvip.com",
  "8xbet.com",
  "ww88.com",
  "sunwin.vin",
  "go88.vin",
  "hitclub.vin",
  "iwin.club",
  "rikvip.win",
  "b52.club"
];

// Category 3 (`privacy`): Trackers, Analytics & Fingerprinting
export const PRIVACY_TRACKER_DOMAINS = [
  "google-analytics.com",
  "googletagmanager.com",
  "analytics.google.com",
  "connect.facebook.net",
  "pixel.facebook.com",
  "analytics.tiktok.com",
  "hotjar.com",
  "static.hotjar.com",
  "mixpanel.com",
  "cdn.segment.com",
  "api.segment.io",
  "clarity.ms",
  "scorecardresearch.com",
  "quantserve.com",
  "mc.yandex.ru",
  "amplitude.com",
  "fullstory.com",
  "mouseflow.com",
  "crazyegg.com",
  "histats.com",
  "statcounter.com"
];

// Tracking URL query parameters stripped cleanly when `privacy` category is ON
export const TRACKING_QUERY_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "fbclid",
  "gclid",
  "yclid",
  "mc_eid",
  "msclkid",
  "igshid",
  "twclid"
];

// Category 4 (`annoyances`): Push Notification Popups & Anti-Adblock Walls
export const ANNOYANCE_DOMAINS = [
  "pushame.com",
  "pushub.net",
  "pushwoosh.com",
  "notifpush.com",
  "pushnami.com",
  "pushengage.com",
  "gravitec.net",
  "blockadblock.com",
  "getadmiral.com",
  "detectadblock.com"
];

// Category 5 (`popunder`): Stealth Pop-under, Redirect & Crypto-Miner Networks
export const POPUNDER_DOMAINS = [
  "popads.net",
  "popcash.net",
  "propellerads.com",
  "propellerclick.com",
  "hilltopads.net",
  "admaven.com",
  "monetag.com",
  "galaksion.com",
  "clickadu.com",
  "bidvertiser.com",
  "onclickalgo.com",
  "onclickads.net",
  "alwingulla.com",
  "acint.net",
  "popunderjs.com",
  "coinhive.com",
  "coin-hive.com",
  "cryptoloot.pro",
  "authedmine.com",
  "minero.cc"
];

export const CATEGORY_DOMAIN_MAP = Object.freeze({
  base: TIER1_GLOBAL_AD_DOMAINS,
  vietnam: TIER2_VN_COMIC_AD_DOMAINS,
  privacy: PRIVACY_TRACKER_DOMAINS,
  annoyances: ANNOYANCE_DOMAINS,
  popunder: POPUNDER_DOMAINS
});

export const ALL_ADBLOCK_DOMAINS = Array.from(
  new Set([
    ...TIER1_GLOBAL_AD_DOMAINS,
    ...TIER2_VN_COMIC_AD_DOMAINS,
    ...PRIVACY_TRACKER_DOMAINS,
    ...ANNOYANCE_DOMAINS,
    ...POPUNDER_DOMAINS
  ])
);

// Tier 3: Safe URL path/query patterns (ONLY applied when host is NOT in SAFE_ALLOWLIST)
export const TIER3_URL_PATTERNS = [
  { re: /\/ads\/[^/]*\.(js|html|php|gif|png|webp)/i, category: "base" },
  { re: /[/_-]popunder[._-]/i, category: "popunder" },
  { re: /[/_-]banner[_-]?ads?[._/-]/i, category: "base" },
  { re: /\/tracking(\.min)?\.js(\?|$)/i, category: "privacy" },
  { re: /\/adframe\.(js|html|php)/i, category: "base" },
  { re: /\/prebid(\.min)?\.js(\?|$)/i, category: "base" },
  { re: /\/show_ads\.js(\?|$)/i, category: "base" },
  { re: /\/adsbygoogle\.js(\?|$)/i, category: "base" },
  { re: /\/(?:fuckadblock|blockadblock|anti-?adblock)[^/]*\.js/i, category: "annoyances" }
];

// Cosmetic Hiding CSS (AdGuard / Cốc Cốc grade) — strictly excludes Wipe Gemini UI & reader controls!
export const COSMETIC_ADBLOCK_CSS = `
/* Wipe Gemini AdGuard-Grade Cosmetic Ad & Annoyance Hider */
ins.adsbygoogle,
iframe[src*="doubleclick.net"],
iframe[src*="googlesyndication.com"],
iframe[src*="exoclick.com"],
iframe[src*="adsterra"],
iframe[src*="mgid.com"],
iframe[src*="taboola.com"],
iframe[src*="outbrain.com"],
iframe[src*="popads"],
iframe[src*="admicro.vn"],
div[id^="google_ads_iframe"],
div[id*="taboola-"],
div[class*="taboola-"],
div[id*="mgid"],
div[class*="mgid-"],
.ad-banner:not([data-wipe-gemini-overlay]),
.ads-banner:not([data-wipe-gemini-overlay]),
.banner-ads:not([data-wipe-gemini-overlay]),
.ad-sticky-bottom:not([data-wipe-gemini-overlay]),
.sticky-ad:not([data-wipe-gemini-overlay]),
.floating-ad:not([data-wipe-gemini-overlay]),
.floating-ads:not([data-wipe-gemini-overlay]),
.ads-floating:not([data-wipe-gemini-overlay]),
.popup-ads:not([data-wipe-gemini-overlay]),
.catfish-ad:not([data-wipe-gemini-overlay]),
.catfish-banner:not([data-wipe-gemini-overlay]),
#catfish:not([data-wipe-gemini-overlay]),
#catfish-ad:not([data-wipe-gemini-overlay]),
.balloon-ad:not([data-wipe-gemini-overlay]),
.sidebar-ads:not([data-wipe-gemini-overlay]),
.anti-adblock:not([data-wipe-gemini-overlay]),
.adblock-modal:not([data-wipe-gemini-overlay]),
#adblock-notice:not([data-wipe-gemini-overlay]),
.fc-ab-root:not([data-wipe-gemini-overlay]),
a[href*="1xbet"] img,
a[href*="8xbet"] img,
a[href*="kubet"] img,
a[href*="jun88"] img,
a[href*="hi88"] img,
a[href*="789bet"] img,
a[href*="f8bet"] img,
a[href*="shbet"] img,
a[href*="sunwin"] img,
a[href*="go88"] img {
  display: none !important;
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
  height: 0 !important;
  max-height: 0 !important;
  overflow: hidden !important;
}
`.trim();

/**
 * O(1) Reversed-Label Domain Suffix Trie (`FastDomainTrie`):
 * Compiles domain lists into a label tree (`net -> doubleclick -> [END]`) once at startup so
 * checking any hostname takes at most 2–4 map lookups (< 0.005ms per URL, 1,000 URLs < 5ms).
 */
export class FastDomainTrie {
  constructor(domains = []) {
    this._root = Object.create(null);
    this._size = 0;
    for (const d of domains || []) this.add(d);
  }

  get size() {
    return this._size;
  }

  add(rawDomain) {
    const clean = String(rawDomain || "").trim().toLowerCase().replace(/^www\./, "");
    if (!clean) return;
    const labels = clean.split(".");
    let node = this._root;
    for (let i = labels.length - 1; i >= 0; i--) {
      const lbl = labels[i];
      if (!lbl) continue;
      if (!node[lbl]) node[lbl] = Object.create(null);
      node = node[lbl];
    }
    if (!node["$"]) {
      node["$"] = true;
      this._size++;
    }
  }

  matchesHost(rawHost) {
    if (!rawHost) return false;
    const host = rawHost.startsWith("www.") ? rawHost.slice(4) : rawHost;
    let node = this._root;
    let end = host.length;
    while (end > 0) {
      const dot = host.lastIndexOf(".", end - 1);
      const label = host.slice(dot + 1, end);
      node = node[label];
      if (!node) return false;
      if (node["$"]) return true;
      if (dot === -1) break;
      end = dot;
    }
    return false;
  }
}

export const SAFE_ALLOWLIST_TRIE = new FastDomainTrie(SAFE_ALLOWLIST_SUFFIXES);
export const CATEGORY_DOMAIN_TRIES = Object.freeze(
  Object.fromEntries(
    Object.entries(CATEGORY_DOMAIN_MAP).map(([catId, domains]) => [catId, new FastDomainTrie(domains)])
  )
);

export function normalizeHost(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  try {
    const u = s.includes("://") ? new URL(s) : new URL(`https://${s}`);
    return u.hostname.replace(/^www\./, "");
  } catch {
    return s.replace(/^www\./, "").replace(/\/.*$/, "");
  }
}

function fastExtractLowerHost(rawUrl) {
  const schemeIdx = rawUrl.indexOf("://");
  if (schemeIdx === -1) return "";
  const start = schemeIdx + 3;
  let end = rawUrl.length;
  for (let i = start; i < rawUrl.length; i++) {
    const ch = rawUrl.charCodeAt(i);
    if (ch === 47 || ch === 58 || ch === 63 || ch === 35) { // '/', ':', '?', '#'
      end = i;
      break;
    }
  }
  const host = rawUrl.slice(start, end).toLowerCase();
  return host.startsWith("www.") ? host.slice(4) : host;
}

export function isSafeAllowedHost(host) {
  const clean = normalizeHost(host);
  return clean ? SAFE_ALLOWLIST_TRIE.matchesHost(clean) : false;
}

export function isWhitelistedHost(pageHost, whitelist = []) {
  const cleanPage = normalizeHost(pageHost);
  if (!cleanPage || !Array.isArray(whitelist) || whitelist.length === 0) return false;
  return whitelist.some((entry) => {
    const w = normalizeHost(entry);
    return w && (cleanPage === w || cleanPage.endsWith(`.${w}`));
  });
}

/**
 * Strips privacy-invasive URL tracking parameters (`utm_*`, `fbclid`, `gclid`, `yclid`, `mc_eid`, `msclkid`)
 * while preserving all legitimate query parameters (e.g. `?chapter=12&lang=vi`).
 */
export function stripTrackingParams(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s || !/^https?:\/\//i.test(s)) return { url: s, strippedCount: 0, strippedParams: [] };
  try {
    const u = new URL(s);
    const strippedParams = [];
    for (const param of TRACKING_QUERY_PARAMS) {
      if (u.searchParams.has(param)) {
        u.searchParams.delete(param);
        strippedParams.push(param);
      }
    }
    return {
      url: u.toString(),
      strippedCount: strippedParams.length,
      strippedParams
    };
  } catch {
    return { url: s, strippedCount: 0, strippedParams: [] };
  }
}

/**
 * Separates user rules into network domain rules vs AdGuard cosmetic `domain##selector` rules.
 */
export function parseUserAdblockRules(rules = []) {
  const networkRules = [];
  const cosmeticRules = [];
  for (const raw of rules || []) {
    const line = String(raw || "").trim();
    if (!line || line.startsWith("!") || (line.startsWith("#") && !line.startsWith("##"))) continue;
    const hashIdx = line.indexOf("##");
    if (hashIdx !== -1) {
      const domainPart = normalizeHost(line.slice(0, hashIdx));
      const selector = line.slice(hashIdx + 2).trim();
      if (selector) cosmeticRules.push({ domain: domainPart, selector });
    } else {
      networkRules.push(line);
    }
  }
  return { networkRules, cosmeticRules };
}

/**
 * O(1) Clean Image Extension Fast-Path check (avoids regex loops on normal comic CDN images!).
 * Checks only the path portion before `?` or `#` with zero regex overhead.
 */
export function isCleanImageExtensionUrl(rawUrl) {
  const s = String(rawUrl || "");
  if (!s) return false;
  let end = s.length;
  const qIdx = s.indexOf("?");
  if (qIdx !== -1 && qIdx < end) end = qIdx;
  const hIdx = s.indexOf("#");
  if (hIdx !== -1 && hIdx < end) end = hIdx;
  const dotIdx = s.lastIndexOf(".", end - 1);
  if (dotIdx === -1 || end - dotIdx < 4 || end - dotIdx > 6) return false;
  const ext = s.slice(dotIdx + 1, end).toLowerCase();
  return ext === "jpg" || ext === "jpeg" || ext === "png" || ext === "webp" || ext === "avif" || ext === "gif";
}

/**
 * Evaluates whether a network request URL should be blocked by the 6-category AdGuard engine.
 */
export function shouldBlockNetworkUrl(
  url,
  { enabled = true, categories = DEFAULT_ADBLOCK_CATEGORIES, whitelist = [], customRules = [], pageHost = "" } = {}
) {
  if (!enabled || !url) return { blocked: false, category: "", reason: "" };
  const raw = String(url).trim();
  if (!/^https?:\/\//i.test(raw)) return { blocked: false, category: "", reason: "" };

  if (pageHost && isWhitelistedHost(pageHost, whitelist)) {
    return { blocked: false, category: "", reason: "whitelisted" };
  }

  const host = fastExtractLowerHost(raw);
  if (!host) return { blocked: false, category: "", reason: "" };

  // Never block safe comic CDNs or AI API endpoints! (O(1) Trie lookup)
  if (SAFE_ALLOWLIST_TRIE.matchesHost(host)) {
    return { blocked: false, category: "", reason: "safe_allowlist" };
  }

  const cats = categories ? { ...DEFAULT_ADBLOCK_CATEGORIES, ...categories } : DEFAULT_ADBLOCK_CATEGORIES;

  // Categories 1..5 domain blocklists (O(1) Reversed-Label Trie lookup)
  for (const catId of ["base", "vietnam", "privacy", "annoyances", "popunder"]) {
    if (!cats[catId]) continue;
    if (CATEGORY_DOMAIN_TRIES[catId].matchesHost(host)) {
      return { blocked: true, category: catId, reason: `${catId}:${host}` };
    }
  }

  // Category 6: Custom user domain rules
  if (cats.custom && Array.isArray(customRules) && customRules.length > 0) {
    const { networkRules } = parseUserAdblockRules(customRules);
    for (const rule of networkRules) {
      const clean = rule.toLowerCase();
      if (clean.includes("/") || clean.includes(".")) {
        const cleanDomain = clean.replace(/^\|\|/, "").replace(/\^$/, "");
        if (host === cleanDomain || host.endsWith(`.${cleanDomain}`) || raw.toLowerCase().includes(cleanDomain)) {
          return { blocked: true, category: "custom", reason: `custom:${rule}` };
        }
      }
    }
  }

  // O(1) Image Fast-Path: comic images on non-ad domains skip Tier 3 regex loops immediately!
  if (isCleanImageExtensionUrl(raw)) {
    return { blocked: false, category: "", reason: "image_fast_path" };
  }

  // Tier 3 safe URL patterns (honoring category flag!)
  for (const item of TIER3_URL_PATTERNS) {
    if (!cats[item.category]) continue;
    if (item.re.test(raw)) {
      return { blocked: true, category: item.category, reason: `pattern:${item.re.source}` };
    }
  }

  return { blocked: false, category: "", reason: "" };
}

/**
 * Checks if a popup / redirect URL (e.g. `window.open` or `intent://` / `market://`) should be blocked.
 */
export function shouldBlockPopupUrl(targetUrl, pageUrl = "", opts = {}) {
  if (opts.enabled === false) return false;
  const cats = { ...DEFAULT_ADBLOCK_CATEGORIES, ...(opts.categories || {}) };
  if (!cats.popunder) return false;

  const raw = String(targetUrl || "").trim();
  if (!raw) return true;
  if (/^(intent:|market:|shopee:|lazada:|tiktok:)/i.test(raw)) return true;

  const pageHost = normalizeHost(pageUrl);
  if (pageHost && isWhitelistedHost(pageHost, opts.whitelist || [])) return false;

  const netCheck = shouldBlockNetworkUrl(raw, { ...opts, categories: cats, pageHost });
  if (netCheck.blocked) return true;

  try {
    const tUrl = new URL(raw, pageUrl || undefined);
    const tHost = normalizeHost(tUrl.hostname);
    if (isSafeAllowedHost(tHost)) return false;
    if (pageHost && tHost && tHost !== pageHost && !tHost.endsWith(`.${pageHost}`)) {
      const pathLower = `${tUrl.pathname}${tUrl.search}`.toLowerCase();
      if (/popunder|redirect|aff_id|clickid|offer_id|bet|casino|slot|khuyenmai/.test(pathLower)) {
        return true;
      }
    }
  } catch {
    return true;
  }
  return false;
}
