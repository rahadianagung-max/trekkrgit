/* Trekkr SEO — fungsi terpisah (tidak menyentuh API utama).
   - GET /sitemap.xml            → ?type=sitemap : halaman publik + semua passport pemain.
   - GET /player/<slug>          → ?type=player  : player/index.html yang sama, plus
     <title>, description, canonical, Open Graph & JSON-LD per pemain, supaya Google
     dan preview link WhatsApp langsung melihat nama + ELO tanpa menjalankan JS.
   Data dibaca lewat endpoint publik yang sudah ada (/api/players/:name,
   /api/elo/leaderboard). Bila gagal/lambat, halaman tetap disajikan apa adanya. */
const fs = require("fs");
const path = require("path");

const SITE = "https://trekkr.online";
const STATIC_PAGES = [
  ["/", "daily", "1.0"],
  ["/rankings", "daily", "0.9"],
  ["/playrank", "weekly", "0.8"],
  ["/how-trekkr-works", "monthly", "0.8"],
  ["/venues", "weekly", "0.7"],
  ["/tournament", "weekly", "0.7"],
  ["/sessions", "daily", "0.6"],
  ["/quick", "monthly", "0.6"],
  ["/app", "monthly", "0.6"],
  ["/join", "monthly", "0.5"],
  ["/about", "monthly", "0.5"],
  ["/market", "monthly", "0.4"],
  ["/biz", "monthly", "0.5"],
  ["/privacy", "yearly", "0.2"],
];

// Ambang tier sama dengan trekkr-api.js getTierName.
function tierOf(elo) {
  if (elo >= 3000) return "Platinum";
  if (elo >= 2500) return "Gold";
  if (elo >= 2100) return "Silver";
  if (elo >= 1800) return "Upper Bronze";
  if (elo >= 1500) return "Bronze";
  if (elo >= 1200) return "Lower Bronze";
  if (elo >= 900) return "Upper Beginner";
  return "Beginner";
}
const slugOf = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isWalkover = (n) => /^(walk\s*over|wo|bye|tbd|-)$/i.test(String(n || "").trim());

// Di produksi pakai API domain sendiri; di preview (yang dilindungi Vercel
// Authentication sehingga fetch ke dirinya sendiri ditolak) pakai API produksi.
function apiBase(req) {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").toLowerCase();
  return (host === "trekkr.online" || host === "www.trekkr.online" ? "https://" + host : SITE) + "/api";
}
async function fetchJSON(url, ms) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { accept: "application/json" } });
    return { status: r.status, data: r.ok ? await r.json() : null };
  } catch (e) { return { status: 0, data: null }; } finally { clearTimeout(t); }
}
async function getJSON(url, ms) { return (await fetchJSON(url, ms)).data; }

let SHELL = null;
function playerShell() {
  if (SHELL) return SHELL;
  const candidates = [path.join(process.cwd(), "player", "index.html"), path.join(__dirname, "..", "player", "index.html")];
  for (const f of candidates) { try { SHELL = fs.readFileSync(f, "utf8"); return SHELL; } catch (e) { /* next */ } }
  return null;
}

async function sitemap(req, res) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = STATIC_PAGES.map(([p, f, pr]) => `<url><loc>${SITE}${p === "/" ? "/" : p}</loc><lastmod>${today}</lastmod><changefreq>${f}</changefreq><priority>${pr}</priority></url>`);
  const lb = await getJSON(apiBase(req) + "/elo/leaderboard?limit=10000", 20000);
  const seen = new Set();
  ((lb && lb.leaderboard) || []).forEach((p) => {
    const s = slugOf(p.name);
    if (!s || seen.has(s) || isWalkover(p.name)) return;
    seen.add(s);
    urls.push(`<url><loc>${SITE}/player/${s}</loc><changefreq>weekly</changefreq><priority>${p.totalMatches >= 5 ? "0.6" : "0.4"}</priority></url>`);
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  // Tanpa data pemain (API gagal) → cache pendek supaya cepat pulih.
  res.setHeader("Cache-Control", seen.size ? "public, s-maxage=21600, stale-while-revalidate=86400" : "public, s-maxage=300");
  res.end(xml);
}

function playerHead(d, slug) {
  const p = d.player || {};
  const st = d.stats || {};
  const name = p.name || slug;
  const url = `${SITE}/player/${slugOf(name) || slug}`;
  const rated = !st.unrated && st.currentElo;
  const elo = rated ? Number(st.currentElo) : null;
  const tier = rated ? tierOf(elo) : "";
  const title = rated ? `${name} — Padel ELO ${elo} (${tier}) | Trekkr` : `${name} — Padel Player Passport | Trekkr`;
  const bits = [];
  if (rated) bits.push(`ELO ${elo} · ${tier}`);
  if (st.totalMatches) bits.push(`${st.totalMatches} rated matches · ${st.totalW || 0}W ${st.totalL || 0}L (${st.winRate || 0}% win rate)`);
  if (p.region) bits.push(p.region);
  if (p.clubs) bits.push(String(p.clubs).split(",")[0].trim());
  const desc = `${name}'s padel rating on Trekkr: ${bits.join(" · ") || "player passport"}. Match history, ELO trend and partners — Indonesia padel rankings.`;
  const img = /^https:\/\//.test(p.photoUrl || "") ? p.photoUrl : `${SITE}/og-image.png`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    url,
    name: title,
    mainEntity: {
      "@type": "Person",
      name,
      url,
      ...(img !== `${SITE}/og-image.png` ? { image: img } : {}),
      ...(p.region ? { homeLocation: { "@type": "Place", name: p.region } } : {}),
      knowsAbout: "Padel",
      ...(rated ? { description: `Trekkr padel ELO ${elo} (${tier})` } : {}),
    },
    isPartOf: { "@type": "WebSite", name: "Trekkr", url: SITE + "/" },
  };
  const tags = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}"/>`,
    `<link rel="canonical" href="${esc(url)}"/>`,
    `<meta property="og:type" content="profile"/>`,
    `<meta property="og:site_name" content="Trekkr"/>`,
    `<meta property="og:title" content="${esc(title)}"/>`,
    `<meta property="og:description" content="${esc(desc)}"/>`,
    `<meta property="og:url" content="${esc(url)}"/>`,
    `<meta property="og:image" content="${esc(img)}"/>`,
    `<meta name="twitter:card" content="${img.endsWith("/og-image.png") ? "summary_large_image" : "summary"}"/>`,
    `<meta name="twitter:title" content="${esc(title)}"/>`,
    `<meta name="twitter:description" content="${esc(desc)}"/>`,
    `<meta name="twitter:image" content="${esc(img)}"/>`,
    `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`,
  ].join("\n");
  const noscript = `<noscript><div style="padding:24px;font-family:sans-serif"><h1>${esc(name)}</h1><p>${esc(bits.join(" · "))}</p><p><a href="/rankings">Trekkr padel rankings</a></p></div></noscript>`;
  return { tags, noscript };
}

async function player(req, res, slug) {
  const shell = playerShell();
  if (!shell) { res.statusCode = 302; res.setHeader("Location", "/player/index.html"); return res.end(); }
  let html = shell;
  const r = slug ? await fetchJSON(apiBase(req) + "/players/" + encodeURIComponent(slug), 3500) : { status: 404, data: null };
  const d = r.data;
  if (d && d.player) {
    const { tags, noscript } = playerHead(d, slug);
    html = html.replace(/<meta name="description"[^>]*>\n?/, "").replace(/<title>[^<]*<\/title>/, tags).replace(/<body([^>]*)>/, `<body$1>\n${noscript}`);
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=600, stale-while-revalidate=86400");
  } else {
    // Pemain tak ditemukan (404) → noindex. API lambat/error → halaman apa adanya
    // (JS tetap memuat data), tanpa noindex supaya gangguan sesaat tak mencabut indeks.
    if (r.status === 404) html = html.replace(/<title>[^<]*<\/title>/, '$&\n<meta name="robots" content="noindex"/>');
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=60");
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(html);
}

module.exports = async (req, res) => {
  let q = {};
  try { q = Object.fromEntries(new URL(req.url, "https://x").searchParams); } catch (e) { /* empty */ }
  try {
    if (q.type === "sitemap") return await sitemap(req, res);
    return await player(req, res, String(q.slug || "").split("/")[0]);
  } catch (e) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "text/plain");
    res.end("error");
  }
};
