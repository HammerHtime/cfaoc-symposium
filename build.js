#!/usr/bin/env node
/**
 * CFAOC static site builder — zero dependencies, Node 18+.
 *
 *   node build.js            build into ./dist
 *   node build.js --serve    build, then serve ./dist on http://localhost:8080
 *
 * Everything the site says lives in events.json. This file only turns it into HTML.
 */

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SRC_STATIC = path.join(ROOT, 'static');
const OUT = path.join(ROOT, 'dist');

const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'events.json'), 'utf8'));

/* ---------------------------------------------------------------- language */
/* English is the source of truth. A language pack in data.i18n supplies only
   the strings it has translated; anything missing falls back to English, so a
   half-finished translation degrades to a readable page rather than a blank
   one. Switching language rebinds SITE/C/EVENTS and every page builder below
   reads them as before. */
const LANGS = [
  { code: 'en', prefix: '', label: 'English', short: 'EN', locale: 'en-CA' },
  { code: 'fr', prefix: '/fr', label: 'Français', short: 'FR', locale: 'fr-CA' },
];

const deepMerge = (base, over) => {
  if (over === undefined || over === null) return base;
  if (Array.isArray(base) || Array.isArray(over) || typeof over !== 'object') return over;
  // base may be absent entirely — a language pack can introduce keys, such as
  // the ui block, that the English content has no counterpart for.
  const src = base && typeof base === 'object' && !Array.isArray(base) ? base : {};
  const out = { ...src };
  for (const k of Object.keys(over)) out[k] = deepMerge(src[k], over[k]);
  return out;
};

/* ---------------------------------------------------------------- the desk */
/* The ONGIA events desk (events.ongia.org) keeps each city's date, times,
   venue, hotel, presenters and program, and writes them here with its
   "Update website" button: one file per city, desk/<page>.json, one commit per
   press. Each file lays over the event in events.json with the same page name
   (matched by slug, or by region for a city whose page is not open yet) — the
   desk's fields win, everything else here stays — or adds a new city when
   there is none. Its "fr" block lays over that city's French the same way.
   Don't edit desk/*.json by hand: the next update from the desk replaces it.
   To undo an update, revert its commit. */
const DESK_DIR = path.join(ROOT, 'desk');
const NEW_CITY = { status: 'open', cost: 'Free', registerLabel: 'Register — free', registerNote: "Registration is handled on ONGIA's events site.", venue: { country: 'Canada' }, hotel: null };
const NEW_CITY_FR = { cost: 'Gratuit', registerLabel: 'Inscription — gratuit', registerNote: "L'inscription se fait sur le site d'événements d'ONGIA." };
function applyDesk(d) {
  if (!fs.existsSync(DESK_DIR)) return;
  const key = (ev) => ev.slug || String(ev.regionLabel || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  for (const file of fs.readdirSync(DESK_DIR).filter((f) => f.endsWith('.json')).sort()) {
    const desk = JSON.parse(fs.readFileSync(path.join(DESK_DIR, file), 'utf8'));
    const page = desk.event && desk.event.slug;
    if (!page) continue;
    const i = d.events.findIndex((ev) => key(ev) === page);
    const had = i >= 0 ? d.events[i] : null;
    const merged = deepMerge(had || NEW_CITY, desk.event);
    if (i >= 0) d.events[i] = merged; else d.events.push(merged);
    // The French pack is keyed by the page name; a city that had no page yet was keyed by its region.
    d.i18n = d.i18n || {}; d.i18n.fr = d.i18n.fr || {}; const fr = (d.i18n.fr.events = d.i18n.fr.events || {});
    const was = fr[page] || (had && fr[key(had)]) || (had ? {} : NEW_CITY_FR);
    fr[page] = deepMerge(was, desk.fr);
  }
}
applyDesk(data);

let LANG = LANGS[0];
let SITE = data.site;
let C = data.content;
let EVENTS = [];

function setLang(code) {
  LANG = LANGS.find((l) => l.code === code) || LANGS[0];
  const pack = (data.i18n && data.i18n[code]) || {};
  SITE = deepMerge(data.site, pack.site);
  C = deepMerge(data.content, pack.content);
  const evOver = pack.events || {};
  EVENTS = sortEvents(
    data.events.map((ev) => deepMerge(ev, evOver[ev.slug || slugify(ev.regionLabel)]))
  );
}
/* Cards, the footer roster, the featured event and the structured data all read
   from this list, so it is sorted chronologically rather than relying on
   whatever order the file happens to be in. An event with no firm date sorts by
   its sortDate (a YYYY-MM hint); anything with neither goes last. */
const sortEvents = (list) => [...list].sort((a, b) => {
  const key = (e) => e.date || (e.sortDate ? `${e.sortDate}-99` : '9999-99-99');
  return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
});

const BASE = data.site.baseUrl.replace(/\/+$/, '');

/* ---------------------------------------------------------------- helpers */

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const attr = (s) => esc(s);

/** "2026-11-24" -> Date at noon UTC (avoids any timezone slippage in formatting) */
const dateOf = (iso) => (iso ? new Date(`${iso}T12:00:00Z`) : null);

const fmtLong = (iso) => {
  const d = dateOf(iso);
  if (!d) return '';
  return d.toLocaleDateString(LANG.locale, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
  });
};

const fmtShort = (iso) => {
  const d = dateOf(iso);
  if (!d) return '';
  return d.toLocaleDateString(LANG.locale, {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
};

const fmtDayMonth = (iso) => {
  const d = dateOf(iso);
  if (!d) return '';
  return {
    month: d.toLocaleDateString(LANG.locale, { month: 'short', timeZone: 'UTC' }).toUpperCase().replace('.', ''),
    day: String(d.getUTCDate()),
    year: String(d.getUTCFullYear()),
  };
};

/** 24h "08:00" -> "8:00 a.m." */
const fmtTime = (t) => {
  if (!t) return '';
  const [hRaw, m] = t.split(':').map(Number);
  if (LANG.code === 'fr') return m ? `${hRaw} h ${String(m).padStart(2, '0')}` : `${hRaw} h`;
  const suffix = hRaw < 12 ? 'a.m.' : 'p.m.';
  const h = hRaw % 12 === 0 ? 12 : hRaw % 12;
  return `${h}:${String(m).padStart(2, '0')} ${suffix}`;
};

/* Agenda rows carry a start and an end. Printing "8:00 a.m. – 8:30 a.m." twice
   over in a narrow column is noise, so the meridiem is dropped from the start
   when both ends share it. French has no meridiem to collapse. */
const fmtRange = (start, end) => {
  if (!start) return U("tbd","TBD");
  if (!end) return fmtTime(start);
  const a = fmtTime(start);
  const b = fmtTime(end);
  if (LANG.code !== 'fr') {
    const sfx = a.slice(-4);
    if ((sfx === 'a.m.' || sfx === 'p.m.') && b.endsWith(sfx)) {
      return `${a.slice(0, -5)} – ${b}`;
    }
  }
  return `${a} – ${b}`;
};

const timeLine = (ev) =>
  `${fmtTime(ev.startTime)} – ${fmtTime(ev.endTime)} ${ev.timezoneLabel || ''}`.trim();
const networkingLine = (ev) =>
  ev.networkingStart && ev.networkingEnd
    ? `${U('networking', 'Networking')} ${fmtTime(ev.networkingStart)} – ${fmtTime(ev.networkingEnd)}`
    : '';

const isLive = (ev) => ev.status !== 'tba' && !!ev.slug;
const hasRegistration = (ev) => !!(ev.registerUrl && ev.registerUrl.trim());

const eventTitle = (ev) => `${SITE.name} — ${ev.city || ev.regionLabel}`;
const U = (k, fallback) => (C.ui && C.ui[k]) || fallback;
const home = () => `${LANG.prefix}/`;
const eventPath = (ev) => (isLive(ev) ? `${LANG.prefix}/${ev.slug}/` : home());
const inLang = (code, relPath) => {
  const l = LANGS.find((x) => x.code === code);
  return `${l.prefix}${relPath}`;
};
const eventUrl = (ev) => `${BASE}${eventPath(ev)}`;

/* A hardcoded utcOffset silently goes an hour wrong the moment an event lands on
   daylight time, and it feeds the calendar file, the structured data and the
   countdown alike. Derive it from the event's IANA zone and its own local wall
   time instead; utcOffset stays supported as an explicit override. */
function offsetFor(dateISO, timeHM, tz) {
  const read = (d) =>
    new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' })
      .formatToParts(d)
      .find((x) => x.type === 'timeZoneName')
      .value.replace('GMT', '') || '+00:00';
  // Two passes: the first resolves the zone at the wrong instant near a DST
  // boundary, the second re-resolves using that answer and settles.
  const guess = read(new Date(`${dateISO}T${timeHM}:00Z`));
  return read(new Date(`${dateISO}T${timeHM}:00${guess}`));
}

const offsetOf = (ev) =>
  ev.utcOffset || (ev.timezone ? offsetFor(ev.date, ev.startTime || '08:00', ev.timezone) : '-05:00');

const startISO = (ev) => (ev.date ? `${ev.date}T${ev.startTime || '08:00'}:00${offsetOf(ev)}` : '');
const endISO = (ev) =>
  ev.date ? `${ev.date}T${ev.networkingEnd || ev.endTime || '16:30'}:00${offsetOf(ev)}` : '';

const venueLine = (v) =>
  [v.street, v.city, [v.region, v.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ');

const mapsUrl = (v) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    [v.name, v.street, v.city, v.region].filter(Boolean).join(', ')
  )}`;

/** Section numbers run in document order, so they stay right whatever a page includes. */
let secNo = 0;
/* Each city's Forum carries its own symposium name (Victoria is the Western
   Symposium); the hub shows the series label. Set per page beside the section
   counter, so the masthead and the title lockup can read it without every
   caller having to thread the event through. */
let PAGE_EV = null;
const setPageEvent = (ev) => { PAGE_EV = ev || null; };
const seriesLabel = () =>
  (PAGE_EV && PAGE_EV.seriesLabel) || SITE.seriesLabel || 'National Symposium';

const resetSections = () => { secNo = 0; };
const num = () => String(++secNo).padStart(2, '0');

/** Photos an operator dropped into static/assets/hotel/<slug>/, in filename order. */
function hotelPhotos(slug) {
  const dir = path.join(SRC_STATIC, 'assets', 'hotel', slug);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(png|jpe?g|webp|avif)$/i.test(f))
    .sort()
    .map((f) => ({ file: f, src: `/assets/hotel/${slug}/${f}` }));
}

/** Detect an operator-supplied hero image dropped into static/assets/. */
function heroArtwork() {
  const dir = path.join(SRC_STATIC, 'assets');
  if (!fs.existsSync(dir)) return null;
  const hit = fs
    .readdirSync(dir)
    .find((f) => /^hero-artwork\.(png|jpg|jpeg|webp|avif|svg)$/i.test(f));
  return hit ? `/assets/${hit}` : null;
}
const HERO_ART = heroArtwork();

const slugify = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const ogName = (ev) => ev.slug || slugify(ev.regionLabel) + (ev.sortDate ? '-' + ev.sortDate.slice(0, 4) : '');
function ogFor(ev) {
  if (!ev) return null;
  const rel = `/assets/og/${ogName(ev)}.png`;
  return fs.existsSync(path.join(SRC_STATIC, rel)) ? `${BASE}${rel}` : null;
}

/**
 * Intrinsic pixel size of a static asset. Used to reserve layout space for the
 * hero artwork and to declare the social card's dimensions — both of which
 * matter and neither of which anyone will remember to update by hand.
 * Reads the file header directly: PNG, JPEG, GIF, WebP. SVG has no raster size.
 */
function imageSize(webPath) {
  if (!webPath) return null;
  const file = path.join(SRC_STATIC, webPath.replace(/^\//, ''));
  if (!fs.existsSync(file)) return null;
  const b = fs.readFileSync(file);
  if (b.length > 24 && b.toString('ascii', 1, 4) === 'PNG') {
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  }
  if (b.length > 10 && b.toString('ascii', 0, 3) === 'GIF') {
    return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  }
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    if (b.toString('ascii', 12, 16) === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    return null; // lossy/lossless WebP headers vary; not worth decoding here
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) { o++; continue; }
      const marker = b[o + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { h: b.readUInt16BE(o + 5), w: b.readUInt16BE(o + 7) };
      }
      o += 2 + b.readUInt16BE(o + 2);
    }
  }
  return null;
}
const HERO_ART_SIZE = imageSize(HERO_ART);

/** The social card. Falls back to the hero artwork, then to nothing at all. */
const OG_IMAGE = ['/assets/og-default.png', HERO_ART].find(
  (p) => p && fs.existsSync(path.join(SRC_STATIC, p.replace(/^\//, '')))
) || null;
const OG_SIZE = imageSize(OG_IMAGE);

/* ------------------------------------------------- the fingerprint device */

/** Deterministic PRNG so every build emits byte-identical SVG. */
function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** 1 decimal place — keeps the emitted path data small and diffable. */
const n1 = (v) => (Math.round(v * 10) / 10).toString();

/** Catmull-Rom through a list of points, emitted as cubic beziers. */
function smoothPath(pts, closed) {
  const n = pts.length;
  const at = (k) => (closed ? pts[(k + n) % n] : pts[Math.min(Math.max(k, 0), n - 1)]);
  let d = `M${n1(pts[0][0])} ${n1(pts[0][1])}`;
  const last = closed ? n : n - 1;
  for (let k = 0; k < last; k++) {
    const p0 = at(k - 1), p1 = at(k), p2 = at(k + 1), p3 = at(k + 2);
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${n1(c1x)} ${n1(c1y)} ${n1(c2x)} ${n1(c2y)} ${n1(p2[0])} ${n1(p2[1])}`;
  }
  return closed ? d + 'Z' : d;
}

const chordLength = (pts, closed) => {
  let total = 0;
  for (let k = 0; k < (closed ? pts.length : pts.length - 1); k++) {
    const a = pts[k], b = pts[(k + 1) % pts.length];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return total;
};

/**
 * The ridge whorl from the event artwork: broken concentric ridges winding out
 * from an off-centre core. The rings are not circles — a fixed harmonic profile
 * deforms them the way friction ridges deform, and a "land" term flattens the
 * south edge and lifts the two northern lobes so the outer rings loosely carry
 * the silhouette of the country. Seeded throughout: same seed, same bytes.
 */
function fingerprint({ rings = 40, seed = 20261124, id = 'fp' } = {}) {
  const rand = lcg(seed);
  const CX = 282;              // core sits up and left of the box centre
  const CY = 262;
  const parts = [];

  // Angles are SVG-style (y grows downward), so sin(a) > 0 is the ring's south.
  // The land term scales with the ring (it shapes the silhouette); the ridge
  // flow is in flat pixels so ridge-to-ridge spacing stays even and the lines
  // never cross each other the way a plain multiplier would make them.
  const land = (a, t) => {
    const south = Math.max(0, Math.sin(a));
    const north = Math.max(0, -Math.sin(a));
    const west = Math.max(0, -Math.cos(a));
    const shape = -0.26 * Math.pow(south, 1.6) + 0.15 * north * Math.abs(Math.cos(a)) - 0.07 * west * west;
    return 1 + shape * Math.min(1, 0.35 + t * 1.4);
  };
  const flow = (a, phase) =>
    0.55 * Math.sin(a * 2 + phase) + 0.3 * Math.sin(a * 3 - phase * 0.6) + 0.15 * Math.sin(a * 5 + phase * 1.4);

  /* --- the core: one continuous spiral, the way a whorl actually starts --- */
  const core = [];
  for (let k = 0; k <= 44; k++) {
    const a = 1.15 + k * 0.4;
    const rr = 2.5 + k * 0.66;
    core.push([CX + Math.cos(a) * rr * 1.06, CY + Math.sin(a) * rr * 0.93]);
  }
  parts.push(
    `<path d="${smoothPath(core, false)}" stroke-width="1.7" opacity=".92"/>`
  );

  /* --- the ridges --- */
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1);
    const base = 34 + i * 5.2 + Math.pow(i, 1.4) * 0.34;
    const phase = 0.55 + i * 0.29;
    const drift = Math.pow(t, 1.3);
    const ox = CX + drift * 44 + Math.sin(i * 0.4) * t * 9;
    const oy = CY + drift * 50 + Math.cos(i * 0.33) * t * 7;

    const spin = rand() * 0.7;
    const steps = i < 8 ? 12 : i < 20 ? 16 : 20;
    const pts = [];
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2 + spin;
      const rr = base * land(a, t) + (4 + t * 11) * flow(a, phase) + (rand() - 0.5) * 2.4;
      pts.push([ox + Math.cos(a) * rr, oy + Math.sin(a) * rr * 0.92]);
    }

    // Broken-ridge rhythm: long strokes inside, shorter and gappier outside.
    const per = chordLength(pts, true);
    const dash = [];
    let used = 0;
    while (used < per) {
      const on = per * (0.09 + rand() * 0.2) * (1 - t * 0.42);
      const off = per * (0.012 + rand() * 0.03) * (0.7 + t * 1.9);
      dash.push(n1(on), n1(off));
      used += on + off;
    }

    parts.push(
      `<path d="${smoothPath(pts, true)}" stroke-width="${(1.6 + t * 3).toFixed(1)}" ` +
        `stroke-dasharray="${dash.join(' ')}" stroke-dashoffset="${n1(rand() * per)}" ` +
        `opacity="${(1 - t * 0.5).toFixed(2)}"/>`
    );
  }

  return `<svg class="whorl" viewBox="0 0 600 600" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="${id}-ink" cx="47%" cy="43%" r="64%">
      <stop offset="0%" stop-color="#ff5c60"/>
      <stop offset="38%" stop-color="#e5262e"/>
      <stop offset="100%" stop-color="#660e12"/>
    </radialGradient>
    <radialGradient id="${id}-vig" cx="47%" cy="43%" r="57%">
      <stop offset="0%" stop-color="#fff" stop-opacity="1"/>
      <stop offset="62%" stop-color="#fff" stop-opacity=".9"/>
      <stop offset="88%" stop-color="#fff" stop-opacity=".42"/>
      <stop offset="100%" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <mask id="${id}-mask">
      <rect width="600" height="600" fill="url(#${id}-vig)"/>
    </mask>
  </defs>
  <g fill="none" stroke="url(#${id}-ink)" stroke-linecap="round" mask="url(#${id}-mask)">
${parts.map((p) => '    ' + p).join('\n')}
  </g>
</svg>`;
}

/* ------------------------------------------------------------- components */

function head({ title, description, canonical, jsonld, ogImage, noindex, altPath }) {
  const img = ogImage || (OG_IMAGE ? `${BASE}${OG_IMAGE}` : '');
  /* A square card is centre-cropped by the large-image players; declaring the
     real dimensions is what stops them guessing wrong. */
  const imgMeta = !img
    ? ''
    : `<meta property="og:image" content="${attr(img)}">
<meta property="og:image:alt" content="${attr(`${SITE.name} — ${SITE.tagline}`)}">${
        OG_SIZE && !ogImage
          ? `\n<meta property="og:image:width" content="${OG_SIZE.w}">
<meta property="og:image:height" content="${OG_SIZE.h}">`
          : ''
      }`;
  return `<!doctype html>
<html lang="${LANG.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${attr(description)}">
<link rel="canonical" href="${attr(canonical)}">
${altPath ? LANGS.map((l) => `<link rel="alternate" hreflang="${l.code}-CA" href="${attr(BASE + l.prefix + altPath)}">`).join('\n') +
  `\n<link rel="alternate" hreflang="x-default" href="${attr(BASE + altPath)}">` : ''}
${noindex ? '<meta name="robots" content="noindex, follow">' : ''}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${attr(SITE.name)}">
<meta property="og:title" content="${attr(title)}">
<meta property="og:description" content="${attr(description)}">
<meta property="og:url" content="${attr(canonical)}">
${imgMeta}
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#1b070a">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/assets/fonts/oswald-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/inter-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/styles.css">
${jsonld ? `<script type="application/ld+json">${
  /* JSON.stringify escapes quotes but not angle brackets: a stray "</script>"
     or "<!--<script" pasted into any content field would otherwise terminate
     this element and swallow the rest of the page. \u003c is valid JSON. */
  JSON.stringify(jsonld).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
}</script>` : ''}
${SITE.googleAnalyticsId ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${attr(SITE.googleAnalyticsId)}"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(SITE.googleAnalyticsId).replace(/</g, '\\u003c')});</script>` : ''}
</head>
<body>
<a class="skip" href="#main">${esc(U("skip","Skip to content"))}</a>`;
}

/* Sits in the nav next to the register button. Marked with lang/hreflang so a
   screen reader announces "Français" in French, not in English. */
function langToggle(altPath) {
  if (!altPath) return '';
  return `<ul class="langs" aria-label="${attr(U("langLabel","Language"))}">
        ${LANGS.map((l) =>
          l.code === LANG.code
            ? `<li><span class="langs__on" lang="${l.code}-CA" aria-current="true">${esc(l.short)}</span></li>`
            : `<li><a lang="${l.code}-CA" hreflang="${l.code}-CA" href="${attr(l.prefix + altPath)}">${esc(l.short)}</a></li>`
        ).join('\n        ')}
      </ul>`;
}

function navBar(links, cta, altPath) {
  return `<header class="masthead" data-masthead>
  <div class="wrap masthead__inner">
    <a class="brand" href="${attr(home())}">
      <span class="brand__mark" aria-hidden="true"></span>
      <span class="brand__text">
        <span class="brand__name">CFAOC</span>
        <span class="brand__sub">${esc(seriesLabel())}</span>
      </span>
    </a>
    <button class="navtoggle" data-navtoggle aria-expanded="false" aria-controls="sitenav">
      <span class="navtoggle__bars" aria-hidden="true"></span>
      <span class="navtoggle__label">${esc(U("menu","Menu"))}</span>
    </button>
    <nav class="nav" id="sitenav" data-nav aria-label="${attr(U("navLabel","Main"))}">
      <ul class="nav__list">
        ${links.map((l) => `<li><a href="${attr(l.href)}">${esc(l.label)}</a></li>`).join('\n        ')}
      </ul>
      ${langToggle(altPath)}
      ${cta}
    </nav>
  </div>
</header>`;
}

/* A city with no page of its own is a dead end on the hub: the card says what
   is still coming and then stops. Where ONGIA has a page people can subscribe
   on, point at it — one list, in ONGIA's own database, rather than a second
   one collected here that somebody has to copy across. site.notifyUrl covers
   every such city (and is per-language, so the French card goes to the French
   page); an event can carry its own notifyUrl to override. Leave both empty
   and no button is rendered. */
const notifyButton = (ev, { size = 'sm' } = {}) => {
  const url = (ev && ev.notifyUrl) || SITE.notifyUrl || '';
  if (!url) return '';
  return `<a class="btn btn--ghost${size ? ' btn--' + size : ''}" href="${attr(url)}" target="_blank" rel="noopener">${esc(C.notifyCta || 'Get notified')}</a>`;
};

/** Primary call to action. Falls back to a "coming soon" state when no URL is set. */
function registerButton(ev, { size = '', block = false } = {}) {
  const cls = `btn btn--primary${size ? ' btn--' + size : ''}${block ? ' btn--block' : ''}`;
  if (!hasRegistration(ev)) {
    return `<span class="${cls} btn--pending" role="note">${esc(U("regSoon","Registration opening soon"))}</span>`;
  }
  return `<a class="${cls}" href="${attr(ev.registerUrl)}" target="_blank" rel="noopener">
    ${esc(ev.registerLabel || 'Register — free')}
    <svg class="btn__arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M12 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </a>`;
}

/* The head block is shrink-to-fit: the red rule below it is therefore always
   exactly as wide as the display type above, whatever face is loaded. */
function titleLockup(sub) {
  return `<div class="lockup">
  <div class="lockup__head">
    <p class="lockup__eyebrow">Canadian Forum Against</p>
    <h1 class="lockup__title"><span>Organized</span><span>Crime</span></h1>
    <p class="lockup__series">${esc(seriesLabel())}</p>
    <hr class="lockup__rule">
  </div>
  <p class="lockup__tagline">${esc(SITE.tagline)}</p>
  ${sub || ''}
</div>`;
}

/** Bottom-left scroll cue, aligned to the same gutter as the lockup. */
function scrollCue() {
  return `<div class="hero__foot" aria-hidden="true">
    <div class="wrap"><p class="hero__scroll">${esc(U("scroll","Scroll"))}<i></i></p></div>
  </div>`;
}

/* The vector whorl behind the hero. When artwork is supplied it carries the
   motif on small screens only — the artwork itself has a whorl of its own and
   the two must never appear together. */
function heroMedia() {
  return `<div class="hero__media">${fingerprint({ id: 'hero' })}</div>`;
}

/**
 * The left half of the hero.
 *
 * With no artwork on disk: the HTML lockup, set live.
 * With artwork: the supplied graphic IS the lockup — it already contains the
 * full title, rule and tagline — so it is shown at full strength and the HTML
 * lockup is clipped away for screen readers and crawlers only. The image is
 * silent (alt="") so the title is announced exactly once, by the <h1>. Below
 * the artwork's legible size the swap reverses: image out, live lockup back.
 */
function heroLead(sub) {
  const lockup = titleLockup(sub);
  if (!HERO_ART) return lockup;
  const size = HERO_ART_SIZE || { w: 1452, h: 830 };
  return `<div class="hero__lead">
    <img class="hero__art" src="${attr(HERO_ART)}" alt="" width="${size.w}" height="${size.h}"
      fetchpriority="high" decoding="async">
    ${lockup}
  </div>`;
}

function factsStrip(ev, attrs = '') {
  const items = [];
  if (ev.date) {
    items.push([U("lblDate","Date"), fmtLong(ev.date)]);
    items.push([U("lblTime","Time"), timeLine(ev)]);
  } else {
    items.push([U("lblDate","Date"), U("tba","To be announced")]);
  }
  items.push([U("lblLocation","Location"), ev.city ? `${ev.city}, ${ev.province}` : `${ev.regionLabel} — ${U("cityTba","City to be announced")}`]);
  items.push([U("lblCost","Cost"), U("freeToAttend","Free to attend")]);
  return `<ul class="facts"${attrs}>
    ${items.map(([k, v]) => `<li><span class="facts__k">${esc(k)}</span><span class="facts__v">${esc(v)}</span></li>`).join('\n    ')}
  </ul>`;
}

function aboutSection() {
  return `<section class="section" id="about">
  <div class="wrap">
    <div class="cols">
      <div class="cols__side">
        <p class="kicker">${num()} — ${esc(U("kForum","The Forum"))}</p>
        <h2 class="h2">${esc(C.aboutHeading)}</h2>
      </div>
      <div class="cols__main">
        <p class="lead">${esc(C.aboutLead)}</p>
        ${C.aboutBody.map((p) => `<p>${esc(p)}</p>`).join('\n        ')}
      </div>
    </div>
  </div>
</section>`;
}

/* Themes and Who-should-attend are lists, not prose: they run on the wide
   variant of the chapter grid so twelve and fourteen items fit in three
   columns instead of two, which is most of what made these two the tallest
   sections on the page. */
const NUM_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const countWord = (n) => NUM_WORDS[n] || String(n);

/* Fills {count} with the number of events in the series and {region} with the
   relevant region, so neither can drift out of date in the copy. */
const fill = (text, ev) => {
  const n = countWord(EVENTS.length);
  const Cap = n.charAt(0).toUpperCase() + n.slice(1);
  return String(text == null ? '' : text)
    // {Count} where the word opens a sentence, {count} mid-sentence.
    .replace(/\{Count\}/g, Cap)
    .replace(/\{count\}/g, n)
    .replace(/\{region\}/g, regionPhrase(ev));
};

function regionPhrase(ev) {
  if (!ev) return C.regionFallback || 'each host region';
  return ev.regionPhrase || ev.regionLabel || C.regionFallback || 'each host region';
}

/* True once a city has booked its own sessions. Until then an event page
   borrows the series' "might be covered" topics; after, the real program sits
   on the same page and saying both would contradict itself. */
const hasOwnProgramme = (ev) => !!(ev && ev.agenda && ev.agenda.length);

function themesSection(ev) {
  return `<section class="section section--alt section--tight" id="themes">
  <div class="wrap">
    <div class="cols cols--wide">
      <div class="cols__side">
        <p class="kicker">${num()} — ${esc(U("kContent","Content"))}</p>
        <h2 class="h2">${esc(C.themesHeading)}</h2>
        <p class="muted">${esc(fill(C.themesIntro, ev))}</p>
      </div>
      <div class="cols__main">
        <ul class="themes">
          ${C.themes
            .map(
              (t, i) => `<li class="theme" data-reveal>
            <h3 class="theme__title"><span class="theme__num">${String(i + 1).padStart(2, '0')}</span>${esc(t.title)}</h3>
            <p class="theme__body">${esc(t.body)}</p>
          </li>`
            )
            .join('\n          ')}
        </ul>
      </div>
    </div>
  </div>
</section>`;
}

function audienceSection() {
  return `<section class="section section--tight" id="who">
  <div class="wrap">
    <div class="cols cols--wide">
      <div class="cols__side">
        <p class="kicker">${num()} — ${esc(U("kDelegates","Delegates"))}</p>
        <h2 class="h2">${esc(C.audienceHeading)}</h2>
        <p class="muted">${esc(C.audienceIntro)}</p>
      </div>
      <div class="cols__main">
        <ul class="ticks ticks--3">
          ${C.audience.map((a) => `<li>${esc(a)}</li>`).join('\n          ')}
        </ul>
      </div>
    </div>
  </div>
</section>`;
}

/**
 * Program and speakers, in one chapter.
 *
 * They used to be two adjacent sections, and while nothing is confirmed both
 * of them said "to be announced" — two full screens of the same non-news, with
 * two headings, two side columns and two lots of section padding. The same
 * copy now runs as one section: the sessions panel, then the presenters note
 * under it. Once real sessions land in events.json the agenda list replaces
 * the panel and the shape still holds.
 *
 * #speakers stays addressable as the sub-block's own id so any existing deep
 * link keeps landing on the right words.
 */
function programmeSection(ev, opts) {
  /* Two readings of the same section.
     series: the shape of the day, which every Forum shares — times, breaks,
       lunch, panels — with no presenters, because those are set city by city.
     event: that city's real program, its presenters named, falling back to the
       series shape until its own sessions are booked. */
  const series = !!(opts && opts.series);
  const agenda = (!series && ev && ev.agenda && ev.agenda.length) ? ev.agenda : C.agenda;
  const hasAgenda = agenda && agenda.length;
  /* Named presenters belong to an event, not the series. With none confirmed
     the generic "roster is being finalized" copy stands in. */
  const roster = (!series && ev && ev.speakers) || [];
  const speakers = series ? [] : (C.speakersBody || []).filter(Boolean);

  const agendaBody = hasAgenda
    ? `<ol class="agenda">
          ${agenda
            .map(
              (s) => `<li class="agenda__row">
            <span class="agenda__time">${esc(fmtRange(s.time, s.end))}</span>
            <span class="agenda__body">
              <span class="agenda__title${s.variable ? ' agenda__title--open' : ''}">${esc(s.title)}</span>
              ${s.detail ? `<span class="agenda__detail">${esc(s.detail)}</span>` : ''}
              ${s.abstract ? `<span class="agenda__abstract">${esc(s.abstract)}</span>` : ''}
            </span>
          </li>`
            )
            .join('\n          ')}
        </ol>`
    /* No sessions confirmed yet: say so plainly rather than show a table of
       placeholder rows that reads as a real schedule. */
    : `<div class="tbd">
          <p class="tbd__mark">${esc(U("tbdMark","TBD"))}</p>
          <div class="tbd__body">
            <h3 class="tbd__title">${esc(C.agendaEmptyTitle || 'Program to be announced')}</h3>
            ${(C.agendaEmptyBody || []).map((t) => `<p>${esc(t)}</p>`).join('\n            ')}
          </div>
        </div>`;

  /* Collapsed by default: a roster of six full bios buries everything below it.
     <details> keeps it keyboard-operable with no JS, and the print stylesheet
     already opens every <details> before printing. */
  const speakerBlock = roster.length
    ? `<div class="subsec" id="speakers">
          <h3 class="subsec__h">${esc(C.speakersHeading || U("speakers","Speakers"))}</h3>
          <div class="subsec__body">
            <ul class="bios">
              ${roster.map((sp) => {
                const paras = (Array.isArray(sp.bio) ? sp.bio : [sp.bio]).filter(Boolean);
                const head = `${sp.photo ? `<img class="bio__photo" src="${attr(sp.photo)}" alt="" width="200" height="200" loading="lazy" decoding="async">` : ''}
                    <span class="bio__id">
                      <span class="bio__name">${esc(sp.name)}</span>
                      ${sp.title ? `<span class="bio__role">${esc(sp.title)}</span>` : ''}
                      ${sp.org ? `<span class="bio__org">${esc(sp.org)}</span>` : ''}
                    </span>`;
                /* No bio on file yet: show the name row on its own. An empty
                   <details> would offer a "Read bio" button that opens nothing. */
                if (!paras.length) {
                  return `<li><div class="bio bio--plain"><div class="bio__head">${head}</div></div></li>`;
                }
                return `<li>
                <details class="bio">
                  <summary class="bio__head">
                    ${head}
                    <span class="bio__cue">${esc(U("readBio","Read bio"))}</span>
                  </summary>
                  <div class="bio__text">
                    ${paras.map((t) => `<p class="bio__p">${esc(t)}</p>`).join('\n                    ')}
                  </div>
                </details>
              </li>`;
              }).join('\n              ')}
            </ul>
            ${C.speakersMore ? `<p class="muted bios__more">${esc(C.speakersMore)}</p>` : ''}
          </div>
        </div>`
    : speakers.length
    ? `<div class="subsec" id="speakers">
          <h3 class="subsec__h">${esc(C.speakersHeading || U("speakers","Speakers"))}</h3>
          <div class="subsec__body">
            ${speakers.map((t) => `<p>${esc(t)}</p>`).join('\n            ')}
          </div>
        </div>`
    : '';

  /* The series view is deliberately nameless, so point at the page that does
     carry the presenters rather than leaving the reader at a dead end. */
  const shapeLink =
    series && ev && isLive(ev) && C.agendaShapeLink
      ? `<p class="agenda__more"><a class="tlink" href="${attr(eventPath(ev))}#programme">${esc(
          C.agendaShapeLink.replace('{city}', ev.city || ev.regionLabel)
        )}</a></p>`
      : '';

  return `<section class="section section--alt section--tight" id="programme">
  <div class="wrap">
    <div class="cols">
      <div class="cols__side">
        <p class="kicker">${num()} — ${esc(U("kDay","The day"))}</p>
        <h2 class="h2">${esc(series ? (C.agendaShapeHeading || C.agendaHeading) : C.agendaHeading)}</h2>
        <p class="muted">${esc(series ? (C.agendaShapeNote || '') : C.agendaNote)}</p>
      </div>
      <div class="cols__main">
        ${agendaBody}
        ${shapeLink}
        ${speakerBlock}
      </div>
    </div>
  </div>
</section>`;
}

function venueSection(ev) {
  const v = ev.venue;
  const cal = ev.date
    ? `<a class="btn btn--ghost" href="${attr(LANG.prefix)}/${attr(ev.slug)}/${attr(ev.slug)}.ics" download>${esc(C.addToCalendar || 'Add to calendar')}</a>`
    : '';
  /* The city's page goes up as soon as the date is set, which is before the
     hotel is signed. Say "to be announced" in place rather than dropping the
     section, so the reader learns the venue is pending instead of wondering
     whether the page is simply unfinished. */
  const body = (v && v.name)
    ? `<h3 class="venue__name">${esc(v.name)}</h3>
          <address class="venue__addr">${esc(venueLine(v))}</address>
          ${v.notes ? `<p>${esc(v.notes)}</p>` : ''}
          <p class="venue__links">
            <a class="btn btn--ghost" href="${attr(mapsUrl(v))}" target="_blank" rel="noopener">${esc(U("openMaps","Open in Maps"))}</a>
            ${v.website ? `<a class="btn btn--ghost" href="${attr(v.website)}" target="_blank" rel="noopener">${esc(U("hotelSite","Hotel website"))}</a>` : ''}
            ${cal}
          </p>
          ${ev.hotel && ev.hotel.rate ? `<p class="venue__hotel">${esc(U("roomBlockLead","Staying over? A delegate room block is held here at"))} <strong>${esc(ev.hotel.rate)} ${esc(ev.hotel.rateUnit || U("perNight","per night"))}</strong> — <a href="#hotel">${esc(U("roomBlockLink","see the hotel section"))}</a>.</p>` : ''}`
    : `<h3 class="venue__name">${esc(U("venueTba","Venue to be announced"))}</h3>
          <p>${esc(U("venueTbaBody","The host hotel is being confirmed. The address, travel notes and room block are posted here as soon as the agreement is signed."))}</p>
          ${cal ? `<p class="venue__links">${cal}</p>` : ''}`;
  return `<section class="section section--alt" id="venue">
  <div class="wrap">
    <div class="cols">
      <div class="cols__side">
        <p class="kicker">${num()} — ${esc(U("kGetting","Getting there"))}</p>
        <h2 class="h2">${esc(U("venue","Venue"))}</h2>
      </div>
      <div class="cols__main">
        <div class="venue">
          ${body}
        </div>
      </div>
    </div>
  </div>
</section>`;
}

function hotelSection(ev) {
  const h = ev.hotel;
  if (!h || !h.name) return '';

  const photos = hotelPhotos(ev.slug);
  const caps = h.captions || {};
  // The gallery is laid out for however many photos actually exist — and the
  // section is composed so that it still reads as finished with none at all.
  const gallery = photos.length
    ? `<figure class="gallery gallery--n${Math.min(photos.length, 6)}" role="group" aria-label="${attr(`${U("photosOf","Photos of")} ${h.name}`)}">
          ${photos
            .map(
              (p, i) => `<button class="gallery__item${i === 0 ? ' gallery__item--lead' : ''}" type="button"
            data-lightbox data-src="${attr(p.src)}" data-caption="${attr(caps[p.file] || h.name)}">
            <img src="${attr(p.src)}" alt="" loading="${i === 0 ? 'eager' : 'lazy'}" decoding="async">
            ${caps[p.file] ? `<span class="gallery__cap">${esc(caps[p.file])}</span>` : ''}
          </button>`
            )
            .join('\n          ')}
          ${h.photoCredit ? `<figcaption class="gallery__credit">${esc(h.photoCredit)}</figcaption>` : ''}
        </figure>`
    : '';

  return `<section class="section section--alt section--tight" id="hotel">
  <div class="wrap">
    <div class="cols">
      <div class="cols__side">
        <p class="kicker">${num()} — ${esc(U("kStaying","Staying over"))}</p>
        <h2 class="h2">${esc(U("theHotel","The hotel"))}</h2>
        <p class="muted">${esc(U("roomBlock","Delegate room block at the Forum venue."))}</p>
      </div>
      <div class="cols__main">
        <div class="rate">
          <div class="rate__price">
            <span class="rate__amount">${esc(h.rate)}</span>
            <span class="rate__unit">${esc(h.rateUnit || 'per night')}</span>
          </div>
          <div class="rate__body">
            <h3 class="rate__name">${esc(h.name)}</h3>
            ${h.intro ? `<p>${esc(h.intro)}</p>` : ''}
            ${h.groupCode || h.bookBy ? `<p class="rate__code">${[h.groupCode ? `${esc(U("groupCode", "Group code"))}: <strong>${esc(h.groupCode)}</strong>` : '', h.bookBy ? `${esc(U("bookBy", "Book by"))} <strong>${esc(fmtLong(h.bookBy))}</strong>` : ''].filter(Boolean).join(' · ')}</p>` : ''}
            ${h.bookingUrl ? `<p><a class="btn btn--primary" href="${attr(h.bookingUrl)}" target="_blank" rel="noopener">${esc(h.bookingLabel || 'Book your room')}<svg class="btn__arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M12 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></a></p>` : ''}
            ${h.rateNote ? `<p class="rate__note">${esc(h.rateNote)}</p>` : ''}
          </div>
        </div>
        ${
          h.highlights && h.highlights.length
            ? `<div class="hotelfeat">
          <ul class="ticks ticks--tight">
          ${h.highlights.map((x) => `<li>${esc(x)}</li>`).join('\n          ')}
          </ul>
        </div>`
            : ''
        }
        ${gallery}
      </div>
    </div>
  </div>
</section>`;
}

/**
 * "Bring the Forum to your city" — the secondary ask.
 *
 * It used to be a chapter of its own: its own heading, its own side column,
 * its own section padding and a five-field stack that ran a full screen tall,
 * placed directly after the city cards where it competed with Register. It is
 * now a closed disclosure at the foot of the Cities section — which is exactly
 * where a reader thinks "my city isn't on that list". Shut it costs one row;
 * open it is a four-up grid with a three-line textarea.
 *
 * Netlify picks the form up at deploy time from the rendered HTML, collapsed
 * or not: the data-netlify attribute enables capture, the hidden form-name
 * field makes the POST match, and bot-field is a honeypot the real form hides.
 * Those attributes, the field names and action="${attr(LANG.prefix)}/thanks/" are the contract —
 * do not change them. Submissions land in the Netlify dashboard.
 */
function hostDisclosure() {
  return `<details class="hostask" id="host">
      <summary class="hostask__sum">
        <h3 class="hostask__h">${esc(C.hostHeading)}<span class="hostask__cue">${esc(U("sendRequest","Send a request"))}</span></h3>
      </summary>
      <div class="hostask__body">
        <p class="hostask__intro">${esc(fill(C.hostIntro, null))}</p>
        <form class="form" name="host-request" method="POST" action="${attr(LANG.prefix)}/thanks/"
              data-netlify="true" netlify-honeypot="bot-field">
          <input type="hidden" name="form-name" value="host-request">
          <p class="form__hp" hidden>
            <label>${esc(U("hpLabel","Leave this empty"))} <input name="bot-field" tabindex="-1" autocomplete="off"></label>
          </p>

          <div class="form__grid">
            <div class="field">
              <label for="f-name">${esc(U("fName","Your name"))}</label>
              <input id="f-name" name="name" type="text" maxlength="120" autocomplete="name" required>
            </div>
            <div class="field">
              <label for="f-email">${esc(U("fEmail","Email"))}</label>
              <input id="f-email" name="email" type="email" maxlength="200" autocomplete="email" required>
            </div>
            <div class="field">
              <label for="f-agency">${esc(U("fAgency","Agency or organization"))}</label>
              <input id="f-agency" name="agency" type="text" maxlength="120" autocomplete="organization" required>
            </div>
            <div class="field">
              <label for="f-city">${esc(U("fCity","City and province"))}</label>
              <input id="f-city" name="city" type="text" maxlength="120" required>
            </div>
            <div class="field field--wide">
              <label for="f-why">${esc(U("fWhy","Why should the Forum come to your city?"))}</label>
              <textarea id="f-why" name="why" rows="3" maxlength="2000" required></textarea>
            </div>
          </div>

          <div class="form__foot">
            <button class="btn btn--primary btn--sm" type="submit">${esc(C.hostButton)}</button>
            <p class="form__note">${esc(C.hostNote)}</p>
          </div>
        </form>
      </div>
    </details>`;
}

function citiesSection(current) {
  const cards = EVENTS.map((ev) => {
    const live = isLive(ev);
    const dm = ev.date ? fmtDayMonth(ev.date) : null;
    const isCurrent = current && ev.slug && ev.slug === current.slug;
    return `<article class="city${live ? '' : ' city--tba'}${isCurrent ? ' city--current' : ''}" data-reveal>
      <p class="city__region">${esc(ev.regionLabel)}</p>
      <h3 class="city__name">${esc(ev.city || U("cityTba","City to be announced"))}${ev.province ? `<span class="city__prov">${esc(ev.province)}</span>` : ''}</h3>
      ${
        dm
          ? `<p class="city__date"><span class="city__mon">${esc(dm.month)}</span> <span class="city__day">${esc(dm.day)}</span> <span class="city__yr">${esc(dm.year)}</span></p>`
          : `<p class="city__date city__date--tba">${esc(ev.dateNote || U("datesTba","Dates to be announced"))}</p>`
      }
      <p class="city__blurb">${esc(ev.blurb)}</p>
      ${ev.venue && ev.venue.name ? `<p class="city__venue">${esc(ev.venue.name)}</p>` : ''}
      <p class="city__actions">
        ${live ? `<a class="btn btn--ghost" href="${attr(eventPath(ev))}">${esc(U("eventDetails","Event details"))}</a>` : ''}
        ${
          live
            ? registerButton(ev, { size: 'sm' }) + (hasRegistration(ev) ? '' : notifyButton(ev))
            /* A dated city is announced already; what is still coming is the
               venue and the registration link. Say the accurate thing. */
            : `<span class="tag">${esc(
                ev.date
                  ? U("detailsSoon", "Details to come")
                  : U("announcementSoon", "Announcement soon")
              )}</span>${notifyButton(ev)}`
        }
      </p>
    </article>`;
  }).join('\n    ');

  return `<section class="section section--paper" id="cities">
  <div class="wrap">
    <div class="section__head">
      <p class="kicker kicker--dark">${esc(U("coastToCoast","Coast to coast"))}</p>
      <h2 class="h2">${esc(fill(C.citiesHeading, null))}</h2>
      <p class="muted muted--dark">${esc(fill(C.citiesIntro, null))}</p>
    </div>
    <div class="cities">
    ${cards}
    </div>
    ${hostDisclosure()}
  </div>
</section>`;
}

function faqSection() {
  return `<section class="section section--tight" id="faq">
  <div class="wrap">
    <div class="cols">
      <div class="cols__side">
        <p class="kicker">${num()} — ${esc(U("kPractical","Practicalities"))}</p>
        <h2 class="h2">${esc(C.faqHeading)}</h2>
      </div>
      <div class="cols__main">
        <div class="faq">
          ${C.faq
            .map(
              (f) => `<details class="faq__item">
            <summary>${esc(f.q)}</summary>
            <div class="faq__a"><p>${esc(f.a)}</p></div>
          </details>`
            )
            .join('\n          ')}
        </div>
      </div>
    </div>
  </div>
</section>`;
}

function ctaInner(ev) {
  return `
    <div>
      <h2 class="h2 cta__title">${esc(C.ctaHeading)}</h2>
      <p class="cta__body">${esc(C.ctaBody)}</p>
      ${ev && ev.registerNote && hasRegistration(ev) ? `<p class="cta__note">${esc(ev.registerNote)}</p>` : ''}
    </div>
    <div class="cta__action">
      ${ev ? registerButton(ev, { size: 'lg' }) : `<a class="btn btn--primary btn--lg" href="${attr(home())}#cities">${esc(C.chooseCity || 'Choose your city')}</a>`}
      ${ev && ev.date ? `<p class="cta__meta">${esc(fmtLong(ev.date))} · ${esc(ev.city ? ev.city + ', ' + ev.province : ev.regionLabel)}</p>` : ''}
    </div>
  `;
}

function ctaSection(ev) {
  return `<section class="cta" id="register">
  <div class="wrap cta__inner">${ctaInner(ev)}</div>
</section>`;
}

function footer() {
  const year = new Date().getFullYear();
  return `<footer class="foot">
  <div class="wrap foot__inner">
    <div class="foot__brand">
      <p class="foot__name">${esc(SITE.name)}</p>
      <p class="foot__tag">${esc(SITE.tagline)}</p>
    </div>
    <div class="foot__col">
      <p class="foot__h">${esc(U("series","Series"))}</p>
      <ul>
        ${EVENTS.map((ev) => {
          /* A city with a page gets a link. One without still says what is
             known about it — "Central Canada — to be announced" under a card
             that already names Toronto and the day reads like a different
             series. */
          const where = ev.city ? `${ev.city}, ${ev.province}` : ev.regionLabel;
          const when = ev.date ? fmtShort(ev.date) : ev.dateNote || U("tba","To be announced");
          return isLive(ev)
            ? `<li><a href="${attr(eventPath(ev))}">${esc(where)}</a></li>`
            : `<li><span class="muted">${esc(where)} — ${esc(when)}</span></li>`;
        }).join('\n        ')}
      </ul>
    </div>
    <div class="foot__col">
      <p class="foot__h">${esc(U("contact","Contact"))}</p>
      <ul>
        <li><a href="mailto:${attr(SITE.contactEmail)}">${esc(SITE.contactEmail)}</a></li>
        ${SITE.organizerUrl ? `<li><a href="${attr(SITE.organizerUrl)}" target="_blank" rel="noopener">${esc(SITE.organizerName)}</a></li>` : ''}
        <li><a href="/resources/members/sign-in">${esc(U("memberLibrary","Member library"))}</a></li>
        <li><a href="${attr(home())}#faq">${esc(C.faqHeading)}</a></li>
      </ul>
    </div>
  </div>
  <div class="wrap foot__legal">
    <p>© ${year} ${esc(SITE.organizerName)}. ${esc(C.footLegal)}</p>
  </div>
</footer>
<div class="lightbox" data-lightbox-overlay role="dialog" aria-modal="true" aria-label="${attr(U("lightboxLabel","Photo viewer"))}" hidden>
  <button class="lightbox__close" type="button" data-lightbox-close aria-label="${attr(U("lightboxClose","Close photo"))}">&times;</button>
  <button class="lightbox__nav lightbox__nav--prev" type="button" data-lightbox-prev aria-label="${attr(U("lightboxPrev","Previous photo"))}" hidden>&#8592;</button>
  <button class="lightbox__nav lightbox__nav--next" type="button" data-lightbox-next aria-label="${attr(U("lightboxNext","Next photo"))}" hidden>&#8594;</button>
  <figure class="lightbox__fig">
    <img alt="" data-lightbox-img>
    <figcaption data-lightbox-cap></figcaption>
  </figure>
</div>
<script src="/main.js" defer></script>
</body>
</html>`;
}

/* ------------------------------------------------------------------ pages */

/* ------------------------------------------- which Forum the hub leads with */
/* "Next event" has to mean next, not first in the list, or the front page keeps
   selling a date that has passed with a register button to match. A Forum is
   over once its own day is over WHERE IT IS HELD — hence the event's real end
   instant, offset and all, rather than a date compared in the builder's time
   zone. A dated city that has not opened registration is still the honest
   answer: the hero degrades to "Registration opening soon" with no details
   link. An undated city counts as still to come, so the series ends on "City to
   be announced" rather than on a Forum already held. */
const hasEnded = (ev) => !!ev.date && Date.parse(endISO(ev)) <= Date.now();
function nextIndex(list) {
  const i = list.findIndex((ev) => !hasEnded(ev));
  return i >= 0 ? i : Math.max(0, list.length - 1);
}

/* The hub is a static file, so the build can only answer that question as it
   stood at deploy time — and between deploys the answer goes stale. So the hub
   ships EVERY candidate: the hero panel, the essentials band and the closing
   call to action, once per event, with the build's own pick visible and the
   rest `hidden`. main.js re-picks on load from each slot's data-until and shows
   that one instead, so the page moves on the moment a Forum ends. Without
   JavaScript the build's pick stands, which is right until a Forum passes
   between deploys. Keep the three groups in step: main.js reads the order from
   the "next" group and applies that one key to all of them. */
const slotKey = (ev, i) => `${i}-${slugify(ev.slug || ev.city || ev.regionLabel || 'event')}`;
const slotAttrs = (ev, i, group, on) =>
  ` data-slot="${attr(group)}" data-ev="${attr(slotKey(ev, i))}"` +
  `${ev.date ? ` data-until="${attr(endISO(ev))}"` : ''}${on ? '' : ' hidden'}`;

function heroNext(ev) {
  return `
      <p class="hero__nextlabel">${esc(U("nextEvent","Next event"))}</p>
      <p class="hero__nextcity">${esc(ev.city || ev.regionLabel)}${ev.province ? `, ${esc(ev.province)}` : ''}</p>
      <p class="hero__nextdate">${esc(ev.date ? fmtLong(ev.date) : ev.dateNote || U("datesTba","Dates to be announced"))}</p>
      ${ev.venue && ev.venue.name ? `<p class="hero__nextvenue">${esc(ev.venue.name)}</p>` : ''}
      <div class="hero__actions">
        ${registerButton(ev)}
        ${isLive(ev) ? `<a class="btn btn--ghost" href="${attr(eventPath(ev))}">${esc(U("eventDetails","Event details"))}</a>` : ''}
      </div>
      ${ev.date ? countdown(ev) : ''}
    `;
}

function hubPage() {
  resetSections();
  setPageEvent(null);
  const active = nextIndex(EVENTS);
  const featured = EVENTS[active] || EVENTS[0];
  /* "Host it" came out: the request form now lives inside #cities, which is
     where the question arises, and one fewer nav item is one fewer decision. */
  const nav = [
    { href: '#about', label: U("navAbout","About") },
    { href: '#cities', label: U("navCities","Cities") },
    { href: '#themes', label: U("navTopics","Topics") },
    /* Venue and hotel are per-city and live on the event pages now, so the
       hub's program entry points at the shape of the day instead. */
    { href: '#programme', label: U("navDay","The day") },
    { href: '#faq', label: U("navFaq","FAQ") },
  ];

  const jsonld = {
    '@context': 'https://schema.org',
    '@graph': EVENTS.filter(isLive).map((ev) => eventJsonLd(ev)),
  };

  return (
    head({
      title: `${SITE.name} — ${SITE.tagline}`,
      description: fill(SITE.description, null),
      canonical: `${BASE}${home()}`,
      altPath: '/',
      jsonld,
    }) +
    navBar(nav, `<a class="btn btn--primary btn--sm nav__cta" href="#cities">${esc(C.navRegister || 'Register')}</a>`, '/') +
    `<main id="main">
<section class="hero${HERO_ART ? ' hero--art' : ''}">
  ${heroMedia()}
  <div class="wrap hero__inner">
    ${heroLead(`<p class="lockup__meta">${esc(C.heroMeta)}</p>`)}
    ${EVENTS.map((ev, i) => `<div class="hero__next"${slotAttrs(ev, i, 'next', i === active)}>${heroNext(ev)}</div>`).join('\n    ')}
  </div>
  ${scrollCue()}
</section>
<section class="band" aria-label="${attr(U("bandLabel","Event essentials"))}">
  <div class="wrap">
    ${EVENTS.map((ev, i) => factsStrip(ev, slotAttrs(ev, i, 'facts', i === active))).join('\n    ')}
  </div>
</section>
${aboutSection()}
${citiesSection(null)}
${themesSection(null)}
${audienceSection()}
${programmeSection(featured, { series: true })}
${faqSection()}
<section class="cta" id="register">
  ${EVENTS.map((ev, i) => `<div class="wrap cta__inner"${slotAttrs(ev, i, 'cta', i === active)}>${ctaInner(isLive(ev) ? ev : null)}</div>`).join('\n  ')}
</section>
</main>` +
    footer()
  );
}

function eventPage(ev) {
  resetSections();
  setPageEvent(ev);
  const nav = [
    { href: home(), label: U("navSeries","Series") },
    { href: '#intro', label: U("navAbout","About") },
    ...(hasOwnProgramme(ev) ? [] : [{ href: '#themes', label: U("navTopics","Topics") }]),
    { href: '#programme', label: U("programme","Program") },
    { href: '#venue', label: U("navVenue","Venue") },
    /* hotelSection() renders nothing until a hotel is named, so linking to
       #hotel unconditionally gave a city with no hotel yet a dead anchor. */
    ...(ev.hotel && ev.hotel.name ? [{ href: '#hotel', label: U("navHotel","Hotel") }] : []),
    { href: '#faq', label: U("navFaq","FAQ") },
  ];

  /* What Google and a pasted link show for this city. It was an English
     sentence built in code, so the French page advertised itself in English. */
  const desc = (C.eventDescription || '{name}: a free one-day symposium in {city} on {date} at {venue}. {tagline}.')
    .replace('{name}', SITE.name)
    .replace('{city}', `${ev.city}, ${ev.province}`)
    .replace('{date}', fmtLong(ev.date))
    .replace('{venue}', (ev.venue && ev.venue.name) || U("venueTba","Venue to be announced"))
    .replace('{tagline}', SITE.tagline);

  return (
    head({
      title: `${ev.city}, ${ev.province} · ${fmtShort(ev.date)} — ${SITE.name}`,
      description: desc,
      canonical: eventUrl(ev),
      altPath: `/${ev.slug}/`,
      ogImage: ogFor(ev),
      jsonld: eventJsonLd(ev),
    }) +
    navBar(nav, registerButton(ev, { size: 'sm' }).replace('btn--primary', 'btn--primary nav__cta'), `/${ev.slug}/`) +
    `<main id="main">
<section class="hero hero--event${HERO_ART ? ' hero--art' : ''}">
  ${heroMedia()}
  <div class="wrap hero__inner">
    ${heroLead(`<p class="lockup__meta">${esc(ev.city)}, ${esc(ev.provinceName || ev.province)} · ${esc(fmtLong(ev.date))}</p>`)}
    <div class="hero__next">
      <p class="hero__nextlabel">${esc(U("editionLabel","{region} edition").replace('{region}', ev.regionLabel))}</p>
      <p class="hero__nextcity">${esc(ev.city)}, ${esc(ev.province)}</p>
      <p class="hero__nextdate">${esc(fmtLong(ev.date))}</p>
      <p class="hero__nexttime">${esc(timeLine(ev))}</p>
      ${networkingLine(ev) ? `<p class="hero__nexttime hero__nextextra">${esc(networkingLine(ev))}</p>` : ''}
      <p class="hero__nextvenue">${esc((ev.venue && ev.venue.name) || U("venueTba","Venue to be announced"))}</p>
      <div class="hero__actions">
        ${registerButton(ev)}
        ${hasRegistration(ev) ? '' : notifyButton(ev, { size: '' })}
        <a class="btn btn--ghost" href="#programme">${esc(U("seeProgramme","See the program"))}</a>
      </div>
      ${countdown(ev)}
    </div>
  </div>
  ${scrollCue()}
</section>
${factsBand(ev)}
<section class="section" id="intro">
  <div class="wrap">
    <div class="cols">
      <div class="cols__side">
        <p class="kicker">${esc(ev.city)}</p>
        <h2 class="h2">${esc(U("editionHeading","The {region} edition").replace('{region}', ev.regionLabel))}</h2>
      </div>
      <div class="cols__main">
        <p class="lead">${esc(ev.blurb)}</p>
        <p>${esc(C.aboutLead)}</p>
        ${C.aboutBody.slice(0, 2).map((p) => `<p>${esc(p)}</p>`).join('\n        ')}
      </div>
    </div>
  </div>
</section>
${hasOwnProgramme(ev) ? '' : themesSection(ev)}
${audienceSection()}
${programmeSection(ev)}
${venueSection(ev)}
${hotelSection(ev)}
${faqSection()}
${citiesSection(ev)}
${ctaSection(ev)}
</main>` +
    footer()
  );
}

function countdown(ev) {
  return `<div class="countdown" data-countdown="${attr(startISO(ev))}" role="group"
      aria-label="${attr(U("countdownLabel","Time remaining until the {city} Forum").replace("{city}", ev.city || ev.regionLabel))}" hidden>
      <p class="countdown__unit"><span data-cd="days">–</span><small>${esc(U("days","days"))}</small></p>
      <p class="countdown__unit"><span data-cd="hours">–</span><small>${esc(U("hrs","hrs"))}</small></p>
      <p class="countdown__unit"><span data-cd="mins">–</span><small>${esc(U("mins","min"))}</small></p>
    </div>`;
}

function factsBand(ev) {
  return `<section class="band" aria-label="${attr(U("bandLabel","Event essentials"))}">
  <div class="wrap">
    ${factsStrip(ev)}
  </div>
</section>`;
}

function eventJsonLd(ev) {
  const v = ev.venue;
  return {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: eventTitle(ev),
    description: `${SITE.tagline}. ${ev.blurb}`,
    startDate: startISO(ev),
    endDate: endISO(ev),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    isAccessibleForFree: true,
    url: eventUrl(ev),
    /* Before the hotel is signed the city is the only true location; an empty
       streetAddress would be a worse answer to a search engine than none. */
    location: (v && v.name)
      ? {
          '@type': 'Place',
          name: v.name,
          address: {
            '@type': 'PostalAddress',
            streetAddress: v.street,
            addressLocality: v.city,
            addressRegion: v.region,
            postalCode: v.postalCode,
            addressCountry: 'CA',
          },
        }
      : {
          '@type': 'Place',
          name: `${ev.city}, ${ev.province}`,
          address: {
            '@type': 'PostalAddress',
            addressLocality: ev.city,
            addressRegion: ev.province,
            addressCountry: 'CA',
          },
        },
    organizer: { '@type': 'Organization', name: SITE.organizerName, url: SITE.organizerUrl },
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'CAD',
      availability: 'https://schema.org/InStock',
      url: ev.registerUrl || eventUrl(ev),
    },
  };
}

/* -------------------------------------------------------------- ICS files */

const icsStamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const BUILD_STAMP = icsStamp(new Date().toISOString());

/* RFC 5545 3.3.11: backslash, semicolon and comma must be escaped in a TEXT
   value and newlines written as \n. Unescaped commas make strict parsers
   truncate the value, so a delegate loses the street address. */
const icsText = (v) =>
  String(v == null ? '' : v)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|[\r\n]/g, '\\n');

function icsFor(ev) {
  // replace() rather than match(): match() returns null for an empty string and
  // "." skips newlines, which silently deleted them from the output.
  const fold = (line) => line.replace(/(.{73})/g, '$1\r\n ');
  const body = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ONGIA//CFAOC//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:cfaoc-${ev.slug}-${ev.date}@ongia.ca`,
    `DTSTAMP:${BUILD_STAMP}`,
    `DTSTART:${icsStamp(startISO(ev))}`,
    `DTEND:${icsStamp(endISO(ev))}`,
    fold(`SUMMARY:${icsText(eventTitle(ev))}`),
    fold(`DESCRIPTION:${icsText(`${SITE.tagline}. ${U("freeToAttend","Free to attend")}. ${U("icsDetails","Details")}: ${eventUrl(ev)}`)}`),
    fold(`LOCATION:${icsText(
      ((ev.venue && ev.venue.name)
        ? [ev.venue.name, venueLine(ev.venue)]
        : [ev.city, ev.province]
      )
        .filter(Boolean)
        .join(', ')
    )}`),
    `URL:${eventUrl(ev)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return body.join('\r\n') + '\r\n';
}

/* ------------------------------------------------------------------ write */

function rmrf(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}

function copyDir(from, to) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, entry.name);
    const d = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function write(rel, contents) {
  const dest = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, contents);
  console.log('  ·', rel, `(${(Buffer.byteLength(contents) / 1024).toFixed(1)} kB)`);
}

function notFoundPage() {
  return (
    (resetSections(), head({
      title: `Page not found — ${SITE.name}`,
      description: fill(SITE.description, null),
      canonical: `${BASE}${LANG.prefix}/404`,
      altPath: '/404',
    })) +
    navBar([{ href: home(), label: C.navHome || 'Home' }], `<a class="btn btn--primary btn--sm nav__cta" href="${attr(home())}#cities">${esc(C.navRegister || 'Register')}</a>`, '/') +
    `<main id="main">
<section class="hero hero--mini">
  <div class="hero__media">${fingerprint({ id: 'nf', rings: 34, seed: 404 })}</div>
  <div class="wrap hero__inner">
    <div class="lockup">
      <p class="lockup__eyebrow">404</p>
      <h1 class="lockup__title"><span>${esc(U("nfTitle1","Page not"))}</span><span>${esc(U("nfTitle2","found"))}</span></h1>
      <hr class="lockup__rule">
      <p class="lockup__tagline">${esc(U("notFound","That page has moved or never existed."))}</p>
      <p class="hero__actions"><a class="btn btn--primary" href="${attr(home())}">${esc(C.backToForum || 'Back to the Forum')}</a></p>
    </div>
  </div>
</section>
</main>` +
    footer()
  );
}

function thanksPage() {
  return (
    (resetSections(), head({
      title: `${C.hostThanksTitle} — ${SITE.name}`,
      description: C.hostThanksTitle,
      canonical: `${BASE}${LANG.prefix}/thanks/`,
      altPath: '/thanks/',
      noindex: true,
    })) +
    navBar([{ href: home(), label: C.navHome || 'Home' }], `<a class="btn btn--primary btn--sm nav__cta" href="${attr(home())}#cities">${esc(C.navRegister || 'Register')}</a>`, '/') +
    `<main id="main">
<section class="hero hero--mini">
  <div class="hero__media">${fingerprint({ id: 'tx', rings: 34, seed: 77 })}</div>
  <div class="wrap hero__inner">
    <div class="lockup">
      <p class="lockup__eyebrow">${esc(U("thankYou","Thank you"))}</p>
      <h1 class="lockup__title"><span>${esc(U("thxTitle1","Request"))}</span><span>${esc(U("thxTitle2","received"))}</span></h1>
      <hr class="lockup__rule">
      ${(C.hostThanksBody || []).map((t) => `<p class="lockup__tagline">${esc(t)}</p>`).join('\n      ')}
      <p class="hero__actions"><a class="btn btn--primary" href="${attr(home())}">${esc(C.backToForum || 'Back to the Forum')}</a></p>
    </div>
  </div>
</section>
</main>` +
    footer()
  );
}

function build() {
  setLang('en');
  console.log(`\nBuilding ${SITE.name}`);
  console.log(HERO_ART ? `  hero artwork: ${HERO_ART}` : '  hero artwork: none found — using the vector whorl');

  rmrf(OUT);
  fs.mkdirSync(OUT, { recursive: true });
  copyDir(SRC_STATIC, OUT);

  if (HERO_ART) {
    const css = path.join(OUT, 'styles.css');
    fs.appendFileSync(
      css,
      `\n/* generated at build time from the detected hero artwork */\n` +
        `.hero__lead { --hero-art: url("${HERO_ART}"); }\n`
    );
  }

  const sitemap = [];

  for (const lang of LANGS) {
    setLang(lang.code);
    const dir = lang.prefix.replace(/^\//, '');           // '' for English, 'fr' for French
    const at = (rel) => (dir ? `${dir}/${rel}` : rel);
    console.log(`\n  [${lang.short}] ${lang.label}`);

    write(at('index.html'), hubPage());

    const live = EVENTS.filter(isLive);

    /* Copying an event block and forgetting to change the slug is the documented
       way to add a city, and it silently overwrote the previous city's page. */
    const slugs = live.map((e) => e.slug);
    const dupes = [...new Set(slugs.filter((x, i) => slugs.indexOf(x) !== i))];
    if (dupes.length) throw new Error(`Duplicate event slug(s): ${dupes.join(', ')}`);
    const bad = slugs.filter((x) => !/^[a-z0-9-]+$/.test(x));
    if (bad.length) throw new Error(`Slugs must be lowercase letters, digits and hyphens: ${bad.join(', ')}`);

    for (const ev of live) {
      write(at(`${ev.slug}/index.html`), eventPage(ev));
      if (ev.date) write(at(`${ev.slug}/${ev.slug}.ics`), icsFor(ev));
    }

    write(at('thanks/index.html'), thanksPage());
    if (!dir) write('404.html', notFoundPage());        // Netlify serves one 404
    else write(at('404.html'), notFoundPage());

    sitemap.push(...['/', ...live.map((e) => `/${e.slug}/`)].map((u) => lang.prefix + u));
  }

  setLang('en');
  write(
    'sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemap.map((u) => `  <url><loc>${esc(BASE + u)}</loc><changefreq>weekly</changefreq></url>`).join('\n')}
</urlset>
`
  );

  write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${BASE}/sitemap.xml\n`);

  console.log(`\nDone — ${LANGS.length} language(s) in ./dist\n`);
}

build();

/* --------------------------------------------------------- optional serve */

if (process.argv.includes('--serve')) {
  const http = require('http');
  const types = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.webp': 'image/webp', '.ics': 'text/calendar', '.xml': 'application/xml',
    '.txt': 'text/plain; charset=utf-8', '.json': 'application/json',
  };
  const port = 8080;
  http
    .createServer((req, res) => {
      let rel = decodeURIComponent(req.url.split('?')[0]);
      if (rel.endsWith('/')) rel += 'index.html';
      let file = path.join(OUT, rel);
      if (!file.startsWith(OUT)) { res.writeHead(403).end(); return; }
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(OUT, '404.html');
      const code = file.endsWith('404.html') && rel !== '/404.html' ? 404 : 200;
      res.writeHead(code, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    })
    .listen(port, () => console.log(`Serving ./dist on http://localhost:${port}\n`));
}
