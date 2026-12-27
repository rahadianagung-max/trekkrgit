const { google } = require("googleapis");

function getAuth() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  let key = process.env.GOOGLE_PRIVATE_KEY || "";
  
  // Menghapus tanda kutip ganda di awal/akhir jika Vercel menambahkannya
  key = key.replace(/^"|"$/g, '');
  // Memaksa format baris baru (enter) menjadi benar
  key = key.replace(/\\n/g, "\n");

  return new google.auth.JWT(email, null, key, [
    "https://www.googleapis.com/auth/spreadsheets",
  ]);
}

function getSheets() {
  // Switch: when Supabase env vars are present, route all "Sheets" access to
  // Supabase via the drop-in in ./_supasheets. Otherwise keep using Google
  // Sheets exactly as before (safe on/off switch — nothing changes until set).
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
    return guardInitialRows(require("./_supasheets").makeSupabaseSheets());
  }
  return guardInitialRows(google.sheets({ version: "v4", auth: getAuth() }));
}
// An "INITIAL" ELO_Log row seeds a NEW player's starting rating. Several flows
// decide "new" by looking at the Players tab only, but many rated players have
// ELO history without a Players row, so those flows re-seeded them and reset a
// real rating (e.g. 1523 back to 1200). Guard every ELO_Log append in one place:
// drop INITIAL rows for names that already have rated (non-INITIAL) history.
// Deliberate re-levels use CURATION rows and are not affected.
function guardInitialRows(s) {
  try {
    const v = s && s.spreadsheets && s.spreadsheets.values;
    if (!v || v.__initGuard) return s;
    const origAppend = v.append.bind(v), origGet = v.get.bind(v);
    v.append = async (req) => {
      const range = String((req && req.range) || "");
      const vals = req && req.requestBody && req.requestBody.values;
      if (!range.startsWith(TABS.elo_log + "!") || !Array.isArray(vals) || !vals.some((r) => r && r[0] === "INITIAL")) return origAppend(req);
      const er = await origGet({ spreadsheetId: req.spreadsheetId, range: `${TABS.elo_log}!A2:B` });
      const rated = new Set();
      for (const r of (er.data.values || [])) if (r[1] && r[0] !== "INITIAL") rated.add(normName(r[1]));
      const keep = vals.filter((r) => !(r && r[0] === "INITIAL" && rated.has(normName(r[1]))));
      if (keep.length !== vals.length) console.warn("[elo] skipped INITIAL for already-rated:", vals.filter((r) => !keep.includes(r)).map((r) => r[1]).join(", "));
      if (!keep.length) return { data: {} };
      return origAppend({ ...req, requestBody: { ...req.requestBody, values: keep } });
    };
    v.__initGuard = true;
  } catch (e) { /* fall back to the unguarded client */ }
  return s;
}

// Drive auth (adds drive scope) + image upload for registration photos / payment proofs.
function getDriveAuth() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  let key = (process.env.GOOGLE_PRIVATE_KEY || "").replace(/^"|"$/g, "").replace(/\\n/g, "\n");
  return new google.auth.JWT(email, null, key, [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive",
  ]);
}
function getDrive() { return google.drive({ version: "v3", auth: getDriveAuth() }); }
async function driveUploadImage(dataUrl, filename, folderId) {
  if (!dataUrl) return "";
  const m = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/.exec(String(dataUrl));
  if (!m) return "";
  const { Readable } = require("stream");
  const mime = m[1], buf = Buffer.from(m[2], "base64");
  const drive = getDrive();
  const res = await drive.files.create({
    requestBody: { name: filename, ...(folderId ? { parents: [folderId] } : {}) },
    media: { mimeType: mime, body: Readable.from(buf) },
    fields: "id",
    supportsAllDrives: true,
  });
  const id = res.data.id;
  try { await drive.permissions.create({ fileId: id, requestBody: { role: "reader", type: "anyone" }, supportsAllDrives: true }); } catch (e) {}
  return `https://drive.google.com/uc?export=view&id=${id}`;
}

// imgbb serves images from the host `i.ibb.co`, but that host is DNS-blocked on
// some Indonesian ISPs, so stored image URLs fail to load for those players.
// The mirror host `i.ibb.co.com` resolves fine, so rewrite the bare `i.ibb.co`
// host to `i.ibb.co.com`. Idempotent: an already-`.co.com` URL is left as-is.
function ibbHostFix(url) {
  return String(url || "").replace(/^(https?:\/\/)i\.ibb\.co\//i, "$1i.ibb.co.com/");
}

// Upload a base64 image to imgbb (https://api.imgbb.com). No service account,
// no OAuth, no storage quota — just an API key. Returns a public image URL.
async function imgbbUploadImage(dataUrl, filename) {
  const key = String(process.env.IMGBB_API_KEY || "").trim();
  if (!key || !dataUrl) return "";
  const m = /^data:image\/[\w.+-]+;base64,([\s\S]+)$/.exec(String(dataUrl));
  const b64 = m ? m[1] : String(dataUrl); // accept a raw base64 string too
  const params = new URLSearchParams();
  params.append("image", b64);
  if (filename) params.append("name", String(filename).replace(/\.[^.]+$/, ""));
  const resp = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
  const json = await resp.json().catch(() => null);
  if (!resp.ok || !json || !json.success) {
    throw new Error((json && json.error && json.error.message) || `imgbb upload failed (HTTP ${resp.status})`);
  }
  return ibbHostFix((json.data && (json.data.url || json.data.display_url)) || "");
}

// Upload a base64 image data URL to Supabase Storage (sama seperti
// turnamenpadel.com: bucket publik "uploads" di project Supabase yang sama).
// Service key via Storage REST API (tanpa SDK). Bucket dibuat otomatis kalau
// belum ada. Returns the public URL (served with CORS, so canvas can export it).
async function supabaseUploadImage(dataUrl, filename) {
  const base = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!base || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_KEY not set");
  const m = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/.exec(String(dataUrl || ""));
  if (!m) throw new Error("invalid image data");
  const mime = m[1], buf = Buffer.from(m[2], "base64");
  const ext = (mime.split("/")[1] || "jpg").replace("jpeg", "jpg").replace("+xml", "");
  const bucket = process.env.SUPABASE_BUCKET || "uploads";
  const safe = String(filename || "img").replace(/\.[a-z0-9]+$/i, "").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 60) || "img";
  const objectPath = `trekkr/${safe}_${Date.now()}.${ext}`;
  const hdr = { Authorization: `Bearer ${key}`, apikey: key };
  const put = () => fetch(`${base}/storage/v1/object/${bucket}/${objectPath}`, {
    method: "POST", headers: { ...hdr, "Content-Type": mime, "x-upsert": "true", "cache-control": "31536000" }, body: buf,
  });
  let res = await put();
  if (res.status === 400 || res.status === 404) {
    // Bucket kemungkinan belum ada → buat bucket publik, lalu coba sekali lagi.
    await fetch(`${base}/storage/v1/bucket`, { method: "POST", headers: { ...hdr, "Content-Type": "application/json" },
      body: JSON.stringify({ id: bucket, name: bucket, public: true, file_size_limit: 15728640 }) }).catch(() => {});
    res = await put();
  }
  if (!res.ok) { const t = await res.text().catch(() => ""); throw new Error(`supabase storage ${res.status}: ${t.slice(0, 200)}`); }
  return `${base}/storage/v1/object/public/${bucket}/${objectPath}`;
}

// Unified image upload: Supabase Storage first (retried for transient errors).
// imgbb is no longer used for new uploads — it (then Google Drive) is only an
// emergency fallback while Supabase is unreachable. folderId is Drive-only.
async function uploadImage(dataUrl, filename, folderId) {
  if (!dataUrl) return "";
  let lastErr;
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
    for (let i = 0; i < 3; i++) {
      try { return await supabaseUploadImage(dataUrl, filename); }
      catch (e) { lastErr = e; if (i < 2) await new Promise((r) => setTimeout(r, 300 * (i + 1))); }
    }
    console.warn("supabase upload failed, falling back:", lastErr && lastErr.message);
  }
  try {
    if (String(process.env.IMGBB_API_KEY || "").trim()) return await imgbbUploadImage(dataUrl, filename);
    return await driveUploadImage(dataUrl, filename, folderId);
  } catch (e) { throw lastErr || e; }
}

const SHEET_ID = process.env.GOOGLE_SHEET_ID;

const TABS = {
  players: "Players",
  sessions: "Sessions",
  elo_log: "ELO_Log",
  venues: "Venues",
  admins: "Admins",
  claims: "Claims",
  playrank_active: "PlayRank_Active",
  tracked_events: "Tracked_Events",
  tournament_leads: "Tournament_Leads",
  competitions: "Competitions",
  league_series: "League_Series",
  t_events: "Tournament_Events",
  t_tournaments: "Tournaments",
  t_entrants: "Tournament_Entrants",
  t_groups: "Tournament_Groups",
  t_matches: "Tournament_Matches",
  t_form: "Form_Responses",
  reg_forms: "RegForms",
  registrations: "Registrations",
  edit_requests: "Edit_Requests",
  venue_leads: "Venue_Leads",
  player_auth: "Player_Auth",
  schedule: "Schedule",              // Wave 1: hand-maintained session/series/championship calendar
  session_bookings: "Session_Bookings", // per-player venue-session bookings (waiting list → confirmed)
};

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Key",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Content-Type": "application/json",
};

function respond(statusCode, data, extraHeaders) {
  return {
    statusCode,
    headers: extraHeaders ? { ...headers, ...extraHeaders } : headers,
    body: JSON.stringify(data)
  };
}

// Attach a shared-CDN cache header to a 200 response without touching its body,
// so Vercel's edge serves repeat public reads instantly and revalidates in the
// background (stale-while-revalidate). Non-mutating; leaves errors untouched.
function withCdnCache(resp, sMaxAge, swr) {
  if (!resp || resp.statusCode !== 200) return resp;
  return {
    ...resp,
    headers: { ...(resp.headers || {}), "Cache-Control": `public, s-maxage=${sMaxAge}, stale-while-revalidate=${swr == null ? sMaxAge : swr}` },
  };
}

// ==============================================================
// PLAYER ACCOUNTS / AUTH (registration, set-password, login, session token)
// ==============================================================
const crypto = require("crypto");

// Player_Auth columns (A..K)
const PLAYER_AUTH_HEADER = ["Email", "Player_Name", "Password_Hash", "Salt", "Status", "Token", "Token_Exp", "Token_Type", "Is_Claim", "Created_At", "Last_Login"];
// Status: pending_set (email sent, no password yet) | pending_claim (password set, awaiting admin) | active | rejected

async function ensurePlayerAuthTab(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const existing = (meta.data.sheets || []).map((s) => s.properties.title);
  if (existing.includes(TABS.player_auth)) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: TABS.player_auth } } }] },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.player_auth}!A1`, valueInputOption: "RAW",
    requestBody: { values: [PLAYER_AUTH_HEADER] },
  });
}

function normEmail(e) { return String(e || "").trim().toLowerCase(); }
function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || "")); }

// scrypt password hashing (built-in crypto, no dependency)
function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return { salt, hash };
}
function verifyPassword(password, saltHex, hashHex) {
  if (!saltHex || !hashHex) return false;
  // Derive the scrypt key length from the STORED hash so a hash written by another
  // app sharing the Admins table (mis. TurnamenPadel pakai keylen 32, app ini 64)
  // still verifies. Accept only the known lengths.
  const b = Buffer.from(hashHex, "hex");
  if (b.length !== 32 && b.length !== 64) return false;
  const a = crypto.scryptSync(String(password), saltHex, b.length);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Admin password storage: self-describing "scrypt$<salt>$<hash>". pwVerify accepts
// that format and, for backward compatibility, a legacy plaintext value.
function pwStore(password) { const { salt, hash } = hashPassword(password); return `scrypt$${salt}$${hash}`; }
function pwVerify(password, stored) {
  const s = String(stored || "");
  if (s.indexOf("scrypt$") === 0) {
    const p = s.split("$"); // ["scrypt", salt, hash]
    return p.length === 3 && verifyPassword(password, p[1], p[2]);
  }
  return s !== "" && s === String(password); // legacy plaintext
}

// Single-use email tokens (set-password / reset): store only the hash in the sheet.
function makeToken() { return crypto.randomBytes(32).toString("hex"); }
function hashToken(t) { return crypto.createHash("sha256").update(String(t)).digest("hex"); }

// HMAC-signed session token: base64url(payloadJSON).hmac
function authSecret() { return process.env.AUTH_SECRET || ""; }
function signSession(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", authSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifySession(token) {
  if (!token || !authSecret()) return null;
  const parts = String(token).split(".");
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac("sha256", authSecret()).update(parts[0]).digest("base64url");
  const a = Buffer.from(parts[1]), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); } catch (e) { return null; }
  if (!payload || (payload.exp && Date.now() > payload.exp)) return null;
  return payload;
}

function appBaseUrl() { return (process.env.APP_BASE_URL || "https://trekkr.online").replace(/\/+$/, ""); }

// Send a transactional email via Brevo (https://api.brevo.com). Uses global fetch.
async function sendBrevoEmail(to, subject, htmlContent) {
  const key = String(process.env.BREVO_API_KEY || "").trim();
  const sender = String(process.env.BREVO_SENDER_EMAIL || "").trim();
  if (!key || !sender) throw new Error("Email service not configured (BREVO_API_KEY / BREVO_SENDER_EMAIL)");
  const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": key, "Content-Type": "application/json", "accept": "application/json" },
    body: JSON.stringify({
      sender: { email: sender, name: process.env.BREVO_SENDER_NAME || "Trekkr" },
      to: [{ email: to }],
      subject,
      htmlContent,
    }),
  });
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try { const j = await resp.json(); if (j && j.message) msg = j.message; } catch (e) {}
    throw new Error(`Email send failed: ${msg}`);
  }
  return true;
}

// Internal alert to the site owner. Best-effort: never breaks the request flow.
// Sends to every channel that is configured (Telegram and/or email).
function ownerEmail() { return String(process.env.NOTIFY_EMAIL || "rahadianagung@gmail.com").trim(); }
function escHtml(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
function htmlToText(html) {
  return String(html || "")
    .replace(/<\s*br\s*\/?>/gi, "\n").replace(/<\/(p|h1|h2|h3|div)>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n").trim();
}
// Telegram push via Bot API. Needs TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID.
async function sendTelegram(text) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(process.env.TELEGRAM_CHAT_ID || "").trim();
  if (!token || !chatId) return false;
  const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 3900), disable_web_page_preview: true }),
  });
  if (!resp.ok) { let m = `HTTP ${resp.status}`; try { const j = await resp.json(); if (j && j.description) m = j.description; } catch (e) {} throw new Error(m); }
  return true;
}
async function notifyOwner(subject, html) {
  // Telegram (preferred) — only when configured.
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
    try { await sendTelegram(subject + "\n\n" + htmlToText(html)); } catch (e) { console.error("notify telegram failed:", e && e.message); }
  }
  // Email — only when configured.
  if (process.env.BREVO_API_KEY && process.env.BREVO_SENDER_EMAIL) {
    try { await sendBrevoEmail(ownerEmail(), subject, html); } catch (e) { console.error("notify email failed:", e && e.message); }
  }
}

// ==============================================================
// TRANSACTIONAL EMAIL DESIGN SYSTEM
// One branded, table-based, inline-styled HTML shell so every player-facing
// email (welcome/onboarding, set password, password reset, claim approved)
// looks consistent and professional across Gmail / Outlook / Apple Mail.
// The same look is mirrored in docs/email-templates/*.html for the Supabase
// (GoTrue) dashboard templates the app's signup/reset actually use.
// ==============================================================
const EMAIL_FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

// Bulletproof-ish CTA button.
function emailButton(label, url) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 4px">`
    + `<tr><td align="center" bgcolor="#FF6A00" style="border-radius:10px;background:#FF6A00">`
    + `<a href="${url}" target="_blank" style="display:inline-block;padding:14px 30px;font-family:${EMAIL_FONT};font-size:15px;font-weight:700;line-height:1;color:#FFFFFF;text-decoration:none;border-radius:10px">${label}</a>`
    + `</td></tr></table>`;
}

// Wrap body content in the branded shell. `preheader` is the inbox preview line.
function emailShell(contentHtml, preheader) {
  const pre = escHtml(preheader || "");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>`
    + `<body style="margin:0;padding:0;background:#F5F5F7">`
    + `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#F5F5F7">${pre}</div>`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F5F5F7">`
    + `<tr><td align="center" style="padding:28px 14px">`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E4E4E7">`
    // header
    + `<tr><td style="background-color:#FF6A00;background-image:linear-gradient(135deg,#FF6A00,#FF9A3D);padding:22px 32px">`
    + `<span style="font-family:${EMAIL_FONT};font-size:22px;font-weight:800;letter-spacing:1px;color:#FFFFFF;vertical-align:middle">TREKKR</span>`
    + `<span style="font-family:${EMAIL_FONT};font-size:12px;font-weight:600;color:rgba(255,255,255,.9);vertical-align:middle">&nbsp;&nbsp;Padel Rankings · Indonesia</span>`
    + `</td></tr>`
    // body
    + `<tr><td style="padding:32px 32px 28px">${contentHtml}</td></tr>`
    // footer
    + `<tr><td style="padding:20px 32px;border-top:1px solid #E4E4E7;background:#FAFAFA">`
    + `<p style="margin:0 0 6px;font-family:${EMAIL_FONT};font-size:13px;font-weight:700;color:#0D0D0D">Trekkr — ELO rankings for padel in Indonesia</p>`
    + `<p style="margin:0;font-family:${EMAIL_FONT};font-size:12px;color:#9A9AA2">`
    + `<a href="https://trekkr.online" target="_blank" style="color:#9A9AA2;text-decoration:none">trekkr.online</a> &nbsp;·&nbsp; `
    + `<a href="https://trekkr.online/rankings" target="_blank" style="color:#9A9AA2;text-decoration:none">Rankings</a> &nbsp;·&nbsp; `
    + `<a href="https://trekkr.online/how-trekkr-works" target="_blank" style="color:#9A9AA2;text-decoration:none">How it works</a></p>`
    + `<p style="margin:10px 0 0;font-family:${EMAIL_FONT};font-size:11px;color:#C4C4CC">You're receiving this because this email was used to register on Trekkr. If that wasn't you, you can safely ignore this message.</p>`
    + `</td></tr>`
    + `</table></td></tr></table></body></html>`;
}

// Small helpers for consistent body typography.
function emH(text) { return `<h1 style="margin:0 0 14px;font-family:${EMAIL_FONT};font-size:22px;line-height:1.25;font-weight:800;color:#0D0D0D">${text}</h1>`; }
function emP(html, mute) { return `<p style="margin:0 0 14px;font-family:${EMAIL_FONT};font-size:15px;line-height:1.6;color:${mute ? "#52525B" : "#27272A"}">${html}</p>`; }
function emSmall(html) { return `<p style="margin:16px 0 0;font-family:${EMAIL_FONT};font-size:12px;line-height:1.55;color:#9A9AA2">${html}</p>`; }
function emLinkFallback(url) {
  return `<p style="margin:14px 0 0;font-family:${EMAIL_FONT};font-size:12px;line-height:1.5;color:#9A9AA2">Button not working? Copy &amp; paste this link:<br><a href="${url}" target="_blank" style="color:#FF6A00;word-break:break-all">${url}</a></p>`;
}
// Info card explaining ELO — reused by the onboarding email.
function emEloCard() {
  const row = (label, val) => `<tr>`
    + `<td style="padding:6px 0;font-family:${EMAIL_FONT};font-size:13px;color:#52525B">${label}</td>`
    + `<td align="right" style="padding:6px 0;font-family:${EMAIL_FONT};font-size:13px;font-weight:700;color:#0D0D0D">${val}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 18px;background:#F5F5F7;border:1px solid #E4E4E7;border-radius:12px">`
    + `<tr><td style="padding:16px 18px">`
    + `<p style="margin:0 0 10px;font-family:${EMAIL_FONT};font-size:14px;font-weight:800;color:#0D0D0D">What is ELO?</p>`
    + `<p style="margin:0 0 12px;font-family:${EMAIL_FONT};font-size:13px;line-height:1.55;color:#52525B">ELO is a single number that represents your real padel skill. Everyone starts around <b>1350</b>. Win and it goes up; lose and it dips — and the size of the change depends on who you played. Beating stronger opponents earns you more.</p>`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px dashed #D4D4D8;padding-top:6px">`
    + row("Beat a stronger pair", "ELO rises faster ▲")
    + row("Lose to a weaker pair", "ELO drops more ▼")
    + row("Your first ~5 sessions", "Calibration (Provisional)")
    + `</table>`
    + `</td></tr></table>`;
}
// Tier ladder chips — reused by the onboarding email.
function emTierLadder() {
  const tiers = [
    ["Beginner", "#9A9AA2"], ["Upper Beginner", "#9A9AA2"], ["Lower Bronze", "#B87333"],
    ["Bronze", "#B87333"], ["Upper Bronze", "#B87333"], ["Silver", "#8E8E93"],
    ["Gold", "#D4A017"], ["Platinum", "#5B7FA6"],
  ];
  const chips = tiers.map(([t, c]) =>
    `<span style="display:inline-block;margin:0 6px 8px 0;padding:5px 11px;border-radius:999px;background:#F5F5F7;border:1px solid #E4E4E7;font-family:${EMAIL_FONT};font-size:12px;font-weight:700;color:${c}">${t}</span>`
  ).join("");
  return `<p style="margin:0 0 8px;font-family:${EMAIL_FONT};font-size:14px;font-weight:800;color:#0D0D0D">Your tier grows with your ELO</p>`
    + `<div style="margin:0 0 18px">${chips}</div>`;
}

// ── Email templates (return full HTML for sendBrevoEmail) ──

// Onboarding / welcome + set-password (legacy Google-Sheet flow).
function tplWelcomeSetPassword(playerName, link) {
  const name = escHtml(playerName);
  const c = emH(`Welcome to Trekkr, ${name} 🎾`)
    + emP(`Trekkr is Indonesia's padel <b>ELO rating &amp; rankings</b> platform. Play ranked sessions at partner venues, and every result updates your rating and national ranking automatically — so your progress is real, tracked, and comparable across the country.`)
    + emP(`First, set a password to activate your player passport:`)
    + emButtonBlock("Set my password", link)
    + emEloCard()
    + emTierLadder()
    + emP(`<b>How to raise your ELO:</b> play more ranked sessions, partner up, and win — especially against pairs rated above you. Consistency matters more than any single match.`, true)
    + emSmall(`This link is valid for 24 hours. If you didn't sign up for Trekkr, you can ignore this email.`)
    + emLinkFallback(link);
  return emailShell(c, `Set your password and activate your Trekkr passport — plus how ELO works.`);
}

// Password reset (Brevo-driven fallback / non-Supabase flows).
function tplPasswordReset(playerName, link) {
  const name = escHtml(playerName || "there");
  const c = emH(`Reset your password`)
    + emP(`Hi ${name}, we received a request to reset the password for your Trekkr account. Tap the button below to choose a new one:`)
    + emButtonBlock("Reset password", link)
    + emSmall(`This link is valid for 60 minutes and can be used once. If you didn't request a reset, you can safely ignore this email — your password won't change.`)
    + emLinkFallback(link);
  return emailShell(c, `Reset your Trekkr password.`);
}

// Claim approved.
function tplClaimApproved(playerName, passportUrl, loginUrl) {
  const name = escHtml(playerName);
  const c = emH(`Your profile is verified ✅`)
    + emP(`Good news — your claim for the profile <b>${name}</b> on Trekkr has been <b>approved</b>. You can now log in to manage your passport, update your details, and track your ELO.`)
    + emButtonBlock("Open my passport", passportUrl)
    + emP(`Log in anytime at <a href="${loginUrl}" target="_blank" style="color:#FF6A00;text-decoration:none">${loginUrl}</a> with the email &amp; password you registered.`, true)
    + emSmall(`Keep playing ranked sessions to climb the rankings — winning against stronger pairs raises your ELO the most.`);
  return emailShell(c, `Your Trekkr profile claim was approved — log in to manage it.`);
}

// Player full-name change approved by an admin.
function tplNameApproved(newName, passportUrl) {
  const nm = escHtml(newName);
  const c = emH(`Your name change is approved ✅`)
    + emP(`Good news — your request to update your full name to <b>${nm}</b> on Trekkr has been <b>approved</b>. Every match and ELO point stays linked to your profile — only the name has changed.`)
    + emButtonBlock("Open my passport", passportUrl)
    + emSmall(`Prefer a different public name? You can set an alias anytime from your profile — no review needed.`);
  return emailShell(c, `Your Trekkr full-name change was approved.`);
}

// Button wrapper that also leaves breathing room below.
function emButtonBlock(label, url) { return `<div style="margin:4px 0 20px">${emailButton(label, url)}</div>`; }

// ── Venue-admin onboarding emails ──
// 1) Approved → set up your venue + password.
function tplVenueOnboard(venueName, picName, link) {
  const v = escHtml(venueName || "your venue"), who = escHtml(picName ? picName.split(" ")[0] : "there");
  const c = emH(`You're in — welcome to Trekkr 🎾`)
    + emP(`Hi ${who}, great news: <b>${v}</b> has been <b>approved</b> to run PlayRank on Trekkr. Let's finish setting up your venue.`)
    + emP(`Tap below to add your venue details (schedule, location, RECLUB booking link) and choose a password. It only takes a minute:`)
    + emButtonBlock("Set up my venue", link)
    + emP(`Once you're done, your venue appears in the Trekkr app's PlayRank directory and you can run ranked sessions from the admin app.`, true)
    + emSmall(`This link is valid for 7 days and can be used once. If you didn't request this, you can ignore this email.`)
    + emLinkFallback(link);
  return emailShell(c, `Your venue is approved — set up your details and password.`);
}
// 2) Setup complete → congratulations, you can log in.
function tplVenueCongrats(venueName, loginUrl) {
  const v = escHtml(venueName || "your venue");
  const c = emH(`Congratulations — ${v} is live! 🎉`)
    + emP(`Your venue is all set up. <b>${v}</b> is now part of the Trekkr network and listed in the app's PlayRank directory.`)
    + emP(`You can log in to the venue admin anytime to run ranked sessions, update your info, and share your live standings:`)
    + emButtonBlock("Open Venue Admin", loginUrl)
    + emP(`Log in with your email and the password you just set. Forgot it later? Use “Forgot password” on the login screen.`, true);
  return emailShell(c, `Your venue is live on Trekkr — log in to the admin.`);
}
// 3) Password reset for a venue admin.
function tplVenueReset(venueName, link) {
  const v = escHtml(venueName || "your venue");
  const c = emH(`Reset your venue admin password`)
    + emP(`We received a request to reset the password for the <b>${v}</b> venue admin on Trekkr. Choose a new one below:`)
    + emButtonBlock("Reset password", link)
    + emSmall(`This link is valid for 60 minutes and can be used once. If you didn't request this, you can safely ignore this email — your password won't change.`)
    + emLinkFallback(link);
  return emailShell(c, `Reset your Trekkr venue admin password.`);
}
function tplPlayerReset(link) {
  const c = emH(`Reset your Trekkr password`)
    + emP(`We received a request to reset the password for your Trekkr player account. Choose a new one below:`)
    + emButtonBlock("Reset password", link)
    + emSmall(`This link is valid for a short time and can be used once. If you didn't request this, you can safely ignore this email — your password won't change.`)
    + emLinkFallback(link);
  return emailShell(c, `Reset your Trekkr player password.`);
}

function tplMagicLink(link, code) {
  const codeBox = code
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 6px"><tr><td style="padding:12px 22px;background:#F5F5F7;border:2px dashed #D4D4D8;border-radius:10px;font-family:'JetBrains Mono',Menlo,monospace;font-size:28px;font-weight:800;letter-spacing:8px;color:#0D0D0D">${escHtml(code)}</td></tr></table>`
      + emSmall(`Atau ketik kode di atas di halaman login Trekkr — berguna kalau kamu membuka email ini di HP lain atau lewat aplikasi Instagram/WhatsApp.`)
    : "";
  const c = emH(`Masuk ke Trekkr`)
    + emP(`Klik tombol di bawah untuk masuk ke akun Trekkr kamu — tanpa password.`)
    + emButtonBlock("Masuk ke Trekkr", link)
    + codeBox
    + emSmall(`Link &amp; kode berlaku sekitar 1 jam dan hanya bisa dipakai sekali. Kalau kamu tidak meminta ini, abaikan saja email ini.`)
    + emLinkFallback(link);
  return emailShell(c, code ? `Kode masuk Trekkr kamu: ${code}` : `Link masuk Trekkr kamu.`);
}

// Find a Player_Auth row by email. Returns { rowIndex (sheet row), row (array) } or null.
async function findAuthByEmail(sheets, email) {
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.player_auth}!A2:K` }).catch(() => ({ data: { values: [] } }));
  const rows = res.data.values || [];
  const target = normEmail(email);
  const i = rows.findIndex((r) => normEmail(r[0]) === target);
  if (i === -1) return null;
  return { rowIndex: i + 2, row: rows[i] };
}

// ==============================================================
// TOURNAMENT HELPERS (Phase 1)
// ==============================================================
const LEVEL_ELO = {
  beginner: 600, upper_beginner: 900, lower_bronze: 1200, bronze: 1500,
  upper_bronze: 1800, silver: 2100, gold: 2500, platinum: 3000,
};
function levelToElo(level) {
  return LEVEL_ELO[String(level || "").toLowerCase().trim().replace(/\s+/g, "_")] || 1200;
}
function normName(s) {
  return String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
}
// First token of a full name (the public fallback when no alias is set).
function firstName(n) { return String(n || "").trim().split(/\s+/)[0] || ""; }
// The name shown on public surfaces (leaderboard, passport, live): a real alias
// (display_name distinct from the full name) if set, otherwise just the first
// name. Links and joins still use the canonical full name — this is display only.
function publicName(name, displayName) {
  const dn = String(displayName || "").trim();
  return (dn && normName(dn) !== normName(name)) ? dn : firstName(name);
}
// Merge a club/venue name into an existing comma-separated clubs string.
// Returns the new joined string, or null if the club was already present (no change).
function mergeClub(existing, clubName) {
  const list = String(existing || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (list.some((c) => c.toLowerCase() === String(clubName).toLowerCase())) return null;
  list.push(clubName);
  return list.join(", ");
}
let __idSeq = 0;
function genId(prefix) {
  // Counter guarantees uniqueness within a single generation batch (one invocation),
  // even though Date.now() is identical for every match in that batch.
  __idSeq = (__idSeq + 1) & 0x7fffffff;
  const seq = __idSeq.toString(36);
  const rnd = Math.floor(Math.random() * 46656).toString(36).padStart(3, "0"); // 3 base36 chars
  return `${prefix}_${Date.now()}_${seq}${rnd}`;
}
// Balanced group sizes: target is a minimum-ish target (>=3), no max, no group below 3.
function computeGroupSizes(n, target) {
  target = Math.max(3, parseInt(target) || 4);
  if (n <= 0) return [];
  let g = Math.max(1, Math.ceil(n / target));
  while (g > 1 && Math.floor(n / g) < 3) g--;
  const base = Math.floor(n / g), rem = n % g, sizes = [];
  for (let i = 0; i < g; i++) sizes.push(base + (i < rem ? 1 : 0));
  return sizes;
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function groupLabel(i) { return String.fromCharCode(65 + i); }
const CAT_CODE = {
  "men's doubles": "MD", "mens doubles": "MD", "md": "MD",
  "women's doubles": "WD", "womens doubles": "WD", "wd": "WD",
  "fixed mixed": "MIXED", "mixed": "MIXED",
};
function catCode(s) {
  return CAT_CODE[normName(s)] || String(s || "").toUpperCase().trim();
}
// Gender pemain BARU dari kategori turnamen: Women's/WD -> F, Men's/MD -> M.
// Mixed atau kategori lain (mis. Celebrity Open) -> "" (tidak ditebak).
function catGenderOf(category) {
  const u = String(category || "").toUpperCase();
  if (!u || /MIX|XD|CAMPUR/.test(u)) return "";
  if (/WOMEN|LADIES|PUTRI|WANITA|GIRL|^WD\b/.test(u)) return "F";
  if (/\bMEN\b|PUTRA|PRIA|BOY|^MD\b/.test(u)) return "M";
  return "";
}
const T_HEADERS = {
  [TABS.t_events]: ["Event_ID", "Name", "Venue", "Date", "Start_Time", "Num_Courts", "Match_Minutes", "Created_At"],
  [TABS.t_tournaments]: ["Tournament_ID", "Event_ID", "Category", "Level", "Format", "Group_Size_Target", "Advancers_Per_Group", "Status", "Admin_Username", "Created_At"],
  [TABS.t_entrants]: ["Tournament_ID", "Entrant_ID", "Player1_Name", "Player1_IG", "Player2_Name", "Player2_IG", "Seed_ELO", "Is_New_P1", "Is_New_P2", "Created_At"],
  [TABS.t_groups]: ["Tournament_ID", "Category", "Group_Label", "Entrant_ID", "Player1_Name", "Player2_Name", "Seed_ELO"],
  [TABS.t_matches]: ["Tournament_ID", "Match_ID", "Stage", "Group_Label", "Bracket", "Round", "Court", "Slot_Index", "Scheduled_Time", "Entrant_A", "Entrant_B", "Score_A", "Score_B", "Winner", "Status", "Updated_At"],
  [TABS.t_form]: ["Timestamp", "Category", "Player1_Name", "Player1_IG", "Player2_Name", "Player2_IG", "Contact_WA"],
};
// Create any missing tournament tabs (with header row) so the engine is self-bootstrapping.
async function ensureTabs(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const existing = (meta.data.sheets || []).map((s) => s.properties.title);
  const toCreate = Object.keys(T_HEADERS).filter((t) => !existing.includes(t));
  if (!toCreate.length) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: toCreate.map((title) => ({ addSheet: { properties: { title } } })) },
  });
  for (const title of toCreate) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID, range: `${title}!A1`, valueInputOption: "RAW",
      requestBody: { values: [T_HEADERS[title]] },
    });
  }
}

// ==============================================================
// WAVE 1 — Championship landing / calendar / sessions
// Read-only against existing data, plus one new hand-maintained tab
// (Schedule). Profile claim reuses the existing moderated flow
// (players/edit-request, players/register). Does NOT touch ELO, writes,
// or any existing response shape.
// ==============================================================

// --- 60s server-side read cache (Build Spec §2) ----------------------
// Additive only: caches a successful ({statusCode:200}) response object per
// key for a short TTL to cut request volume on the high-traffic leaderboard
// and players reads. Never caches errors, never alters the response shape.
const _w1Cache = new Map();
async function cached60(key, producer) {
  const now = Date.now();
  const hit = _w1Cache.get(key);
  if (hit && hit.exp > now) return hit.val;
  const val = await producer();
  if (val && val.statusCode === 200) _w1Cache.set(key, { val, exp: now + 60000 });
  return val;
}

// Schedule columns A..N (order is a contract with the hand-maintained sheet)
const SCHEDULE_HEADER = [
  "id", "type", "venue", "area", "date", "startTime", "endTime",
  "courts", "capacity", "booked", "pricePerPlayer", "status", "whatsappUrl", "note",
  "level", "gender", "prizePool", "freebies", "gameName", "courtName", "mapsUrl", "address",
  "division",
];
async function ensureScheduleTab(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const existing = (meta.data.sheets || []).map((s) => s.properties.title);
  if (existing.includes(TABS.schedule)) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: TABS.schedule } } }] },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.schedule}!A1`, valueInputOption: "RAW",
    requestBody: { values: [SCHEDULE_HEADER] },
  });
}

function toNum(v) { const n = parseInt(String(v == null ? "" : v).replace(/[^\d-]/g, ""), 10); return isNaN(n) ? 0 : n; }

// GET /api/schedule?from=<ISO>&to=<ISO>&type=<TYPE>
// → { schedule: [ ...row, spotsLeft ] }. Sorted by date+startTime ascending,
// excludes DONE and CANCELLED by default.
async function getSchedule(params) {
  const sheets = getSheets();
  await ensureScheduleTab(sheets);
  const res = await sheets.spreadsheets.values
    .get({ spreadsheetId: SHEET_ID, range: `${TABS.schedule}!A2:W` })
    .catch(() => ({ data: { values: [] } }));
  const rows = res.data.values || [];
  const from = params && params.from ? String(params.from).slice(0, 10) : null;
  const to = params && params.to ? String(params.to).slice(0, 10) : null;
  const type = params && params.type ? String(params.type).trim().toUpperCase() : null;

  let schedule = rows
    .filter((r) => (r[0] || "").trim()) // must have an id
    .map((r) => {
      const capacity = toNum(r[8]);
      const booked = toNum(r[9]);
      return {
        id: (r[0] || "").trim(),
        type: (r[1] || "").trim().toUpperCase(),
        venue: (r[2] || "").trim(),
        area: (r[3] || "").trim(),
        date: (r[4] || "").trim(),
        startTime: (r[5] || "").trim(),
        endTime: (r[6] || "").trim(),
        courts: toNum(r[7]),
        capacity,
        booked,
        pricePerPlayer: toNum(r[10]),
        status: (r[11] || "").trim().toUpperCase(),
        whatsappUrl: (r[12] || "").trim(),
        note: (r[13] || "").trim(),
        level: (r[14] || "").trim(),
        gender: (r[15] || "").trim(),
        prizePool: (r[16] || "").trim(),
        freebies: (r[17] || "").trim(),
        gameName: (r[18] || "").trim(),
        courtName: (r[19] || "").trim(),
        mapsUrl: (r[20] || "").trim(),
        address: (r[21] || "").trim(),
        division: (r[22] || "").trim().toUpperCase(),
        spotsLeft: Math.max(0, capacity - booked),
      };
    })
    .filter((s) => s.status !== "DONE" && s.status !== "CANCELLED")
    .filter((s) => (type ? s.type === type : true))
    .filter((s) => (from ? s.date >= from : true))
    .filter((s) => (to ? s.date <= to : true));

  schedule.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return (a.startTime || "") < (b.startTime || "") ? -1 : (a.startTime || "") > (b.startTime || "") ? 1 : 0;
  });

  return respond(200, { schedule });
}

// ============================================================
// VENUE PAGE + SESSION BOOKINGS (waiting list → admin approval → confirmed)
// session_bookings is a real Supabase table (see api/_supasheets.js migration):
//   booking_id, session_id, venue, player_name, player_display, player_email,
//   gender, status (PENDING_VERIFY|WAITING|CONFIRMED|REJECTED|CANCELLED),
//   created_at, decided_at, decided_by.
// All routes here are ADDITIVE — no existing endpoint/contract/ELO/auth touched.
// ============================================================
function slugifyVenue(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, ""); }
const BK_ACTIVE = ["PENDING_VERIFY", "WAITING", "CONFIRMED"];

// A session's gender ("Men"/"Women"/"Open"/blank) vs a player's ("M"/"F").
// Open/Mixed/blank accepts everyone.
function genderAllowsBooking(sessionGender, playerGender) {
  const s = String(sessionGender || "").trim().toUpperCase();
  if (!s || s === "OPEN" || s === "MIXED" || s === "ALL") return true;
  const sg = (s.startsWith("W") || s.startsWith("F")) ? "F" : "M";
  const p = String(playerGender || "").trim().toUpperCase();
  const pg = (p.startsWith("W") || p.startsWith("F")) ? "F" : "M";
  return sg === pg;
}

// This week (Mon–Sun) and this month, computed in Asia/Jakarta (UTC+7).
function jakartaRanges() {
  const now = new Date(Date.now() + 7 * 3600 * 1000);
  const y = now.getUTCFullYear(), m = now.getUTCMonth(), d = now.getUTCDate();
  const iso = (dt) => dt.toISOString().slice(0, 10);
  const dow = now.getUTCDay();                 // 0 Sun .. 6 Sat
  const monOffset = (dow + 6) % 7;             // days since Monday
  const weekStart = new Date(Date.UTC(y, m, d - monOffset));
  const weekEnd = new Date(Date.UTC(y, m, d - monOffset + 6));
  const monthStart = new Date(Date.UTC(y, m, 1));
  const monthEnd = new Date(Date.UTC(y, m + 1, 0));
  return { today: iso(new Date(Date.UTC(y, m, d))), weekStart: iso(weekStart), weekEnd: iso(weekEnd), monthStart: iso(monthStart), monthEnd: iso(monthEnd) };
}

// Read the players table once → normName → { name, display, gender, photo, verified }.
async function playerLookup() {
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:G` }).catch(() => ({ data: { values: [] } }));
  const map = {};
  for (const r of (res.data.values || [])) {
    const name = r[0] || ""; if (!name) continue;
    const rec = { name, display: r[3] || name, gender: (r[4] || "").toUpperCase(), photo: ibbHostFix(r[6] || ""), verified: String(r[2] || "").toUpperCase() === "TRUE" };
    map[normName(name)] = rec;
    if (r[3]) map[normName(r[3])] = map[normName(r[3])] || rec;
  }
  return map;
}

async function bookingsForVenue(venue) {
  try { return (await supaRest("GET", `session_bookings?venue=eq.${encodeURIComponent(venue)}&select=*&order=id.asc`)) || []; }
  catch (e) { return []; }
}

// Weekly / monthly "winner" boards for a venue, from venue_matches, split by
// gender, ranked by wins then game-difference.
async function venueWinners(name, pmap, R) {
  let rows = [];
  try { rows = (await supaRest("GET", `venue_matches?venue=eq.${encodeURIComponent(name)}&select=date,p1_team1,p2_team1,p1_team2,p2_team2,score_t1,score_t2`)) || []; }
  catch (e) { rows = []; }
  function board(start, end) {
    const agg = {};
    for (const r of rows) {
      const dd = String(r.date || "").slice(0, 10);
      if (!(dd >= start && dd <= end)) continue;
      const s1 = Math.floor(parseFloat(r.score_t1) || 0), s2 = Math.floor(parseFloat(r.score_t2) || 0);
      if (s1 === s2) continue;
      const diff = Math.abs(s1 - s2), t1win = s1 > s2;
      const t1 = [r.p1_team1, r.p2_team1].filter(Boolean), t2 = [r.p1_team2, r.p2_team2].filter(Boolean);
      const add = (nm, win) => {
        const k = normName(nm); if (!k) return;
        const p = pmap[k];
        if (!agg[k]) agg[k] = { name: (p && p.name) || nm, display: (p && p.display) || nm, gender: (p && p.gender) || "", photo: (p && p.photo) || "", w: 0, l: 0, gd: 0 };
        if (win) { agg[k].w++; agg[k].gd += diff; } else { agg[k].l++; agg[k].gd -= diff; }
      };
      t1.forEach((n) => add(n, t1win)); t2.forEach((n) => add(n, !t1win));
    }
    const arr = Object.values(agg).sort((a, b) => b.w - a.w || b.gd - a.gd || String(a.display).localeCompare(String(b.display)));
    const isF = (g) => { g = String(g || "").toUpperCase(); return g.startsWith("F") || g.startsWith("W"); };
    return {
      men: arr.filter((p) => String(p.gender || "").toUpperCase().startsWith("M")).slice(0, 10),
      women: arr.filter((p) => isF(p.gender)).slice(0, 10),
    };
  }
  return { week: board(R.weekStart, R.weekEnd), month: board(R.monthStart, R.monthEnd) };
}

// GET /api/venue/page/<slug>?token=<supabase access token, optional>
async function getVenuePage(slug, params) {
  slug = slugifyVenue(slug);
  const vres = await getVenues();
  const venues = (JSON.parse(vres.body).venues) || [];
  const v = venues.find((x) => slugifyVenue(x.name) === slug);
  if (!v) return respond(404, { error: "Venue not found" });

  const R = jakartaRanges();
  // Show ALL upcoming sessions for this venue (from today onward), so a full
  // month of weekly sessions is visible for booking — not just this week.
  const sres = await getSchedule({ from: R.today });
  const allSched = (JSON.parse(sres.body).schedule) || [];
  const sessions = allSched.filter((s) => slugifyVenue(s.venue) === slug);

  const [pmap, bookings] = await Promise.all([playerLookup(), bookingsForVenue(v.name)]);

  // Who is viewing? (optional) — resolve player to show their booking state and
  // lazily promote any PENDING_VERIFY → WAITING once they are verified.
  let me = null;
  if (params && params.token) {
    const user = await supaVerifyUser(params.token);
    if (user) {
      try {
        const pr = await supaRest("GET", `players?user_id=eq.${user.id}&select=name,display_name,gender,verified&limit=1`);
        const p = pr && pr[0];
        if (p) {
          me = { name: p.name, display: p.display_name || p.name, gender: (p.gender || "").toUpperCase(), verified: p.verified === true || String(p.verified).toUpperCase() === "TRUE" };
          if (me.verified) {
            const mine = bookings.filter((b) => b.status === "PENDING_VERIFY" && normName(b.player_name) === normName(me.name));
            for (const b of mine) {
              try { await supaRest("PATCH", `session_bookings?id=eq.${b.id}`, { status: "WAITING" }, "return=minimal"); b.status = "WAITING"; } catch (e) {}
            }
          }
        }
      } catch (e) {}
    }
  }

  const bySession = {};
  for (const b of bookings) { (bySession[b.session_id] = bySession[b.session_id] || []).push(b); }
  const roster = (b) => ({ name: b.player_name, display: b.player_display || b.player_name, photo: (pmap[normName(b.player_name)] || {}).photo || "" });

  const outSessions = sessions.map((s) => {
    const bs = bySession[s.id] || [];
    const confirmed = bs.filter((b) => b.status === "CONFIRMED");
    const waiting = bs.filter((b) => b.status === "WAITING");
    const used = confirmed.reduce((a, b) => a + bkSpots(b), 0);
    let myStatus = null, myBookingId = null;
    if (me) { const mb = bs.find((b) => BK_ACTIVE.includes(b.status) && (normName(b.player_name) === normName(me.name) || normName(b.partner_name) === normName(me.name))); if (mb) { myStatus = mb.status; myBookingId = mb.booking_id; } }
    return Object.assign({}, s, {
      confirmedCount: used,
      spotsLeft: Math.max(0, (s.capacity || 0) - used),
      joined: confirmed.map(roster),
      waiting: waiting.map(roster),
      myStatus, myBookingId,
    });
  });

  const winners = await venueWinners(v.name, pmap, R);
  return respond(200, {
    venue: { name: v.name, location: v.location, region: v.region, logoUrl: v.logoUrl, featured: v.featured,
      bankName: v.bankName, bankAccount: v.bankAccount, bankHolder: v.bankHolder, adminWa: v.adminWa },
    sessions: outSessions, winners, me, range: R,
  }, { "Cache-Control": "no-store" });
}

// Resolve the logged-in player from a Supabase token (returns row or null).
async function bookingPlayer(token) {
  const user = await supaVerifyUser(token);
  if (!user) return null;
  const pr = await supaRest("GET", `players?user_id=eq.${user.id}&select=name,display_name,gender,verified&limit=1`);
  const p = pr && pr[0];
  if (!p) return null;
  return { name: p.name, display: p.display_name || p.name, gender: (p.gender || "").toUpperCase(),
    verified: p.verified === true || String(p.verified).toUpperCase() === "TRUE", email: user.email };
}

// ============================================================
// LIGA TREKKR — division eligibility for session bookings (type "LIGA").
// Additive: only sessions with type LIGA use these rules; RANKPLAY booking is
// unchanged. Rules (owner decision, Oct 2026):
//  - Rating above the division ceiling → rejected (also while calibrating):
//    a player may play their own division or higher, never lower.
//  - Rating below the division (plays up) → allowed, labelled for the admin.
//  - New player (0 matches) → allowed anywhere; their rating starts at the
//    division's starting rating (same seeds the admin Liga engine uses).
//  - Mixed → booked as a pair; the pair AVERAGE is checked against the ceiling.
// Reads ratings only — no ELO is written or recalculated here.
// ============================================================
const LIGA_DIVS = {
  D1: { code: "D1", name: "Division 1", lo: 0, hi: 1199, seed: 1000 },
  D2: { code: "D2", name: "Division 2", lo: 1200, hi: 1799, seed: 1600 },
  D3: { code: "D3", name: "Division 3", lo: 1800, hi: 2499, seed: 2300 },
};
function ligaDivCode(v) {
  const d = String(v || "").trim().toUpperCase().replace(/^DIVISION\s*/, "D").replace(/^DIV\s*/, "D");
  return LIGA_DIVS[d] ? d : "";
}
function ligaDivOfRating(e) { return e > LIGA_DIVS.D3.hi ? "OPEN" : e >= LIGA_DIVS.D3.lo ? "D3" : e >= LIGA_DIVS.D2.lo ? "D2" : "D1"; }
function isLigaSession(s) { return !!s && String(s.type || "").toUpperCase() === "LIGA"; }
function isMixedSession(s) { return /^mix/i.test(String((s && s.gender) || "")); }
function bkSpots(b) { return b && b.partner_name ? 2 : 1; }

// Current rating + career matches for one player name (case-insensitive).
async function ligaPlayerRating(name) {
  const out = { name, elo: null, matches: 0 };
  if (!name || !supaOn()) return out;
  const pat = String(name).trim().replace(/[\\%_]/g, (c) => "\\" + c);
  try {
    const rows = await supaRest("GET", `elo_log?player=ilike.${encodeURIComponent(pat)}&select=new_elo,wins,losses&order=id.asc`) || [];
    rows.forEach((r) => {
      const e = Math.round(Number(r.new_elo));
      if (Number.isFinite(e) && e > 0) out.elo = e;
      out.matches += (parseInt(r.wins, 10) || 0) + (parseInt(r.losses, 10) || 0);
    });
  } catch (e) { console.error("[liga] rating:", e.message); }
  return out;
}

// entries: [{ name, elo, matches }] — one player, or a Mixed pair.
// → { ok, code, label, rating, playerDiv, division, entries[] }
function ligaVerdict(divCode, entries) {
  const dv = LIGA_DIVS[divCode] || LIGA_DIVS.D2;
  const rated = entries.map((e) => {
    const isNew = !(e.matches > 0) || !(e.elo > 0);
    return Object.assign({}, e, { isNew, calibrating: !isNew && e.matches < CALIB_MATCHES, rating: isNew ? dv.seed : e.elo });
  });
  const rating = Math.round(rated.reduce((a, e) => a + e.rating, 0) / Math.max(1, rated.length));
  const base = { division: dv.code, divisionName: dv.name, lo: dv.lo, hi: dv.hi, seed: dv.seed, rating, playerDiv: ligaDivOfRating(rating), entries: rated };
  if (rating > dv.hi) return Object.assign(base, { ok: false, code: "ABOVE", label: "ABOVE" });
  const label = rated.some((e) => e.isNew) ? "NEW" : rating < dv.lo ? "PLAYS_UP" : rated.some((e) => e.calibrating) ? "CALIBRATING" : "FITS";
  return Object.assign(base, { ok: true, code: "OK", label });
}

// Shared by POST /api/liga/check (dry run) and POST /api/venue/book.
// → { error?, status?, verdict?, partner? }
async function ligaEligibility(session, player, partnerName) {
  const div = ligaDivCode(session.division) || "D2";
  const me = await ligaPlayerRating(player.name);
  me.display = player.display; me.gender = player.gender;
  if (!isMixedSession(session)) return { verdict: ligaVerdict(div, [me]) };
  const pn = String(partnerName || "").trim();
  if (!pn) return { error: "Mixed sessions are booked as a pair — choose your partner", status: 400, needPartner: true };
  const pmap = await playerLookup();
  const prec = pmap[normName(pn)];
  if (!prec) return { error: "Partner not found — they need a Trekkr profile", status: 404 };
  if (normName(prec.name) === normName(player.name)) return { error: "Choose a different partner", status: 400 };
  const g = (x) => (String(x || "").toUpperCase().startsWith("F") || String(x || "").toUpperCase().startsWith("W")) ? "F" : "M";
  if (prec.gender && player.gender && g(prec.gender) === g(player.gender)) return { error: "Mixed pairs are 1 man + 1 woman", status: 400 };
  const pr = await ligaPlayerRating(prec.name);
  pr.display = prec.display; pr.gender = prec.gender;
  return { verdict: ligaVerdict(div, [me, pr]), partner: { name: prec.name, display: prec.display, gender: prec.gender } };
}

// POST /api/liga/check { token, sessionId, partner? } → verdict without booking.
async function ligaCheck(body) {
  const b = body || {};
  const player = await bookingPlayer(b.token);
  if (!player) return respond(401, { error: "Sign in with your Trekkr profile to join" });
  const sres = await getSchedule({});
  const session = ((JSON.parse(sres.body).schedule) || []).find((s) => String(s.id) === String(b.sessionId || ""));
  if (!session || !isLigaSession(session)) return respond(404, { error: "Liga session not found or no longer open" });
  if (!isMixedSession(session) && !genderAllowsBooking(session.gender, player.gender)) {
    return respond(200, { ok: false, code: "GENDER", error: `This session is for ${session.gender} players only`, player: { name: player.name, display: player.display } });
  }
  const r = await ligaEligibility(session, player, b.partner);
  if (r.error) return respond(200, { ok: false, code: r.needPartner ? "NEED_PARTNER" : "PARTNER", error: r.error, player: { name: player.name, display: player.display, gender: player.gender } });
  return respond(200, Object.assign({ player: { name: player.name, display: player.display, gender: player.gender, verified: player.verified }, partner: r.partner || null }, r.verdict), { "Cache-Control": "no-store" });
}

// GET /api/liga/sessions?token=<optional> — upcoming LIGA sessions for
// liga.trekkr.online, with spots counted from confirmed bookings (a Mixed pair
// takes two spots) and the viewer's own booking status.
async function ligaSessions(params) {
  const R = jakartaRanges();
  const sres = await getSchedule({ from: R.today, type: "LIGA" });
  const sessions = (JSON.parse(sres.body).schedule) || [];
  let me = null;
  if (params && params.token) { try { me = await bookingPlayer(params.token); } catch (e) {} }
  let bookings = [];
  if (sessions.length && supaOn()) {
    const ids = sessions.map((s) => encodeURIComponent(s.id)).join(",");
    try { bookings = (await supaRest("GET", `session_bookings?session_id=in.(${ids})&select=*`)) || []; } catch (e) {}
  }
  let venues = [];
  try { venues = (JSON.parse((await getVenues()).body).venues) || []; } catch (e) {}
  const vByName = {}; venues.forEach((v) => { vByName[normName(v.name)] = v; });
  const out = sessions.map((s) => {
    const bs = bookings.filter((b) => String(b.session_id) === String(s.id) && BK_ACTIVE.includes(b.status));
    const used = bs.filter((b) => b.status === "CONFIRMED").reduce((a, b) => a + bkSpots(b), 0);
    let myStatus = null;
    if (me) { const mb = bs.find((b) => normName(b.player_name) === normName(me.name) || normName(b.partner_name) === normName(me.name)); if (mb) myStatus = mb.status; }
    const v = vByName[normName(s.venue)] || {};
    return Object.assign({}, s, {
      division: ligaDivCode(s.division) || "D2",
      confirmedCount: used, waitingCount: bs.filter((b) => b.status !== "CONFIRMED").reduce((a, b) => a + bkSpots(b), 0),
      spotsLeft: Math.max(0, (s.capacity || 0) - used), myStatus,
      venueSlug: slugifyVenue(s.venue), adminWa: v.adminWa || "", logoUrl: v.logoUrl || "",
    });
  });
  return respond(200, { sessions: out, me: me ? { name: me.name, display: me.display, gender: me.gender, verified: me.verified } : null, divisions: LIGA_DIVS }, { "Cache-Control": "no-store" });
}

// GET /api/liga/players?q=<name>&gender=M|F — partner search for Mixed Liga
// bookings (public fields only: name, display name, gender, photo).
async function ligaPlayerSearch(params) {
  const q = normName((params && params.q) || "");
  if (q.length < 2) return respond(200, { players: [] });
  const want = String((params && params.gender) || "").toUpperCase().charAt(0);
  const pmap = await playerLookup();
  const seen = new Set(), out = [];
  Object.values(pmap).forEach((p) => {
    if (seen.has(p.name) || out.length >= 8) return;
    if (/walk\s*-?\s*(over|out)|\bw\/o\b/i.test(p.name)) return;
    if (!(normName(p.name).includes(q) || normName(p.display).includes(q))) return;
    const g = String(p.gender || "").toUpperCase().charAt(0) === "F" || String(p.gender || "").toUpperCase().charAt(0) === "W" ? "F" : "M";
    if (want && g !== (want === "W" ? "F" : want)) return;
    seen.add(p.name); out.push({ name: p.name, display: p.display, gender: g, photo: p.photo || "" });
  });
  return respond(200, { players: out });
}

// GET /api/account/activity?token=<player token> — the signed-in player's
// upcoming bookings (as booker or Mixed partner) joined with the schedule, for
// the homepage "My activity" section. Read-only; additive.
async function accountActivity(params) {
  const player = await bookingPlayer(params && params.token);
  if (!player) return respond(401, { error: "Sign in to see your activity" });
  if (!supaOn()) return respond(200, { player: { name: player.name, display: player.display }, upcoming: [] });
  const R = jakartaRanges();
  const nm = String(player.name || "").replace(/[\\%_*(),]/g, "");
  let rows = [];
  try {
    rows = (await supaRest("GET", `session_bookings?or=(player_name.ilike.${encodeURIComponent(nm)},partner_name.ilike.${encodeURIComponent(nm)})&status=in.(PENDING_VERIFY,WAITING,CONFIRMED)&select=*&order=id.desc&limit=50`)) || [];
  } catch (e) { console.error("[activity] bookings:", e.message); }
  const sres = await getSchedule({ from: R.today });
  const byId = {}; ((JSON.parse(sres.body).schedule) || []).forEach((s) => { byId[String(s.id)] = s; });
  const upcoming = rows.map((b) => {
    const s = byId[String(b.session_id)]; if (!s) return null;
    const liga = isLigaSession(s);
    return {
      bookingId: b.booking_id, status: b.status, sessionId: s.id, type: s.type, venue: s.venue, venueSlug: slugifyVenue(s.venue),
      area: s.area, courtName: s.courtName, gameName: s.gameName, date: s.date, startTime: s.startTime, endTime: s.endTime,
      gender: s.gender, level: liga ? "" : s.level, division: liga ? (ligaDivCode(s.division) || "D2") : "",
      partner: b.partner_name ? (normName(b.partner_name) === normName(player.name) ? b.player_display || b.player_name : b.partner_name) : "",
    };
  }).filter(Boolean).sort((a, b) => (a.date + a.startTime < b.date + b.startTime ? -1 : 1));
  return respond(200, { player: { name: player.name, display: player.display }, upcoming }, { "Cache-Control": "no-store" });
}

// ============================================================
// TREKKR REGULAR MATCH — player-created matches (Oct 2026). Additive.
// A signed-in player creates a match (they book the court themselves), others
// join within the creator's rating range, a participant enters the results and a
// player from the opposing team confirms them. Only CONFIRMED results reach ELO,
// through the same server engine as every other session (computeSessionElo →
// ELO_Log); nothing here computes ratings itself. Unconfirmed results expire
// after RM_CONFIRM_HOURS and never count.
// Tables: regular_matches, regular_match_players (supabase/migrations/18).
// ============================================================
const RM_CONFIRM_HOURS = 48;
const RM_MAX_OPEN_PER_CREATOR = 3;
const RM_DEFAULT_RATING = 1350;   // server seed for a player with no ELO_Log rows
const RM_PUBLIC_FIELDS = "id,code,creator_name,title,venue,venue_registered,area,date,start_time,end_time,format,gender,max_players,min_rating,max_rating,price_per_player,visibility,note,status,games,submitted_by,submitted_at,confirmed_by,confirmed_at,disputed_by,session_id,created_at";
function rmCode() { return Math.random().toString(36).slice(2, 6) + Date.now().toString(36).slice(-4); }
function rmInt(v) { const n = parseInt(v, 10); return isNaN(n) ? null : n; }
function rmStartMs(m) {
  const d = String(m.date || "").slice(0, 10), t = (String(m.start_time || "").match(/\d{1,2}:\d{2}/) || ["00:00"])[0];
  const ms = Date.parse(`${d}T${t.length === 4 ? "0" + t : t}:00+07:00`);
  return isNaN(ms) ? null : ms;
}
async function rmGet(code) {
  const rows = await supaRest("GET", `regular_matches?code=eq.${encodeURIComponent(code)}&select=${RM_PUBLIC_FIELDS}&limit=1`);
  const m = rows && rows[0];
  if (!m) return null;
  // Lazy expiry: results not confirmed in time never count.
  if (m.status === "pending_confirm" && m.submitted_at && Date.now() - Date.parse(m.submitted_at) > RM_CONFIRM_HOURS * 3600e3) {
    try { await supaRest("PATCH", `regular_matches?id=eq.${m.id}&status=eq.pending_confirm`, { status: "expired" }, "return=minimal"); m.status = "expired"; } catch (e) {}
  }
  const ps = await supaRest("GET", `regular_match_players?match_id=eq.${m.id}&status=eq.joined&select=player_name,display,gender,joined_at&order=id.asc`);
  m.players = ps || [];
  return m;
}
function rmIn(m, name) { return (m.players || []).some((p) => normName(p.player_name) === normName(name)); }
function rmRatingOf(r) { return r && r.matches > 0 && r.elo > 0 ? r.elo : RM_DEFAULT_RATING; }
function rmGenderOk(m, g) {
  const want = String(m.gender || "Open");
  if (/^(open|mixed)$/i.test(want) || !want) return true;
  const pg = String(g || "").toUpperCase().charAt(0) === "F" || String(g || "").toUpperCase().charAt(0) === "W" ? "F" : "M";
  return (/^w/i.test(want) ? "F" : "M") === pg;
}
function rmView(m, me) {
  const startMs = rmStartMs(m);
  const out = Object.assign({}, m);
  delete out.id;
  out.playerCount = (m.players || []).length;
  out.spotsLeft = Math.max(0, (m.max_players || 0) - out.playerCount);
  out.started = startMs != null && Date.now() >= startMs;
  if (me) {
    out.me = { name: me.name, display: me.display, joined: rmIn(m, me.name), isCreator: normName(m.creator_name) === normName(me.name) };
  }
  return out;
}
async function rmMe(token) { try { return await bookingPlayer(token); } catch (e) { return null; } }

// GET /api/regular/list?token= — upcoming public open matches (+ the viewer's own).
async function rmList(params) {
  if (!supaOn()) return respond(200, { matches: [] });
  const R = jakartaRanges();
  const me = params && params.token ? await rmMe(params.token) : null;
  let rows = [];
  try { rows = (await supaRest("GET", `regular_matches?date=gte.${R.today}&status=eq.open&visibility=eq.public&select=${RM_PUBLIC_FIELDS}&order=date.asc,start_time.asc&limit=60`)) || []; } catch (e) { return respond(200, { matches: [] }); }
  let mine = [];
  if (me) {
    try {
      const pj = (await supaRest("GET", `regular_match_players?player_name=ilike.${encodeURIComponent(String(me.name).replace(/[\\%_*(),]/g, ""))}&status=eq.joined&select=match_id`)) || [];
      const ids = pj.map((x) => x.match_id).filter((id) => !rows.some((r) => r.id === id));
      if (ids.length) mine = (await supaRest("GET", `regular_matches?id=in.(${ids.join(",")})&status=in.(open,pending_confirm,pending_approval,disputed)&select=${RM_PUBLIC_FIELDS}`)) || [];
    } catch (e) {}
  }
  const all = rows.concat(mine);
  const ids = all.map((m) => m.id);
  let ps = [];
  if (ids.length) { try { ps = (await supaRest("GET", `regular_match_players?match_id=in.(${ids.join(",")})&status=eq.joined&select=match_id,player_name,display,gender`)) || []; } catch (e) {} }
  all.forEach((m) => { m.players = ps.filter((p) => p.match_id === m.id).map((p) => ({ player_name: p.player_name, display: p.display, gender: p.gender })); });
  return respond(200, { matches: all.map((m) => rmView(m, me)), me: me ? { name: me.name, display: me.display } : null }, { "Cache-Control": "no-store" });
}

// GET /api/regular/<code>?token=
async function rmDetail(code, params) {
  if (!supaOn()) return respond(503, { error: "Not available" });
  const m = await rmGet(code);
  if (!m) return respond(404, { error: "Match not found" });
  const me = params && params.token ? await rmMe(params.token) : null;
  const v = rmView(m, me);
  if (me && !v.me.joined && m.status === "open") {
    const r = await ligaPlayerRating(me.name);
    const rating = rmRatingOf(r);
    let canJoin = true, why = "";
    if (v.spotsLeft <= 0) { canJoin = false; why = "This match is full."; }
    else if (!rmGenderOk(m, me.gender)) { canJoin = false; why = `This match is for ${m.gender} players.`; }
    else if (m.min_rating != null && rating < m.min_rating) { canJoin = false; why = `Rating range is ${m.min_rating}–${m.max_rating != null ? m.max_rating : "∞"}; your rating is ${rating}.`; }
    else if (m.max_rating != null && rating > m.max_rating) { canJoin = false; why = `Rating range is ${m.min_rating != null ? m.min_rating : 0}–${m.max_rating}; your rating is ${rating}.`; }
    v.me.rating = rating; v.me.isNew = !(r.matches > 0); v.me.canJoin = canJoin; v.me.why = why;
  }
  return respond(200, { match: v }, { "Cache-Control": "no-store" });
}

// POST /api/regular/create
async function rmCreate(body) {
  const b = body || {};
  const me = await rmMe(b.token);
  if (!me) return respond(401, { error: "Sign in with your Trekkr profile to create a match" });
  const venue = String(b.venue || "").trim().slice(0, 120);
  const date = String(b.date || "").slice(0, 10);
  if (!venue) return respond(400, { error: "Venue is required" });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return respond(400, { error: "Date is required" });
  if (date < jakartaRanges().today) return respond(400, { error: "Date is in the past" });
  const format = b.format === "fixed" ? "fixed" : "individual";
  const maxPlayers = Math.max(4, Math.min(24, rmInt(b.maxPlayers) || 4));
  if (format === "fixed" && maxPlayers % 2) return respond(400, { error: "Fixed partner needs an even number of players" });
  const gender = ["Men", "Women", "Mixed", "Open"].includes(b.gender) ? b.gender : "Open";
  let minR = rmInt(b.minRating), maxR = rmInt(b.maxRating);
  if (minR != null && maxR != null && minR > maxR) return respond(400, { error: "Rating range: minimum is above maximum" });
  const r = rmRatingOf(await ligaPlayerRating(me.name));
  if ((minR != null && r < minR) || (maxR != null && r > maxR)) return respond(400, { error: `Your own rating (${r}) must be inside the range` });
  if (!rmGenderOk({ gender }, me.gender)) return respond(400, { error: `You can't create a ${gender} match` });
  try {
    const open = (await supaRest("GET", `regular_matches?creator_name=ilike.${encodeURIComponent(String(me.name).replace(/[\\%_*(),]/g, ""))}&status=in.(open,pending_confirm)&select=id`)) || [];
    if (open.length >= RM_MAX_OPEN_PER_CREATOR) return respond(400, { error: `You already have ${open.length} active matches — finish or cancel one first` });
  } catch (e) {}
  let registered = false;
  try { registered = ((JSON.parse((await getVenues()).body).venues) || []).some((v) => normName(v.name) === normName(venue)); } catch (e) {}
  const code = rmCode();
  const row = {
    code, creator_name: me.name, title: String(b.title || "").trim().slice(0, 80) || null, venue, venue_registered: registered,
    area: String(b.area || "").trim().slice(0, 80) || null, date,
    start_time: (String(b.startTime || "").match(/\d{1,2}:\d{2}/) || [""])[0] || null,
    end_time: (String(b.endTime || "").match(/\d{1,2}:\d{2}/) || [""])[0] || null,
    format, gender, max_players: maxPlayers, min_rating: minR, max_rating: maxR,
    price_per_player: Math.max(0, rmInt(b.pricePerPlayer) || 0) || null,
    visibility: b.visibility === "private" ? "private" : "public", note: String(b.note || "").trim().slice(0, 400) || null, status: "open",
  };
  const ins = await supaRest("POST", "regular_matches", [row], "return=representation");
  const m = ins && ins[0];
  if (!m) return respond(500, { error: "Could not create the match" });
  await supaRest("POST", "regular_match_players", [{ match_id: m.id, player_name: me.name, display: me.display, gender: me.gender }], "return=minimal");
  return respond(200, { ok: true, code });
}

// POST /api/regular/join | leave | remove | cancel | add
// add (Quick match, Des 2026): the organiser adds an existing Trekkr player by
// name. Additive; results still only count after an opponent confirms (rmConfirm).
async function rmMembership(action, body) {
  const b = body || {};
  const me = await rmMe(b.token);
  if (!me) return respond(401, { error: "Sign in with your Trekkr profile" });
  const m = await rmGet(String(b.code || ""));
  if (!m) return respond(404, { error: "Match not found" });
  const isCreator = normName(m.creator_name) === normName(me.name);
  if (action === "cancel") {
    if (!isCreator) return respond(403, { error: "Only the organiser can cancel" });
    if (!["open", "disputed"].includes(m.status)) return respond(400, { error: "This match can't be cancelled now" });
    await supaRest("PATCH", `regular_matches?id=eq.${m.id}`, { status: "cancelled" }, "return=minimal");
    return respond(200, { ok: true });
  }
  if (m.status !== "open") return respond(400, { error: "This match is no longer open" });
  if (action === "join") {
    if (rmIn(m, me.name)) return respond(200, { ok: true, already: true });
    const det = JSON.parse((await rmDetail(m.code, { token: b.token })).body).match;
    if (!det.me || !det.me.canJoin) return respond(400, { error: (det.me && det.me.why) || "You can't join this match" });
    await supaRest("POST", "regular_match_players", [{ match_id: m.id, player_name: me.name, display: me.display, gender: me.gender }], "return=minimal");
    return respond(200, { ok: true });
  }
  if (action === "leave") {
    if (isCreator) return respond(400, { error: "The organiser can't leave — cancel the match instead" });
    await supaRest("PATCH", `regular_match_players?match_id=eq.${m.id}&player_name=ilike.${encodeURIComponent(String(me.name).replace(/[\\%_*(),]/g, ""))}&status=eq.joined`, { status: "left" }, "return=minimal");
    return respond(200, { ok: true });
  }
  if (action === "add") {
    if (!isCreator) return respond(403, { error: "Only the organiser can add players" });
    const want = String(b.player || "").trim();
    if (!want) return respond(400, { error: "Type a player name" });
    let rec = (await playerLookup())[normName(want)];
    // Quick match "instant add" (Des 2026): with create:true the organiser can add a
    // brand-new player — a fresh, unverified Players row (+ INITIAL ELO_Log row, the
    // same shape addPlayer writes) is created, claimable later by that player.
    if (!rec && b.create === true) {
      const clean = want.replace(/\s+/g, " ");
      if (!/^[\p{L}][\p{L}'.-]*( [\p{L}][\p{L}'.-]*)+$/u.test(clean) || clean.length > 60) return respond(400, { error: "Type the new player's full name (first and last name)" });
      if ((m.players || []).length >= (m.max_players || 0)) return respond(400, { error: "This match is full" });
      const gNew = String(b.gender || "").toUpperCase().startsWith("F") ? "F" : "M";
      if (!rmGenderOk(m, gNew)) return respond(400, { error: `This match is for ${m.gender} players` });
      const eloNew = Math.max(600, Math.min(3200, parseInt(b.elo, 10) || 1350));
      const nameNew = clean.split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
      const sheets = getSheets(), now = new Date().toISOString();
      await sheets.spreadsheets.values.append({
        spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED",
        requestBody: { values: [[nameNew, "", "FALSE", nameNew, gNew, "", "", "", now]] },
      });
      await sheets.spreadsheets.values.append({
        spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED",
        requestBody: { values: [["INITIAL", nameNew, eloNew, 0, 0, 0, now]] },
      });
      rec = { name: nameNew, display: nameNew, gender: gNew, created: true };
    }
    if (!rec) return respond(400, { error: `"${want.slice(0, 60)}" is not a Trekkr player yet — pick a name from the list or ask them to create a profile` });
    if (rmIn(m, rec.name)) return respond(200, { ok: true, already: true, player: rec.name });
    if ((m.players || []).length >= (m.max_players || 0)) return respond(400, { error: "This match is full" });
    if (!rmGenderOk(m, rec.gender)) return respond(400, { error: `This match is for ${m.gender} players` });
    if (m.min_rating != null || m.max_rating != null) {
      const rt = rmRatingOf(await ligaPlayerRating(rec.name));
      if ((m.min_rating != null && rt < m.min_rating) || (m.max_rating != null && rt > m.max_rating)) return respond(400, { error: `${rec.display}'s rating (${rt}) is outside this match's range` });
    }
    await supaRest("POST", "regular_match_players", [{ match_id: m.id, player_name: rec.name, display: rec.display, gender: rec.gender }], "return=minimal");
    return respond(200, { ok: true, player: rec.name, created: !!rec.created });
  }
  if (action === "remove") {
    if (!isCreator) return respond(403, { error: "Only the organiser can remove players" });
    const who = String(b.player || "");
    if (!who || normName(who) === normName(me.name)) return respond(400, { error: "Choose a player to remove" });
    await supaRest("PATCH", `regular_match_players?match_id=eq.${m.id}&player_name=ilike.${encodeURIComponent(who.replace(/[\\%_*(),]/g, ""))}&status=eq.joined`, { status: "removed" }, "return=minimal");
    return respond(200, { ok: true });
  }
  return respond(400, { error: "Unknown action" });
}

// POST /api/regular/submit { token, code, games:[{t1:[a,b], t2:[c,d], s1, s2}] }
async function rmSubmit(body) {
  const b = body || {};
  const me = await rmMe(b.token);
  if (!me) return respond(401, { error: "Sign in with your Trekkr profile" });
  const m = await rmGet(String(b.code || ""));
  if (!m) return respond(404, { error: "Match not found" });
  if (!rmIn(m, me.name)) return respond(403, { error: "Only players in this match can enter results" });
  if (!["open", "disputed", "expired"].includes(m.status)) return respond(400, { error: "Results are already submitted for this match" });
  const st = rmStartMs(m);
  if (st != null && Date.now() < st) return respond(400, { error: "Results can be entered once the match has started" });
  const canon = {}; (m.players || []).forEach((p) => { canon[normName(p.player_name)] = p.player_name; });
  const games = [];
  for (const g of (Array.isArray(b.games) ? b.games : []).slice(0, 60)) {
    const names = [].concat(g.t1 || [], g.t2 || []).map((n) => canon[normName(n)]);
    if (names.length !== 4 || names.some((n) => !n)) return respond(400, { error: "Every game needs four players from this match" });
    if (new Set(names.map(normName)).size !== 4) return respond(400, { error: "A player can't appear twice in one game" });
    const s1 = rmInt(g.s1), s2 = rmInt(g.s2);
    if (s1 == null || s2 == null || s1 < 0 || s2 < 0 || s1 > 99 || s2 > 99) return respond(400, { error: "Enter both scores for every game" });
    if (s1 === s2) return respond(400, { error: "A game can't end in a draw" });
    games.push({ t1: [names[0], names[1]], t2: [names[2], names[3]], s1, s2 });
  }
  if (!games.length) return respond(400, { error: "Add at least one game" });
  // Quick Match: tanpa konfirmasi lawan — langsung antre approval superadmin
  // (mencegah match palsu). Regular match lain tetap dikonfirmasi tim lawan.
  const next = rmIsQuick(m) ? "pending_approval" : "pending_confirm";
  await supaRest("PATCH", `regular_matches?id=eq.${m.id}`, { games, status: next, submitted_by: me.name, submitted_at: new Date().toISOString(), disputed_by: null }, "return=minimal");
  return respond(200, { ok: true, status: next });
}

function rmIsQuick(m) { return /^quick match\b/i.test(String((m && m.title) || "")); }

// Who may confirm: another participant who played, and — when the submitter
// played too — who faced the submitter in at least one game.
function rmCanConfirm(m, name) {
  if (normName(name) === normName(m.submitted_by)) return false;
  const games = m.games || [];
  const inG = (g, n) => g.t1.concat(g.t2).some((x) => normName(x) === normName(n));
  if (!games.some((g) => inG(g, name))) return false;
  const subPlayed = games.some((g) => inG(g, m.submitted_by));
  if (!subPlayed) return true;
  return games.some((g) => {
    const a = g.t1.some((x) => normName(x) === normName(name)), bb = g.t2.some((x) => normName(x) === normName(name));
    const sa = g.t1.some((x) => normName(x) === normName(m.submitted_by)), sb = g.t2.some((x) => normName(x) === normName(m.submitted_by));
    return (a && sb) || (bb && sa);
  });
}

// POST /api/regular/confirm | dispute { token, code }
async function rmConfirm(action, body) {
  const b = body || {};
  const me = await rmMe(b.token);
  if (!me) return respond(401, { error: "Sign in with your Trekkr profile" });
  const m = await rmGet(String(b.code || ""));
  if (!m) return respond(404, { error: "Match not found" });
  if (m.status !== "pending_confirm") return respond(400, { error: m.status === "expired" ? "Confirmation window has passed — the results did not count" : "Nothing to confirm" });
  if (!rmCanConfirm(m, me.name)) return respond(403, { error: "Only a player from the opposing team can confirm" });
  if (action === "dispute") {
    await supaRest("PATCH", `regular_matches?id=eq.${m.id}&status=eq.pending_confirm`, { status: "disputed", disputed_by: me.name }, "return=minimal");
    return respond(200, { ok: true, status: "disputed" });
  }
  // Claim the confirmation atomically so ELO is written exactly once.
  const claimed = await supaRest("PATCH", `regular_matches?id=eq.${m.id}&status=eq.pending_confirm`, { status: "confirmed", confirmed_by: me.name, confirmed_at: new Date().toISOString() }, "return=representation");
  if (!claimed || !claimed.length) return respond(409, { error: "Already confirmed" });
  return await rmRecordResults(m, "pending_confirm");
}

// Tulis hasil match yang sudah dikonfirmasi/di-approve ke Sessions + ELO_Log
// (+ riwayat venue). Status sudah diklaim "confirmed" oleh pemanggil; bila gagal,
// status dikembalikan ke `revertTo` supaya bisa dicoba lagi.
async function rmRecordResults(m, revertTo) {
  try {
    const sheets = getSheets();
    const matches = (m.games || []).map((g) => ({ p1t1: g.t1[0], p2t1: g.t1[1], p1t2: g.t2[0], p2t2: g.t2[1], scoreT1: g.s1, scoreT2: g.s2 }));
    const results = await computeSessionElo(sheets, matches);
    if (!results || !results.length) throw new Error("no results");
    const sessionId = `SES_${Date.now()}`, now = new Date().toISOString();
    const names = new Set(); (m.games || []).forEach((g) => g.t1.concat(g.t2).forEach((n) => names.add(n)));
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.sessions}!A:I`, valueInputOption: "USER_ENTERED",
      requestBody: { values: [[sessionId, `Regular Match – ${m.title || m.venue} – ${m.date}`, `regular:${m.code}`, "Regular Match", "N/A", m.venue, names.size, matches.length, now]] } });
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED",
      requestBody: { values: results.map((r) => [sessionId, r.player, r.new_elo, r.elo_change || 0, r.w || 0, r.l || 0, now]) } });
    // Match history (passport) for registered venues.
    if (m.venue_registered) {
      try {
        const pmap = await playerLookup();
        const gOf = (n) => (pmap[normName(n)] || {}).gender || "M";
        const rows = matches.map((x) => buildVenueRow({ week: `W${getWeekNumber(new Date(m.date + "T00:00:00Z"))}`, date: m.date, p1t1: x.p1t1, p2t1: x.p2t1, p1t2: x.p1t2, p2t2: x.p2t2, scoreT1: x.scoreT1, scoreT2: x.scoreT2, genders: [gOf(x.p1t1), gOf(x.p2t1), gOf(x.p1t2), gOf(x.p2t2)], source: `regular:${m.code}` }));
        await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${venueTabName(m.venue)}!A:M`, valueInputOption: "USER_ENTERED", requestBody: { values: rows } });
      } catch (e) { console.error("[regular] venue rows:", e.message); }
    }
    const flags = detectCalibrationFlags(results); await raiseCalibrationFlags(flags);
    await supaRest("PATCH", `regular_matches?id=eq.${m.id}`, { session_id: sessionId }, "return=minimal");
    return respond(200, { ok: true, status: "confirmed", sessionId, results: results.map((r) => ({ player: r.player, new_elo: r.new_elo, elo_change: r.elo_change, w: r.w, l: r.l })) });
  } catch (e) {
    console.error("[regular] confirm:", e.message);
    await supaRest("PATCH", `regular_matches?id=eq.${m.id}&status=eq.confirmed`, { status: revertTo, confirmed_by: null, confirmed_at: null }, "return=minimal").catch(() => {});
    return respond(500, { error: "Couldn't record the results — try again" });
  }
}

// ── Approval superadmin untuk Quick Match ──
// GET  /api/regular/approvals?key=…           → antrean pending_approval
// POST /api/regular/approve|reject { code, adminKey }
async function rmApprovals() {
  const rows = (await supaRest("GET", `regular_matches?status=eq.pending_approval&order=submitted_at.asc&limit=100&select=${RM_PUBLIC_FIELDS}`)) || [];
  return respond(200, { matches: rows }, { "Cache-Control": "no-store" });
}
async function rmReview(action, body, admin) {
  const b = body || {};
  const m = await rmGet(String(b.code || ""));
  if (!m) return respond(404, { error: "Match not found" });
  if (m.status !== "pending_approval") return respond(400, { error: "This match is not waiting for approval" });
  const by = "Trekkr admin (" + String((admin && admin.u) || "superadmin") + ")";
  if (action === "reject") {
    await supaRest("PATCH", `regular_matches?id=eq.${m.id}&status=eq.pending_approval`, { status: "rejected", disputed_by: by }, "return=minimal");
    return respond(200, { ok: true, status: "rejected" });
  }
  const claimed = await supaRest("PATCH", `regular_matches?id=eq.${m.id}&status=eq.pending_approval`, { status: "confirmed", confirmed_by: by, confirmed_at: new Date().toISOString() }, "return=representation");
  if (!claimed || !claimed.length) return respond(409, { error: "Already reviewed" });
  return await rmRecordResults(m, "pending_approval");
}

// POST /api/venue/book { token, sessionId }
async function bookSession(body) {
  const b = body || {};
  const player = await bookingPlayer(b.token);
  if (!player) return respond(401, { error: "Sign in with your Trekkr profile to book" });
  const sessionId = String(b.sessionId || "").trim();
  if (!sessionId) return respond(400, { error: "sessionId required" });

  const sres = await getSchedule({});
  const session = ((JSON.parse(sres.body).schedule) || []).find((s) => String(s.id) === sessionId);
  if (!session) return respond(404, { error: "Session not found or no longer open" });
  if (!genderAllowsBooking(session.gender, player.gender)) {
    return respond(400, { error: `This session is for ${session.gender} players only` });
  }

  const venueBookings = await bookingsForVenue(session.venue);
  const existing = venueBookings
    .find((x) => String(x.session_id) === sessionId && BK_ACTIVE.includes(x.status) && (normName(x.player_name) === normName(player.name) || normName(x.partner_name) === normName(player.name)));
  if (existing) return respond(200, { ok: true, already: true, status: existing.status, bookingId: existing.booking_id });

  // Liga Trekkr: division check (and pair average for Mixed) before booking.
  let partnerName = null, liga = null;
  if (isLigaSession(session)) {
    const r = await ligaEligibility(session, player, b.partner);
    if (r.error) return respond(r.status || 400, { error: r.error, needPartner: !!r.needPartner });
    liga = r.verdict;
    if (!liga.ok) {
      return respond(400, { error: `This session is ${liga.divisionName} (up to ${liga.hi}). ${r.partner ? "Your pair average" : "Your rating"} ${liga.rating} is ${liga.playerDiv === "OPEN" ? "above Division 3" : "in " + LIGA_DIVS[liga.playerDiv].name}.`, code: "ABOVE", liga });
    }
    if (r.partner) {
      const taken = venueBookings.find((x) => String(x.session_id) === sessionId && BK_ACTIVE.includes(x.status) && (normName(x.player_name) === normName(r.partner.name) || normName(x.partner_name) === normName(r.partner.name)));
      if (taken) return respond(409, { error: `${r.partner.display || r.partner.name} is already booked in this session` });
      partnerName = r.partner.name;
    }
  }

  const status = player.verified ? "WAITING" : "PENDING_VERIFY";
  const bookingId = "BK_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
  await supaRest("POST", "session_bookings", [{
    booking_id: bookingId, session_id: sessionId, venue: session.venue,
    player_name: player.name, player_display: player.display, player_email: player.email,
    gender: player.gender, status, created_at: new Date().toISOString(),
    ...(partnerName ? { partner_name: partnerName } : {}),
  }], "return=minimal");

  return respond(200, {
    ok: true, status, bookingId, ...(liga ? { liga } : {}),
    verifyNeeded: status === "PENDING_VERIFY",
    verifyUrl: status === "PENDING_VERIFY" ? `${appBaseUrl()}/app` : null,
    message: status === "WAITING"
      ? "You're on the waiting list. Transfer the fee and send your payment proof to the venue admin on WhatsApp — they'll confirm your spot."
      : "Verify your profile to join the waiting list. Once verified, your booking moves onto the list automatically.",
  });
}

// POST /api/venue/booking/cancel { token, bookingId }
async function cancelBooking(body) {
  const b = body || {};
  const player = await bookingPlayer(b.token);
  if (!player) return respond(401, { error: "Sign in first" });
  const bookingId = String(b.bookingId || "").trim();
  if (!bookingId) return respond(400, { error: "bookingId required" });
  const rows = await supaRest("GET", `session_bookings?booking_id=eq.${encodeURIComponent(bookingId)}&select=*&limit=1`);
  const bk = rows && rows[0];
  if (!bk) return respond(404, { error: "Booking not found" });
  if (normName(bk.player_name) !== normName(player.name)) return respond(403, { error: "Not your booking" });
  if (!BK_ACTIVE.includes(bk.status)) return respond(200, { ok: true, status: bk.status });
  await supaRest("PATCH", `session_bookings?id=eq.${bk.id}`, { status: "CANCELLED", decided_at: new Date().toISOString() }, "return=minimal");
  return respond(200, { ok: true, status: "CANCELLED" });
}

// GET /api/venue/bookings?venue=<name>&token=<admin token>
// Admin view: active bookings (waiting + confirmed + pending-verify) with session
// info, so the venue admin can approve/reject the waiting list.
async function listVenueBookings(params) {
  const venue = String((params && params.venue) || "").trim();
  const tok = decodeAdminToken(params && params.token);
  if (!venue) return respond(400, { error: "venue required" });
  if (!adminCanVenue(tok, venue)) return respond(403, { error: "Not authorized for this venue" });
  const [bookings, sres] = await Promise.all([bookingsForVenue(venue), getSchedule({})]);
  const schedById = {}; ((JSON.parse(sres.body).schedule) || []).forEach((s) => { schedById[String(s.id)] = s; });
  const pmap = await playerLookup();
  const active = bookings.filter((b) => BK_ACTIVE.includes(b.status));
  // Liga sessions: show each booking's rating vs the division (read-only).
  const ratingCache = {};
  const rateOf = (n) => (ratingCache[normName(n)] = ratingCache[normName(n)] || ligaPlayerRating(n));
  const out = await Promise.all(active.map(async (b) => {
    const s = schedById[String(b.session_id)] || {};
    let liga = null;
    if (isLigaSession(s)) {
      const names = [b.player_name].concat(b.partner_name ? [b.partner_name] : []);
      const rs = await Promise.all(names.map(rateOf));
      const v = ligaVerdict(ligaDivCode(s.division) || "D2", rs);
      liga = { label: v.label, rating: v.rating, division: v.division, playerDiv: v.playerDiv, entries: v.entries.map((e) => ({ name: e.name, rating: e.rating, matches: e.matches, isNew: e.isNew, calibrating: e.calibrating })) };
    }
    const pp = b.partner_name ? (pmap[normName(b.partner_name)] || {}) : null;
    return {
      bookingId: b.booking_id, sessionId: b.session_id, status: b.status,
      playerName: b.player_name, playerDisplay: b.player_display || b.player_name,
      photo: (pmap[normName(b.player_name)] || {}).photo || "",
      gender: b.gender, createdAt: b.created_at,
      partnerName: b.partner_name || "", partnerDisplay: pp ? (pp.display || b.partner_name) : "", spots: bkSpots(b), liga,
      session: { date: s.date || "", startTime: s.startTime || "", endTime: s.endTime || "", level: s.level || "", gender: s.gender || "", capacity: s.capacity || 0, pricePerPlayer: s.pricePerPlayer || 0, courts: s.courts || 0, type: s.type || "", division: s.division || "" },
    };
  }));
  return respond(200, { bookings: out }, { "Cache-Control": "no-store" });
}

// POST /api/venue/booking/decide { token, bookingId, action:"approve"|"reject", override? }
async function decideBooking(body) {
  const b = body || {};
  const tok = decodeAdminToken(b.token);
  const bookingId = String(b.bookingId || "").trim();
  const action = String(b.action || "").toLowerCase();
  if (!bookingId) return respond(400, { error: "bookingId required" });
  const rows = await supaRest("GET", `session_bookings?booking_id=eq.${encodeURIComponent(bookingId)}&select=*&limit=1`);
  const bk = rows && rows[0];
  if (!bk) return respond(404, { error: "Booking not found" });
  if (!adminCanVenue(tok, bk.venue)) return respond(403, { error: "Not authorized for this venue" });

  if (action === "reject") {
    await supaRest("PATCH", `session_bookings?id=eq.${bk.id}`, { status: "REJECTED", decided_at: new Date().toISOString(), decided_by: tok.username || "" }, "return=minimal");
    return respond(200, { ok: true, status: "REJECTED" });
  }
  if (action !== "approve") return respond(400, { error: "action must be approve or reject" });

  const sres = await getSchedule({});
  const session = ((JSON.parse(sres.body).schedule) || []).find((s) => String(s.id) === String(bk.session_id));
  const capacity = session ? (session.capacity || 0) : 0;
  const confirmed = (await bookingsForVenue(bk.venue)).filter((x) => String(x.session_id) === String(bk.session_id) && x.status === "CONFIRMED").reduce((a, x) => a + bkSpots(x), 0);
  if (capacity && confirmed + bkSpots(bk) > capacity && !b.override) {
    return respond(409, { error: "Session is full", full: true, capacity, confirmed });
  }

  await supaRest("PATCH", `session_bookings?id=eq.${bk.id}`, { status: "CONFIRMED", decided_at: new Date().toISOString(), decided_by: tok.username || "" }, "return=minimal");

  // The one automated email: player confirmation with calendar buttons.
  try {
    if (bk.player_email && session) await sendBookingConfirmation(bk, session);
  } catch (e) { console.error("[booking] confirmation email:", e.message); }

  return respond(200, { ok: true, status: "CONFIRMED" });
}

// GET /api/venue/session/<sessionId>/confirmed?token=<admin token>
// For the PlayRank engine's quick-add list.
async function getSessionConfirmed(sessionId, params) {
  sessionId = String(sessionId || "").trim();
  const tok = decodeAdminToken(params && params.token);
  const sres = await getSchedule({});
  const session = ((JSON.parse(sres.body).schedule) || []).find((s) => String(s.id) === sessionId);
  if (!session) return respond(404, { error: "Session not found" });
  if (!adminCanVenue(tok, session.venue)) return respond(403, { error: "Not authorized for this venue" });
  const pmap = await playerLookup();
  const confirmed = (await bookingsForVenue(session.venue))
    .filter((x) => String(x.session_id) === sessionId && x.status === "CONFIRMED")
    .flatMap((b) => {
      const one = { name: b.player_name, display: b.player_display || b.player_name, gender: b.gender || (pmap[normName(b.player_name)] || {}).gender || "", photo: (pmap[normName(b.player_name)] || {}).photo || "" };
      if (!b.partner_name) return [one];
      const pp = pmap[normName(b.partner_name)] || {};
      // Mixed pair: the booker is the Captain, the partner follows right after.
      return [Object.assign(one, { pairWith: b.partner_name }), { name: pp.name || b.partner_name, display: pp.display || b.partner_name, gender: pp.gender || "", photo: pp.photo || "", pairWith: b.player_name }];
    });
  return respond(200, { session: { id: session.id, venue: session.venue, date: session.date, level: session.level, gender: session.gender, type: session.type, division: session.division }, players: confirmed }, { "Cache-Control": "no-store" });
}

// ---- booking confirmation email + calendar links ----
function sessionTimesUTC(dateStr, startT, endT) {
  const d = String(dateStr || "").slice(0, 10);
  const st = (String(startT || "").match(/\d{1,2}:\d{2}/) || ["07:00"])[0];
  const et = (String(endT || "").match(/\d{1,2}:\d{2}/) || [""])[0];
  const start = new Date(`${d}T${st}:00+07:00`);
  if (isNaN(start.getTime())) return null;
  let end = et ? new Date(`${d}T${et}:00+07:00`) : new Date(start.getTime() + 2 * 3600 * 1000);
  if (isNaN(end.getTime()) || end <= start) end = new Date(start.getTime() + 2 * 3600 * 1000);
  return { start, end };
}
function icsStamp(dt) { return dt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); }
function gcalUrl(title, times, location, details) {
  const p = new URLSearchParams({ action: "TEMPLATE", text: title, dates: `${icsStamp(times.start)}/${icsStamp(times.end)}`, location: location || "", details: details || "" });
  return "https://calendar.google.com/calendar/render?" + p.toString();
}
async function sendBookingConfirmation(bk, session) {
  const times = sessionTimesUTC(session.date, session.startTime, session.endTime);
  const title = `PlayRank — ${session.venue}`;
  const details = `Your confirmed PlayRank session at ${session.venue}. See you on court! — Trekkr`;
  const dateLabel = new Date(`${String(session.date).slice(0, 10)}T00:00:00+07:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
  const timeLabel = `${(String(session.startTime || "").match(/\d{1,2}:\d{2}/) || [""])[0]}${session.endTime ? " – " + (String(session.endTime).match(/\d{1,2}:\d{2}/) || [""])[0] : ""} WIB`;
  const gcal = times ? gcalUrl(title, times, session.venue, details) : "";
  const ics = `${appBaseUrl()}/api/venue/ics/${encodeURIComponent(bk.booking_id)}`;
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#1A1614">` +
    `<h2 style="color:#FF6A00;margin:0 0 6px">You're confirmed! 🎾</h2>` +
    `<p style="margin:0 0 14px;color:#6C6660">Your spot at <b>${escHtml(session.venue)}</b> is confirmed. See you on court!</p>` +
    `<table style="width:100%;border-collapse:collapse;background:#F7F5F2;border-radius:10px;overflow:hidden">` +
    `<tr><td style="padding:9px 12px;color:#98918a">Date</td><td style="padding:9px 12px;text-align:right;font-weight:700">${escHtml(dateLabel)}</td></tr>` +
    `<tr><td style="padding:9px 12px;color:#98918a">Time</td><td style="padding:9px 12px;text-align:right;font-weight:700">${escHtml(timeLabel)}</td></tr>` +
    `<tr><td style="padding:9px 12px;color:#98918a">Venue</td><td style="padding:9px 12px;text-align:right;font-weight:700">${escHtml(session.venue)}</td></tr>` +
    (session.level || session.gender ? `<tr><td style="padding:9px 12px;color:#98918a">Session</td><td style="padding:9px 12px;text-align:right;font-weight:700">${escHtml([session.level, session.gender].filter(Boolean).join(" · "))}</td></tr>` : "") +
    `</table>` +
    `<div style="margin:18px 0 6px">` +
    (gcal ? `<a href="${gcal}" style="display:inline-block;background:#fff;border:1px solid #dadce0;color:#3c4043;text-decoration:none;font-weight:700;padding:11px 16px;border-radius:10px;margin:0 8px 8px 0">📅 Add to Google Calendar</a>` : "") +
    `<a href="${ics}" style="display:inline-block;background:#FF6A00;color:#fff;text-decoration:none;font-weight:700;padding:11px 16px;border-radius:10px;margin:0 0 8px 0">Add to calendar (.ics)</a>` +
    `</div>` +
    `<p style="font-size:12px;color:#98918a;margin-top:14px">Trekkr · PlayRank</p></div>`;
  await sendBrevoEmail(bk.player_email, `You're confirmed! 🎾 ${session.venue} — ${dateLabel}`, html);
}

// GET /api/venue/ics/<bookingId> → text/calendar (universal add-to-calendar)
async function bookingIcs(bookingId) {
  bookingId = String(bookingId || "").trim();
  const rows = await supaRest("GET", `session_bookings?booking_id=eq.${encodeURIComponent(bookingId)}&select=*&limit=1`);
  const bk = rows && rows[0];
  if (!bk) return { statusCode: 404, headers, body: "Not found" };
  const session = ((JSON.parse((await getSchedule({})).body).schedule) || []).find((s) => String(s.id) === String(bk.session_id));
  const times = session ? sessionTimesUTC(session.date, session.startTime, session.endTime) : null;
  if (!times) return { statusCode: 404, headers, body: "No schedule" };
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Trekkr//PlayRank//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${bk.booking_id}@trekkr.online`,
    `DTSTAMP:${icsStamp(new Date())}`,
    `DTSTART:${icsStamp(times.start)}`,
    `DTEND:${icsStamp(times.end)}`,
    `SUMMARY:PlayRank — ${String(bk.venue).replace(/[,;\\]/g, " ")}`,
    `LOCATION:${String(bk.venue).replace(/[,;\\]/g, " ")}`,
    "DESCRIPTION:Your confirmed PlayRank session. See you on court! — Trekkr",
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  return { statusCode: 200, headers: Object.assign({}, headers, { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="trekkr-${bk.booking_id}.ics"` }), body: ics };
}

// ==============================================================
// 1. HANDLER UTAMA (LOGIKA BACKEND API)
// ==============================================================
const netlifyHandler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers, body: "" };
  }

  try {
    const path = (event.path || event.url || "")
      .replace("/.netlify/functions/sheet", "")
      .replace("/api/", "")
      .replace("/api", "")
      .replace(/^\//, "")
      .split("?")[0];
      
    const method = event.httpMethod;

    let rawBody = event.body || "{}";
    if (event.isBase64Encoded && event.body) {
      rawBody = Buffer.from(event.body, "base64").toString("utf-8");
    }
    const body = method === "POST" || method === "PUT" ? JSON.parse(rawBody) : {};
    const params = event.queryStringParameters || {};
    // Signed admin key may also arrive as the X-Admin-Key header (trekkr-api.js / admin pages).
    const hdrKey = String(((event.headers || {})["x-admin-key"]) || "");
    if (hdrKey) {
      if (body && typeof body === "object" && !Array.isArray(body) && !body.adminKey) body.adminKey = hdrKey;
      if (!params.key) params.key = hdrKey;
    }
    // Gate for admin-only writes: null when allowed, else a 401 response.
    const gate = (roles) => (verifyAdminKey((body && body.adminKey) || params.key, roles) ? null : respond(401, ADMIN_KEY_DENIED));
    const SUPER = ["superadmin"];

    // --- ROUTES ---
    if (path === "settings" && method === "GET") return await getSettings();
    // Liga config (championship + series prize pools/dates) — read by the web
    // Liga page AND the mobile app; edited from superadmin.
    if (path === "liga/config" && method === "GET") return await getLigaConfig();
    if (path === "liga/config" && method === "PUT") return gate(SUPER) || await saveLigaConfig(body);
    // PlayRank Live — shareable live standings page for a ranked-match session.
    // GET is public (read by /live/<code>); POST is admin-driven (create/update/finalize),
    // guarded by an unguessable write_key held only by the host that created it.
    if (path === "live" && method === "GET") return await liveGet(params);
    if (path === "live" && method === "POST") return await livePost(body);
    // Venue TV: the currently-live (or just-finished) PlayRank session for a venue.
    if (path === "live/venue" && method === "GET") return await liveVenue(params);
    // Admin cross-device: list a venue's running sessions (token-scoped, no write_key).
    if (path === "live/venue-list" && method === "GET") return await liveVenueList(params);
    // Eligibility / anti-ringer check: cross-reference an entry list against Trekkr
    // ratings, tournament history and calibration flags → risk score per player.
    if (path === "eligibility" && method === "POST") return await eligibilityCheck(body);
    if (path === "tiers/boundaries" && method === "GET") return respond(200, await tierBoundaries(false), { "Cache-Control": "public, max-age=300" });
    if (path === "tiers/recompute" && method === "POST") return gate(SUPER) || respond(200, await tierBoundaries(true), { "Cache-Control": "no-store" });
    if (path === "flags/calibration" && method === "GET") return await listCalibrationFlags();
    if (path === "flags/calibration/resolve" && method === "POST") return gate(SUPER) || await resolveCalibrationFlag(body);
    if (path === "public/feed" && method === "GET") return await getPublicFeed();
    if (path === "get-listed" && method === "POST") return await submitVenueLead(body);
    if (path === "tracked-events" && method === "GET") return await getTrackedEvents();
    if (path === "tracked-events" && method === "POST") return gate(SUPER) || await addTrackedEvent(body);
    if (path === "tracked-events/update" && method === "PUT") return gate(SUPER) || await updateTrackedEvent(body);
    if (path === "tracked-events/delete" && method === "POST") return await deleteTrackedEvent(body);
    if (path === "tournament-lead" && method === "POST") return await submitTournamentLead(body);
    if (path === "competitions" && method === "GET") return await listCompetitions();
    if (path.startsWith("competition/") && method === "GET") return await getCompetition(decodeURIComponent(path.slice("competition/".length)));
    if (path === "auth/login") return await login(body);

    // --- PLAYER ACCOUNTS / AUTH ---
    if (path === "auth/register" && method === "POST") return await registerPlayer(body);
    if (path === "auth/set-password" && method === "POST") return await setPlayerPassword(body);
    if (path === "auth/login-player" && method === "POST") return await loginPlayer(body);
    if (path === "auth/claims" && method === "GET") return await listAccountClaims(params);
    if (path === "auth/claims/resolve" && method === "POST") return gate(SUPER) || await resolveAccountClaim(body);
    if (path === "players/me" && method === "PUT") return await updateOwnProfile(body);

    // --- PLAYER ACCOUNTS (Supabase Auth: self-service profiles) ---
    if (path === "account/me" && method === "GET") return await accountMe(params);
    if (path === "account/register-new" && method === "POST") return await accountRegisterNew(body);
    if (path === "account/claim" && method === "POST") return await accountClaim(body);
    // Passwordless sign-in (Phase 1 claim campaign): magic link + 6-digit code,
    // marketing consent, and claim / register for an already-signed-in user.
    if (path === "account/magic-link" && method === "POST") return await accountMagicLink(body);
    if (path === "account/consent" && method === "POST") return await accountConsent(body);
    if (path === "account/claim-session" && method === "POST") return await accountClaimSession(body);
    if (path === "account/register-session" && method === "POST") return await accountRegisterSession(body);
    if (path === "funnel" && method === "POST") return await funnelLog(body);
    if (path === "funnel/stats" && method === "GET") return await funnelStats(params);
    if (path === "email/overview" && method === "GET") return await emOverview(params);
    if (path === "email/preview" && method === "POST") return await emPreview(body);
    if (path === "email/save" && method === "POST") return await emSave(body);
    if (path === "email/sync" && method === "POST") return await emSync(body);
    if (path === "email/test" && method === "POST") return await emTest(body);
    if (path === "email/send" && method === "POST") return await emSend(body);
    if (path === "email/optin" && method === "POST") return await emOptin(body);
    if (path === "account/change-password" && method === "POST") return await accountChangePassword(body);
    if (path === "account/forgot" && method === "POST") return await accountForgot(body);
    if (path === "account/profile" && method === "PUT") return await accountProfile(body);
    if (path === "account/claims" && method === "GET") return await accountClaimsList(params);
    if (path === "account/claims/resolve" && method === "POST") return await accountClaimsResolve(body);
    if (path === "account/name-request" && method === "POST") return await submitNameRequest(body);
    if (path === "account/name-requests" && method === "GET") return await listNameRequests(params);
    if (path === "account/name-requests/resolve" && method === "POST") return await resolveNameRequest(body);

    if (path === "players" && method === "GET") return await cached60("players:" + JSON.stringify(params || {}), () => getPlayers(params));
    if (path === "players" && method === "POST") return gate() || await addPlayer(body);
    if (path === "players/update" && method === "PUT") return gate() || await updatePlayer(body);
    if (path === "players/claim" && method === "POST") return await claimProfile(body);
    if (path === "players/sync-clubs" && method === "POST") return gate(SUPER) || await syncPlayerClubs();
    if (path === "players/edit-request" && method === "POST") return await submitEditRequest(body);
    if (path === "players/check-name" && method === "GET") return await checkPlayerName(params);
    if (path === "players/register" && method === "POST") return await registerNewPlayer(body);
    if (path === "players/edit-requests" && method === "GET") return await listEditRequests(params);
    if (path === "players/edit-requests/resolve" && method === "POST") return gate() || await resolveEditRequest(body);
    if (path === "players/delete" && method === "POST") return await deletePlayer(body);
    // Superadmin-only: full registration + contact record per player (PII: email,
    // marketing consent). Must be matched BEFORE the generic players/<name> GET.
    if (path === "players/registrations" && method === "GET") return gate(SUPER) || await getPlayerRegistrations();
    if (path.startsWith("players/") && path.endsWith("/matches") && method === "GET") {
      return await getPlayerMatches(decodeURIComponent(path.replace("players/", "").replace("/matches", "")));
    }
    if (path.startsWith("players/") && method === "GET") {
      const name = decodeURIComponent(path.replace("players/", ""));
      return await getPlayerDetail(name);
    }

    if (path === "venues" && method === "GET") return await getVenues();
    if (path === "venues" && method === "POST") return gate(SUPER) || await addVenue(body);
    if (path === "venues/update" && method === "PUT") {
      // Venue admins may only edit their own venue; superadmin edits any.
      const vk = verifyAdminKey((body && body.adminKey) || params.key);
      if (!vk) return respond(401, ADMIN_KEY_DENIED);
      if (vk.role !== "superadmin" && String(vk.venue || "").trim().toLowerCase() !== String((body && body.name) || "").trim().toLowerCase()) return respond(403, { error: "Bukan venue Anda" });
      return await updateVenue(body);
    }
    if (path === "venues/delete" && method === "POST") return await deleteVenue(body);
    if (path === "venues/display" && method === "POST") return gate(SUPER) || await setVenueDisplay(body);
    if (path.startsWith("venues/") && path.endsWith("/matches") && method === "GET") {
      const v = decodeURIComponent(path.replace("venues/", "").replace("/matches", ""));
      return await getVenueMatches(v, params);
    }
    if (path.startsWith("venues/") && path.endsWith("/matches") && method === "POST") {
      const v = decodeURIComponent(path.replace("venues/", "").replace("/matches", ""));
      return await addVenueMatch(v, body);
    }
    if (path.startsWith("venues/") && path.endsWith("/ranking") && method === "GET") {
      const v = decodeURIComponent(path.replace("venues/", "").replace("/ranking", ""));
      return await getVenueWeeklyRanking(v, params);
    }
    if (path.startsWith("venues/") && path.endsWith("/monthly") && method === "GET") {
      const v = decodeURIComponent(path.replace("venues/", "").replace("/monthly", ""));
      return await getVenueMonthly(v, params);
    }
    if (path.startsWith("venues/") && path.endsWith("/sessions") && method === "GET") {
      const v = decodeURIComponent(path.replace("venues/", "").replace("/sessions", ""));
      return await getVenueSessions(v, params);
    }

    if (path === "sessions" && method === "POST") return gate() || await saveSession(body);
    if (path === "sessions" && method === "GET") return await listSessions(params);

    // --- WAVE 1 (calendar) ---
    // Profile claim reuses the existing moderated flow (players/edit-request,
    // players/register), so approvals surface in the admin "Edit Requests" screen.
    if (path === "schedule" && method === "GET") return await getSchedule(params);
    if (path === "schedule/all" && method === "GET") return await getScheduleAll();
    if (path === "schedule" && method === "POST") return await saveScheduleRow(body);
    if (path === "schedule/delete" && method === "POST") return await deleteScheduleRow(body);

    // --- VENUE PAGE + SESSION BOOKINGS (waiting list → approval → confirmed) ---
    if (path.startsWith("venue/page/") && method === "GET") return await getVenuePage(decodeURIComponent(path.replace("venue/page/", "")), params);
    if (path === "venue/book" && method === "POST") return await bookSession(body);
    if (path === "liga/sessions" && method === "GET") return await ligaSessions(params);
    if (path === "liga/check" && method === "POST") return await ligaCheck(body);
    if (path === "account/activity" && method === "GET") return await accountActivity(params);
    if (path === "regular/list" && method === "GET") return await rmList(params);
    if (path === "regular/create" && method === "POST") return await rmCreate(body);
    if (["regular/join", "regular/leave", "regular/remove", "regular/cancel", "regular/add"].includes(path) && method === "POST") return await rmMembership(path.slice(8), body);
    if (path === "regular/submit" && method === "POST") return await rmSubmit(body);
    if ((path === "regular/confirm" || path === "regular/dispute") && method === "POST") return await rmConfirm(path.slice(8), body);
    if (path === "regular/approvals" && method === "GET") return gate(SUPER) || await rmApprovals();
    if ((path === "regular/approve" || path === "regular/reject") && method === "POST") {
      const adm = verifyAdminKey((body && body.adminKey) || params.key, SUPER);
      if (!adm) return respond(401, ADMIN_KEY_DENIED);
      return await rmReview(path.slice(8), body, adm);
    }
    if (path.startsWith("regular/") && method === "GET") return await rmDetail(decodeURIComponent(path.slice(8)), params);
    if (path === "liga/players" && method === "GET") return await ligaPlayerSearch(params);
    if (path === "venue/booking/cancel" && method === "POST") return await cancelBooking(body);
    if (path === "venue/bookings" && method === "GET") return await listVenueBookings(params);
    if (path === "venue/booking/decide" && method === "POST") return await decideBooking(body);
    if (path.startsWith("venue/session/") && path.endsWith("/confirmed") && method === "GET") return await getSessionConfirmed(decodeURIComponent(path.replace("venue/session/", "").replace("/confirmed", "")), params);
    if (path.startsWith("venue/ics/") && method === "GET") return await bookingIcs(decodeURIComponent(path.replace("venue/ics/", "")));

    if (path === "elo/latest" && method === "GET") return await getLatestElo();
    if (path === "elo/history" && method === "GET") return await getEloHistory(params.player);
    if (path === "elo/leaderboard" && method === "GET") return withCdnCache(await cached60("leaderboard:" + JSON.stringify(params || {}), () => getNationalLeaderboard(params)), 60, 300);
    if (path === "home-summary" && method === "GET") return withCdnCache(await cached60("home-summary", getHomeSummary), 60, 300);
    if (path === "elo/record-match" && method === "POST") return gate(SUPER) || await recordManualMatch(body);
    if (path === "elo/import-matches" && method === "POST") return gate(SUPER) || await importMatches(body);
    if (path === "elo/set-level" && method === "POST") return gate(SUPER) || await setPlayerLevel(body);

    if (path === "parse" && method === "POST") return await parseAmericanoUrl(body);

    if (path === "admins" && method === "GET") return await getAdmins();
    if (path === "admins" && method === "POST") return gate(SUPER) || await addAdmin(body);
    if (path === "admins/delete" && method === "POST") return await deleteAdmin(body);

    // --- Superadmin: leads inbox (read the self-bootstrapping lead tabs) ---
    if (path === "venue-leads" && method === "GET") return await listVenueLeads();
    if (path === "tournament-leads" && method === "GET") return await listTournamentLeads();
    // --- VENUE ONBOARDING (lead → approve → set info + password → login) ---
    if (path === "venue-leads/approve" && method === "POST") return gate(SUPER) || await approveVenueLead(body);
    if (path === "venue-leads/reject" && method === "POST") return gate(SUPER) || await rejectVenueLead(body);
    if (path === "venue/onboard" && method === "GET") return await venueOnboardVerify(params);
    if (path === "venue/onboard" && method === "POST") return await venueOnboardSubmit(body);
    if (path === "venue/forgot" && method === "POST") return await venueForgot(body);
    if (path === "venue/reset" && method === "GET") return await venueResetVerify(params);
    if (path === "venue/reset" && method === "POST") return await venueResetSubmit(body);
    if (path === "venue/change-password" && method === "POST") return await venueChangePassword(body);

    // --- TOURNAMENT ROUTES (Phase 1) ---
    if (path === "tournament/event" && method === "POST") return await tCreateEvent(body);
    if (path === "tournament/events" && method === "GET") return await tListEvents();
    if (path.startsWith("tournament/event/") && path.endsWith("/schedule") && method === "POST") {
      return await tScheduleEvent(decodeURIComponent(path.replace("tournament/event/", "").replace("/schedule", "")), body);
    }
    if (path.startsWith("tournament/event/") && path.endsWith("/finalize-elo") && method === "POST") {
      return gate() || await tFinalizeElo(decodeURIComponent(path.replace("tournament/event/", "").replace("/finalize-elo", "")), body && body.force);
    }
    if (path.startsWith("tournament/event/") && path.endsWith("/public") && method === "GET") {
      const live = params.live === "1" || params.live === "true";
      return await tPublicEvent(decodeURIComponent(path.replace("tournament/event/", "").replace("/public", "")), { live });
    }
    if (path.startsWith("tournament/event/") && path.endsWith("/schedule") && method === "GET") {
      return await tGetEventSchedule(decodeURIComponent(path.replace("tournament/event/", "").replace("/schedule", "")));
    }
    if (path === "tournament/list" && method === "GET") return await tListTournaments(params);
    if (path === "tournament" && method === "POST") return await tCreateTournament(body);
    if (path === "tournament/entrant" && method === "PUT") return await tUpdateEntrant(body);
    if (path === "tournament/match" && method === "PUT") return await tUpdateMatchScore(body);
    if (path === "tournament/playoff/match" && method === "PUT") return await tUpdatePlayoffScore(body);
    if (path === "tournament/match/meta" && method === "PUT") return await tUpdateMatchMeta(body);
    if (path.startsWith("tournament/event/") && path.endsWith("/remap-courts") && method === "POST") {
      return await tRemapCourts(decodeURIComponent(path.replace("tournament/event/", "").replace("/remap-courts", "")), body);
    }
    if (path === "tournament/repair-match-ids" && method === "POST") return await tRepairMatchIds(body);
    if (path === "tournament/recap" && method === "POST") return await tRecap(body);
    if (path.startsWith("tournament/") && path.endsWith("/playoff") && method === "POST") {
      return await tGeneratePlayoff(decodeURIComponent(path.replace("tournament/", "").replace("/playoff", "")), body);
    }
    if (path.startsWith("tournament/") && path.endsWith("/import") && method === "POST") {
      return await tImport(decodeURIComponent(path.replace("tournament/", "").replace("/import", "")));
    }
    if (path.startsWith("tournament/") && path.endsWith("/draw") && method === "POST") {
      return await tDrawGroups(decodeURIComponent(path.replace("tournament/", "").replace("/draw", "")));
    }
    if (path.startsWith("tournament/") && path.endsWith("/groups") && method === "GET") {
      return await tGetGroups(decodeURIComponent(path.replace("tournament/", "").replace("/groups", "")));
    }
    if (path.startsWith("tournament/") && path.endsWith("/matches") && method === "GET") {
      return await tListMatches(decodeURIComponent(path.replace("tournament/", "").replace("/matches", "")));
    }
    if (path.startsWith("tournament/") && path.endsWith("/entrants") && method === "GET") {
      return await tListEntrants(decodeURIComponent(path.replace("tournament/", "").replace("/entrants", "")));
    }
    if (path.startsWith("tournament/") && path.endsWith("/standings") && method === "GET") {
      return await tGetStandings(decodeURIComponent(path.replace("tournament/", "").replace("/standings", "")));
    }
    if (path.startsWith("tournament/") && path.endsWith("/playoff") && method === "GET") {
      return await tGetPlayoff(decodeURIComponent(path.replace("tournament/", "").replace("/playoff", "")));
    }
    if (path.startsWith("tournament/") && method === "GET") {
      return await tGetTournament(decodeURIComponent(path.replace("tournament/", "")));
    }

    // --- REGISTRATION (configurable multi-tournament forms) ---
    if (path === "reg/forms" && method === "GET") return await regListForms();
    if (path === "reg/form" && method === "POST") return await regSaveForm(body);
    if (path.startsWith("reg/form/") && path.endsWith("/delete") && method === "POST")
      return verifyAdminKey(body && body.adminKey)
        ? await regDeleteForm(decodeURIComponent(path.replace("reg/form/", "").replace("/delete", "")))
        : respond(401, ADMIN_KEY_DENIED);
    if (path.startsWith("reg/form/") && method === "GET")
      return await regGetForm(decodeURIComponent(path.replace("reg/form/", "")));
    if (path.startsWith("reg/submit/") && method === "POST")
      return await regSubmit(decodeURIComponent(path.replace("reg/submit/", "")), body);
    if (path.startsWith("reg/registrations/") && method === "GET")
      return await regListRegistrations(decodeURIComponent(path.replace("reg/registrations/", "")));

    // --- DEDUP + SEED AGENT (AI-assisted) ---
    if (path === "dedup/players-scan" && method === "GET") return await ddPlayersScan();
    if (path === "dedup/match" && method === "POST") return gate() || await ddMatch(body);
    if (path === "dedup/apply" && method === "POST") return gate() || await ddApply(body);
    if (path === "dedup/merge" && method === "POST") return gate(SUPER) || await ddMerge(body);

    // --- RECAP TURNAMEN OTOMATIS ---
    if (path === "recap/list" && method === "GET") return await recapList();
    if (path.startsWith("recap/") && method === "GET")
      return await recapBuild(decodeURIComponent(path.replace("recap/", "")));

    // --- RANKED EVENT (36-player two-phase tiered Mexicano, fixed-time) ---
    if (path === "re/events" && method === "GET") return await reListEvents();
    if (path === "re/event" && method === "POST") return await reCreateEvent(body);
    if (path.startsWith("re/event/") && path.endsWith("/wave") && method === "POST")
      return await reGenerateWave(decodeURIComponent(path.replace("re/event/", "").replace("/wave", "")), body);
    if (path.startsWith("re/event/") && path.endsWith("/score") && method === "POST")
      return await reSubmitScore(decodeURIComponent(path.replace("re/event/", "").replace("/score", "")), body);
    if (path.startsWith("re/event/") && path.endsWith("/claim") && method === "POST")
      return await reClaim(decodeURIComponent(path.replace("re/event/", "").replace("/claim", "")), body);
    if (path.startsWith("re/event/") && path.endsWith("/roster") && method === "POST")
      return await reRoster(decodeURIComponent(path.replace("re/event/", "").replace("/roster", "")), body);
    if (path.startsWith("re/event/") && path.endsWith("/swap") && method === "POST")
      return await reSwapPlayer(decodeURIComponent(path.replace("re/event/", "").replace("/swap", "")), body);
    if (path.startsWith("re/event/") && path.endsWith("/purge") && method === "POST")
      return gate(SUPER) || await rePurge(decodeURIComponent(path.replace("re/event/", "").replace("/purge", "")), body);
    if (path.startsWith("re/event/") && path.endsWith("/rebuild-elo") && method === "POST")
      return gate(SUPER) || await reRebuildElo(decodeURIComponent(path.replace("re/event/", "").replace("/rebuild-elo", "")));
    if (path.startsWith("re/event/") && path.endsWith("/finish") && method === "POST")
      return gate() || await reFinishEvent(decodeURIComponent(path.replace("re/event/", "").replace("/finish", "")));
    if (path.startsWith("re/event/") && path.endsWith("/ranking") && method === "GET")
      return await reRanking(decodeURIComponent(path.replace("re/event/", "").replace("/ranking", "")));
    if (/^re\/event\/[^/]+\/scorer\/[^/]+$/.test(path) && method === "GET") {
      const seg = path.replace("re/event/", "").split("/");
      return await reScorerView(decodeURIComponent(seg[0]), seg[2]);
    }
    if (/^re\/event\/[^/]+\/player\/[^/]+$/.test(path) && method === "GET") {
      const seg = path.replace("re/event/", "").split("/");
      return await rePlayerView(decodeURIComponent(seg[0]), decodeURIComponent(seg[2]));
    }
    if (path.startsWith("re/event/") && method === "GET")
      return await reGetEvent(decodeURIComponent(path.replace("re/event/", "")));

    return respond(404, { error: "Route not found", route: path });
  } catch (err) {
    console.error("Function error:", err);
    return respond(500, { error: err.message });
  }
};

// ==============================================================
// 2. VERCEL ADAPTER (JEMBATAN UNTUK HOSTING VERCEL)
// ==============================================================
// ==============================================================
// PLAYER ACCOUNTS — Supabase Auth-backed self-service profiles.
// These endpoints talk to Supabase directly (PostgREST + GoTrue) with the
// service key, and verify the caller by their Supabase access token. Players
// sign up via Supabase Auth (client side), request to claim an existing player
// row (admin-approved), then edit their own profile.
// ==============================================================
function supaUrl() { return String(process.env.SUPABASE_URL || "").replace(/\/+$/, ""); }
function supaKey() { return process.env.SUPABASE_SERVICE_KEY || ""; }
async function supaRest(method, pathq, body, prefer) {
  const r = await fetch(`${supaUrl()}/rest/v1/${pathq}`, {
    method,
    headers: { apikey: supaKey(), Authorization: `Bearer ${supaKey()}`, "Content-Type": "application/json", Prefer: prefer || (method === "POST" ? "return=representation" : "return=minimal") },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`Supabase ${method} ${pathq} -> ${r.status}: ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
// Verify a Supabase user access token; returns { id, email } or null.
async function supaVerifyUser(token) {
  if (!token) return null;
  try {
    const r = await fetch(`${supaUrl()}/auth/v1/user`, { headers: { apikey: supaKey(), Authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    const u = await r.json();
    return u && u.id ? { id: u.id, email: u.email || "" } : null;
  } catch (e) { return null; }
}
const PROFILE_FIELDS = ["display_name", "ig", "gender", "region", "clubs", "photo_url"];
function supaAnonKey() { return process.env.SUPABASE_ANON_KEY || ""; }
// Supabase Auth admin API (service key). e.g. supaAdmin("POST","users",{...}).
async function supaAdmin(method, path, body) {
  const r = await fetch(`${supaUrl()}/auth/v1/admin/${path}`, {
    method, headers: { apikey: supaKey(), Authorization: `Bearer ${supaKey()}`, "Content-Type": "application/json" },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch (e) {}
  if (!r.ok) throw new Error((d && (d.msg || d.error_description || d.error || d.message)) || `admin ${path} ${r.status}: ${t.slice(0, 150)}`);
  return d;
}
// Public sign-up via GoTrue (sends the confirmation email). Uses the anon key.
async function supaSignupEmail(email, password, data, redirectTo) {
  const q = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : "";
  const r = await fetch(`${supaUrl()}/auth/v1/signup${q}`, {
    method: "POST", headers: { apikey: supaAnonKey(), "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, data: data || {} }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.msg || d.error_description || d.error || d.message || `signup ${r.status}`);
  const u = d.user || d;
  return { id: u && u.id, email: (u && u.email) || email };
}
function playerSlug(name) { return String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, ""); }
function passportUrl(name) { return `${appBaseUrl()}/player/${playerSlug(name)}`; }

// Register a brand-new player: creates the login account (confirmation email) +
// a new player row. New players are UNRATED until the host sets their level at
// the first recorded match — so no ELO_Log row is written here.
async function accountRegisterNew(body) {
  const b = body || {};
  const name = String(b.name || "").trim();
  const email = normEmail(b.email);
  const password = String(b.password || "");
  if (!name) return respond(400, { error: "Nama wajib diisi" });
  if (!validEmail(email)) return respond(400, { error: "Email tidak valid" });
  if (password.length < 6) return respond(400, { error: "Password minimal 6 karakter" });
  const exists = await supaRest("GET", `players?name=eq.${encodeURIComponent(name)}&select=name&limit=1`);
  if (exists && exists.length) return respond(409, { error: "Nama sudah terdaftar di Trekkr — silakan klaim profil itu.", claim: true });
  let photoUrl = "";
  if (b.photo) { try { photoUrl = await uploadImage(b.photo, `profile_${playerSlug(name)}_${Date.now()}.jpg`); } catch (e) {} }
  let user;
  try { user = await supaSignupEmail(email, password, { player_name: name }, `${appBaseUrl()}/login`); }
  catch (e) { return respond(400, { error: /registered|already/i.test(e.message) ? "Email ini sudah dipakai. Silakan login." : ("Gagal membuat akun: " + e.message) }); }
  const gender = String(b.gender || "").trim().toUpperCase() === "F" ? "F" : "M";
  // Seed placement estimate — SEED ONLY: dipakai buat kualitas matchmaking di
  // sesi kalibrasi awal, BUKAN ELO/tier resmi. Whitelist ke nilai anchor yang
  // dikenal (kosong = "nggak yakin"/tak diisi → biar host yang nge-seed).
  const SEED_ALLOWED = ["900", "1000", "1500"];
  const seedEstimate = SEED_ALLOWED.includes(String(b.seedEstimate || "").trim()) ? String(b.seedEstimate).trim() : "";
  const now = new Date().toISOString();
  const playerRow = {
    name, ig: String(b.ig || "").trim(), verified: "FALSE", display_name: name,
    gender, region: String(b.region || "").trim(), photo_url: ibbHostFix(photoUrl),
    clubs: "", created_at: now, user_id: user.id,
  };
  if (seedEstimate) playerRow.seed_estimate = seedEstimate;
  try {
    await supaRest("POST", "players", [playerRow], "return=minimal");
  } catch (e) {
    // Fallback tahan-urutan: kalau migration 10 (kolom seed_estimate) belum
    // jalan di DB, jangan gagalkan registrasi — ulangi tanpa field seed.
    if (seedEstimate && /seed_estimate/i.test(String(e && e.message))) {
      delete playerRow.seed_estimate;
      await supaRest("POST", "players", [playerRow], "return=minimal");
    } else throw e;
  }
  return respond(200, { ok: true });
}

// Player changes their own password (must be logged in).
async function accountChangePassword(body) {
  const token = body && body.token;
  const np = String((body && body.new_password) || "");
  const user = await supaVerifyUser(token);
  if (!user) return respond(401, { error: "Silakan login dulu" });
  if (np.length < 6) return respond(400, { error: "Password minimal 6 karakter" });
  const r = await fetch(`${supaUrl()}/auth/v1/user`, {
    method: "PUT", headers: { apikey: supaAnonKey(), Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ password: np }),
  });
  if (!r.ok) { const t = await r.text(); return respond(400, { error: "Gagal ganti password: " + t.slice(0, 120) }); }
  return respond(200, { ok: true });
}

// Player forgot-password: email a BRANDED reset link (via Brevo) using a
// Supabase-generated one-time recovery link. Clicking it lands on /reset, which
// sets the new password. Always returns ok so we never reveal whether an email
// is registered.
async function accountForgot(body) {
  const email = normEmail(body && body.email);
  if (!validEmail(email)) return respond(200, { ok: true });
  try {
    const redirectTo = `${appBaseUrl()}/reset`;
    const gl = await supaAdmin("POST", "generate_link", { type: "recovery", email, redirect_to: redirectTo });
    const link = (gl && (gl.action_link || (gl.properties && gl.properties.action_link))) || "";
    if (link) {
      try { await sendBrevoEmail(email, "Reset your Trekkr password 🎾", tplPlayerReset(link)); }
      catch (e) { console.error("[account] reset email:", e.message); }
    }
  } catch (e) { /* unknown email / GoTrue error — stay silent to avoid leaking */ }
  return respond(200, { ok: true });
}

async function accountMe(params) {
  const user = await supaVerifyUser(params && params.token);
  if (!user) return respond(401, { error: "Belum login" });
  const rows = await supaRest("GET", `players?user_id=eq.${user.id}&select=name,ig,display_name,gender,region,photo_url,clubs,verified,tournaments,winner_at&limit=1`);
  const player = (rows && rows[0]) || null;
  let claim = null;
  if (!player) {
    const cr = await supaRest("GET", `profile_claims?user_id=eq.${user.id}&order=created_at.desc&limit=1&select=player_name,status,created_at`);
    claim = (cr && cr[0]) || null;
  }
  // A pending full-name change (so the app can show "Name change pending review").
  let pendingName = null;
  if (player) {
    try {
      const nr = await supaRest("GET", `name_change_requests?user_id=eq.${user.id}&status=eq.pending&order=created_at.desc&limit=1&select=new_name,created_at`);
      pendingName = (nr && nr[0] && nr[0].new_name) || null;
    } catch (e) { /* table missing / transient — treat as no pending request */ }
  }
  return respond(200, { email: user.email, player, claim, pendingName });
}

// Claim an existing player profile: creates the login account now (email +
// password, no confirmation email — admin approval is the gate) and queues a
// pending claim for admin moderation.
async function accountClaim(body) {
  const b = body || {};
  const wanted = String(b.player_name || "").trim();
  const email = normEmail(b.email);
  const password = String(b.password || "");
  if (!wanted) return respond(400, { error: "Nama pemain wajib dipilih" });
  if (!validEmail(email)) return respond(400, { error: "Email tidak valid" });
  if (password.length < 6) return respond(400, { error: "Password minimal 6 karakter" });
  const pl = await supaRest("GET", `players?name=eq.${encodeURIComponent(wanted)}&select=name,user_id&limit=1`);
  if (!pl || !pl.length) return respond(404, { error: "Pemain tidak ditemukan" });
  if (pl[0].user_id) return respond(400, { error: "Profil ini sudah diklaim akun lain" });
  let user;
  try { user = await supaAdmin("POST", "users", { email, password, email_confirm: false }); }
  catch (e) { return respond(400, { error: /registered|already|exist/i.test(e.message) ? "Email ini sudah dipakai. Kalau itu akunmu, login lalu ajukan klaim." : ("Gagal membuat akun: " + e.message) }); }
  await supaRest("POST", "profile_claims", [{ user_id: user.id, email, player_name: pl[0].name, status: "pending" }], "return=minimal");
  await notifyOwner(
    `🙋 New profile claim: ${pl[0].name}`,
    `<h2>A player wants to claim a profile</h2>` +
    `<p><b>Player:</b> ${escHtml(pl[0].name)}<br>` +
    `<b>Claim email:</b> ${escHtml(email)}</p>` +
    `<p>Review &amp; approve in the superadmin console.</p>`
  );
  return respond(200, { ok: true });
}

// ── Passwordless sign-in (magic link + one-time code) ──
// Emails a branded one-time sign-in link (and the matching 6-digit code) via
// Brevo, using a Supabase-generated magic link. The account is created on first
// use, so this doubles as sign-up. Always answers ok (never reveals whether an
// email already has an account) and is throttled per address.
const MAGIC_WINDOW_MS = 60 * 60 * 1000, MAGIC_MAX_PER_WINDOW = 5, MAGIC_MIN_GAP_MS = 45 * 1000;
async function accountMagicLink(body) {
  const b = body || {};
  const email = normEmail(b.email);
  if (!validEmail(email)) return respond(400, { error: "Email tidak valid" });
  // Throttle: max 5 links/hour and one per 45s for the same address.
  try {
    const since = new Date(Date.now() - MAGIC_WINDOW_MS).toISOString();
    const recent = await supaRest("GET", `auth_link_log?email=eq.${encodeURIComponent(email)}&sent_at=gte.${encodeURIComponent(since)}&select=sent_at&order=sent_at.desc`);
    if (recent && recent.length) {
      if (recent.length >= MAGIC_MAX_PER_WINDOW) return respond(429, { error: "Terlalu banyak permintaan. Coba lagi dalam 1 jam." });
      if (Date.now() - new Date(recent[0].sent_at).getTime() < MAGIC_MIN_GAP_MS) return respond(429, { error: "Tunggu sebentar sebelum minta link lagi (±1 menit)." });
    }
  } catch (e) { console.error("[magic] throttle check:", e.message); }
  const redirectTo = `${appBaseUrl()}/login`;
  const gen = () => supaAdmin("POST", "generate_link", { type: "magiclink", email, redirect_to: redirectTo });
  let gl;
  try { gl = await gen(); }
  catch (e) {
    // Older GoTrue: magic links need an existing user — create it, then retry.
    if (!/not.?found|no user|user.*exist/i.test(e.message)) { console.error("[magic] generate:", e.message); return respond(502, { error: "Gagal membuat link masuk. Coba lagi." }); }
    try { await supaAdmin("POST", "users", { email, email_confirm: false }); gl = await gen(); }
    catch (e2) { console.error("[magic] create+generate:", e2.message); return respond(502, { error: "Gagal membuat link masuk. Coba lagi." }); }
  }
  const props = (gl && gl.properties) || gl || {};
  const link = props.action_link || "";
  const code = String(props.email_otp || "").trim();
  const userId = (gl && (gl.id || (gl.user && gl.user.id))) || "";
  if (!link) return respond(502, { error: "Gagal membuat link masuk. Coba lagi." });
  try { await sendBrevoEmail(email, code ? `Kode masuk Trekkr: ${code}` : "Link masuk Trekkr 🎾", tplMagicLink(link, code)); }
  catch (e) { console.error("[magic] send:", e.message); return respond(502, { error: "Email gagal dikirim. Coba lagi sebentar lagi." }); }
  try { await supaRest("POST", "auth_link_log", [{ email }], "return=minimal"); } catch (e) {}
  if (userId && b.marketing !== undefined) {
    try { await saveConsent(userId, email, !!b.marketing, String(b.source || "magic-link")); } catch (e) { console.error("[magic] consent:", e.message); }
  }
  return respond(200, { ok: true });
}

// Marketing consent (UU PDP): one row per account, latest choice wins.
async function saveConsent(userId, email, marketing, source) {
  const now = new Date().toISOString();
  await supaRest("POST", "account_consents?on_conflict=user_id", [{
    user_id: userId, email: email || null, marketing: !!marketing, source: String(source || "").slice(0, 40),
    consented_at: marketing ? now : null, updated_at: now,
  }], "resolution=merge-duplicates,return=minimal");
}
async function accountConsent(body) {
  const user = await supaVerifyUser(body && body.token);
  if (!user) return respond(401, { error: "Silakan login dulu" });
  await saveConsent(user.id, user.email, !!(body && body.marketing), (body && body.source) || "web");
  return respond(200, { ok: true });
}

// Claim an existing profile for an account that is ALREADY signed in (Google or
// magic link) — no password involved. Same admin-review gate as accountClaim.
async function accountClaimSession(body) {
  const user = await supaVerifyUser(body && body.token);
  if (!user) return respond(401, { error: "Silakan login dulu" });
  const wanted = String((body && body.player_name) || "").trim();
  if (!wanted) return respond(400, { error: "Nama pemain wajib dipilih" });
  const mine = await supaRest("GET", `players?user_id=eq.${user.id}&select=name&limit=1`);
  if (mine && mine.length) return respond(400, { error: `Akun ini sudah terhubung ke profil ${mine[0].name}.` });
  const pl = await supaRest("GET", `players?name=eq.${encodeURIComponent(wanted)}&select=name,user_id&limit=1`);
  if (!pl || !pl.length) return respond(404, { error: "Pemain tidak ditemukan" });
  if (pl[0].user_id) return respond(400, { error: "Profil ini sudah diklaim akun lain" });
  // Optional profile changes (photo, display name, …) filed with the claim; they are
  // applied only when an admin approves it.
  let updates = null;
  try { updates = await claimUpdatesFrom(body && body.updates, pl[0].name); }
  catch (e) { return respond(500, { error: "Gagal mengunggah foto: " + e.message }); }
  const open = await supaRest("GET", `profile_claims?user_id=eq.${user.id}&status=eq.pending&select=id,player_name&limit=1`);
  if (open && open.length) {
    if (open[0].player_name === pl[0].name) {
      if (updates) await supaRest("PATCH", `profile_claims?id=eq.${open[0].id}`, { updates });
      return respond(200, { ok: true, pending: true });
    }
    return respond(400, { error: `Kamu masih punya klaim yang sedang ditinjau (${open[0].player_name}).` });
  }
  await supaRest("POST", "profile_claims", [{ user_id: user.id, email: user.email, player_name: pl[0].name, status: "pending", updates }], "return=minimal");
  await notifyOwner(
    `🙋 New profile claim: ${pl[0].name}`,
    `<h2>A player wants to claim a profile</h2>` +
    `<p><b>Player:</b> ${escHtml(pl[0].name)}<br>` +
    `<b>Claim email:</b> ${escHtml(user.email)} (verified sign-in)</p>` +
    `<p>Review &amp; approve in the superadmin console.</p>`
  );
  return respond(200, { ok: true });
}
// Whitelisted profile edits a claimant may file; the photo is uploaded now and kept as a URL.
async function claimUpdatesFrom(u, playerName) {
  if (!u || typeof u !== "object") return null;
  const out = {};
  const txt = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
  if (u.display_name != null && txt(u.display_name, 60)) out.display_name = txt(u.display_name, 60);
  if (u.gender != null) { const g = txt(u.gender, 1).toUpperCase(); if (g === "M" || g === "F") out.gender = g; }
  if (u.region != null && txt(u.region, 60)) out.region = txt(u.region, 60);
  if (u.ig != null && txt(u.ig, 40)) out.ig = txt(u.ig, 40).replace(/^@+/, "");
  if (u.photo) {
    const url = await uploadImage(u.photo, `profile_${playerSlug(playerName)}_${Date.now()}.jpg`);
    if (url) out.photo_url = ibbHostFix(url);
  }
  return Object.keys(out).length ? out : null;
}

// Create a NEW player profile for an account that is already signed in. The
// email is already verified by the sign-in itself, so the profile links now.
async function accountRegisterSession(body) {
  const b = body || {};
  const user = await supaVerifyUser(b.token);
  if (!user) return respond(401, { error: "Silakan login dulu" });
  const name = String(b.name || "").trim().replace(/\s+/g, " ");
  if (name.length < 2) return respond(400, { error: "Nama wajib diisi" });
  if (name.length > 60) return respond(400, { error: "Nama terlalu panjang" });
  const mine = await supaRest("GET", `players?user_id=eq.${user.id}&select=name&limit=1`);
  if (mine && mine.length) return respond(400, { error: `Akun ini sudah terhubung ke profil ${mine[0].name}.` });
  const exists = await supaRest("GET", `players?name=eq.${encodeURIComponent(name)}&select=name&limit=1`);
  if (exists && exists.length) return respond(409, { error: "Nama sudah terdaftar di Trekkr — silakan klaim profil itu.", claim: true });
  let photoUrl = "";
  if (b.photo) { try { photoUrl = await uploadImage(b.photo, `profile_${playerSlug(name)}_${Date.now()}.jpg`); } catch (e) {} }
  const SEED_ALLOWED = ["900", "1000", "1500"];
  const seedEstimate = SEED_ALLOWED.includes(String(b.seedEstimate || "").trim()) ? String(b.seedEstimate).trim() : "";
  const playerRow = {
    name, ig: String(b.ig || "").trim().replace(/^@+/, ""), verified: "FALSE", display_name: name,
    gender: String(b.gender || "").trim().toUpperCase() === "F" ? "F" : "M",
    region: String(b.region || "").trim(), photo_url: ibbHostFix(photoUrl),
    clubs: "", created_at: new Date().toISOString(), user_id: user.id,
  };
  if (seedEstimate) playerRow.seed_estimate = seedEstimate;
  await supaRest("POST", "players", [playerRow], "return=minimal");
  return respond(200, { ok: true, name });
}

async function accountProfile(body) {
  const user = await supaVerifyUser(body && body.token);
  if (!user) return respond(401, { error: "Silakan login dulu" });
  const rows = await supaRest("GET", `players?user_id=eq.${user.id}&select=name&limit=1`);
  if (!rows || !rows.length) return respond(403, { error: "Akun belum terhubung ke profil (menunggu persetujuan admin)" });
  const u = (body && body.updates) || {};
  const patch = {};
  for (const k of PROFILE_FIELDS) if (u[k] !== undefined) patch[k] = String(u[k] == null ? "" : u[k]);
  // Optional new profile photo (base64 data URL) -> upload then store the URL.
  if (u.photo) {
    try { const url = await uploadImage(u.photo, `profile_${rows[0].name}_${Date.now()}.jpg`); if (url) patch.photo_url = url; }
    catch (e) { return respond(500, { error: "Gagal mengunggah foto: " + e.message }); }
  }
  if (patch.photo_url) patch.photo_url = ibbHostFix(patch.photo_url);
  if (!Object.keys(patch).length) return respond(400, { error: "Tidak ada perubahan" });
  await supaRest("PATCH", `players?user_id=eq.${user.id}`, patch);
  // (No admin notification for profile edits — intentionally quiet.)
  return respond(200, { ok: true });
}

// Kunci admin bertanda tangan HMAC (AUTH_SECRET), dikeluarkan saat login di samping
// token lama (yang tidak ditandatangani). Wajib untuk moderasi akun pemain (klaim &
// ganti nama) dan semua endpoint hapus, supaya tidak bisa dipanggil dengan token palsu.
const ADMIN_KEY_TTL_MS = 12 * 3600 * 1000;
function issueAdminKey(username, role, venue) {
  if (!authSecret()) return "";
  return signSession({ k: "admin", u: String(username || ""), role: String(role || "venue_admin"), venue: String(venue || ""), exp: Date.now() + ADMIN_KEY_TTL_MS });
}
function verifyAdminKey(key, roles) {
  const p = verifySession(key);
  if (!p || p.k !== "admin" || !p.u) return null;
  if (roles && !roles.includes(p.role)) return null;
  return p;
}
const ADMIN_KEY_DENIED = { error: "Sesi admin tidak valid / kedaluwarsa. Silakan logout lalu login ulang." };

// ── Email marketing (superadmin Email tab) ──────────────────────────────────
// Segmen dibangun dari database (akun login, klaim profil, lead TurnamenPadel,
// lead venue), disinkron ke daftar kontak Brevo, lalu dikirim sebagai campaign
// Brevo. Kunci Brevo hanya di server (BREVO_API_KEY). Semua endpoint superadmin,
// kecuali email/optin (publik, ditandatangani HMAC per email).
const EM_KEY = "email1";
const EM_SEGS = {
  A: { label: "Akun login, profil sudah diklaim", brand: "trekkr", list: "Trekkr · Seg A · Akun login" },
  E: { label: "Akun login, belum klaim profil", brand: "trekkr", list: "Trekkr · Seg E · Login tanpa profil" },
  B: { label: "Profil ada, belum diklaim (belum login)", brand: "trekkr", list: "Trekkr · Seg B · Klaim profil" },
  C: { label: "Lead TurnamenPadel", brand: "tp", list: "TurnamenPadel · Seg C · Lead" },
  D: { label: "Lead venue", brand: "trekkr", list: "Trekkr · Seg D · Lead venue" },
};
const EM_ATTRS = ["SEGMENT", "CITY", "LEVEL", "MATCHES", "VENUE", "PASSPORT_URL", "CLAIM_URL", "OPTIN_URL"];
const EM_DEFAULTS = {
  A: { subject: "Cara baru main padel di level kamu", preheader: "Buat match sendiri, ajak pemain selevel, hasilnya masuk rating.",
    heading: "Halo {nama}, ada yang baru di Trekkr",
    body: "Sekarang kamu bisa **membuat match sendiri** di lapangan yang kamu booking, mengajak pemain di level yang sama, dan hasilnya masuk ke rating setelah dikonfirmasi lawan.",
    boxTitle: "Baru di Trekkr", bullets: "➕ Regular Match — buat & bagikan lewat WhatsApp\n⚡ Liga Trekkr — 8 match per malam, sesuai divisi\n📅 Jadwal sesi PlayRank di venue sekitar {kota}",
    buttonLabel: "Cari match minggu ini →", buttonUrl: "https://trekkr.online/#play", note: "Level kamu sekarang: **{level}**.",
    optinText: "Mau tetap dapat kabar dari Trekkr, TurnamenPadel & Trekkr Academy? Klik sekali, berhenti kapan saja.", optinLabel: "Ya, kabari saya" },
  B: { subject: "Profil padel kamu sudah ada — klaim & pasang fotomu", preheader: "{match} match tercatat atas nama kamu. Klaim profilnya, tambah foto & lengkapi datamu.",
    heading: "Halo {nama}, ini profil padel kamu 🎾",
    body: "Trekkr sudah mencatat **{match} match** atas nama kamu dari sesi PlayRank, turnamen, dan liga di venue seperti **{venue}**. Profilnya belum diklaim, jadi foto dan datanya belum bisa kamu atur sendiri.\n\nKlaim sekarang supaya profil ini resmi milikmu — lalu pasang foto dan lengkapi datamu.",
    boxTitle: "3 langkah, kurang dari 2 menit", bullets: "1️⃣ Klik tombol di bawah & masuk dengan email ini (tanpa password)\n2️⃣ Pasang foto & cek datamu — nama tampilan, kota, Instagram — lalu ajukan klaim\n3️⃣ Admin menyetujui, biasanya kurang dari 24 jam — foto & datamu langsung tampil",
    buttonLabel: "Klaim profil saya →", buttonUrl: "{klaim}", note: "Kamu akan dapat email begitu klaim disetujui. Setelah itu kamu juga bisa mengubah foto & data kapan saja lewat Edit profil.",
    optinText: "Mau tetap dapat kabar dari Trekkr, TurnamenPadel & Trekkr Academy? Klik sekali, berhenti kapan saja.", optinLabel: "Ya, kabari saya" },
  C: { subject: "Rencana turnamen padel kamu", preheader: "Hitung ulang biaya, jadwal & jumlah lapangan dalam 1 menit.",
    heading: "Halo {nama}, masih merencanakan turnamen?",
    body: "Kamu pernah memakai kalkulator TurnamenPadel. Sekarang kamu bisa menjalankan turnamennya juga: pendaftaran peserta, drawing, skor live, dan hasil yang langsung tercatat ke ranking pemain.",
    boxTitle: "Yang bisa kamu lakukan", bullets: "🧮 Hitung biaya, durasi & kebutuhan lapangan\n📝 Form pendaftaran & pembayaran peserta\n📺 Skor live & layar TV di venue",
    buttonLabel: "Buka kalkulator turnamen →", buttonUrl: "https://turnamenpadel.com/calculator", note: "",
    optinText: "Mau tetap dapat kabar dari Trekkr, TurnamenPadel & Trekkr Academy? Klik sekali, berhenti kapan saja.", optinLabel: "Ya, kabari saya" },
  D: { subject: "Liga mingguan untuk venue kamu", preheader: "Pemain datang tiap minggu, main 8 match di level yang sama.",
    heading: "Halo {nama}, terima kasih sudah tertarik dengan Trekkr",
    body: "Venue yang sudah memakai Trekkr menjalankan sesi PlayRank dan **Liga Trekkr** — malam liga mingguan per divisi, 8 match per pemain, dengan leaderboard dan promosi tiap bulan.",
    boxTitle: "Untuk venue", bullets: "📊 Halaman venue + leaderboard pemain\n⚡ Liga mingguan dengan pendaftaran online\n🖥️ Admin skor & layar TV gratis",
    buttonLabel: "Lihat simulasi satu bulan Liga →", buttonUrl: "https://liga.trekkr.online/simulasi", note: "",
    optinText: "Mau tetap dapat kabar dari Trekkr, TurnamenPadel & Trekkr Academy? Klik sekali, berhenti kapan saja.", optinLabel: "Ya, kabari saya" },
  E: { subject: "Satu langkah lagi: klaim profil padel kamu & pasang foto", preheader: "Akunmu sudah ada — hubungkan ke profil pemainmu, tambah foto & lengkapi datamu.",
    heading: "Halo {nama}, akun Trekkr kamu belum terhubung ke profil pemain",
    body: "Kamu sudah punya akun Trekkr, tapi belum mengklaim profil pemainmu. Setelah diklaim, **rating, level, dan riwayat match** kamu tampil di satu tempat — lengkap dengan fotomu.",
    boxTitle: "3 langkah, kurang dari 2 menit", bullets: "1️⃣ Klik tombol di bawah & cari namamu (pakai nama yang biasa dipakai saat main)\n2️⃣ Ketemu? Pasang foto, cek datamu, lalu ajukan klaim. Belum ada? Buat profil baru di halaman yang sama\n3️⃣ Admin menyetujui, biasanya kurang dari 24 jam — foto & datamu langsung tampil",
    buttonLabel: "Klaim profil saya →", buttonUrl: "https://trekkr.online/join", note: "Klaim ditinjau admin, biasanya kurang dari 24 jam. Kamu akan dapat email begitu disetujui.",
    optinText: "Mau tetap dapat kabar dari Trekkr, TurnamenPadel & Trekkr Academy? Klik sekali, berhenti kapan saja.", optinLabel: "Ya, kabari saya" },
};
// Penerima: "all" = semua anggota segmen (email info), "optin" = hanya yang memberi izin marketing (email promo).
Object.values(EM_DEFAULTS).forEach((d) => { d.audience = "all"; });
const EM_FIELDS = Object.keys(EM_DEFAULTS.A);
// {token} → nama atribut kontak Brevo + contoh untuk pratinjau.
const EM_TOKENS = {
  nama: ["FIRSTNAME", "kamu", "Budi"], match: ["MATCHES", "beberapa", "24"], kota: ["CITY", "kotamu", "Jakarta"],
  level: ["LEVEL", "-", "Bronze"], venue: ["VENUE", "venue favoritmu", "Padel Club"],
  passport: ["PASSPORT_URL", "https://trekkr.online/join", "https://trekkr.online/player/budi"],
  klaim: ["CLAIM_URL", "https://trekkr.online/join", "https://trekkr.online/join?name=Budi&act=claim"],
};

function emNorm(e) { const s = String(e || "").trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : ""; }
function emOptinSig(email) { return crypto.createHmac("sha256", authSecret()).update("optin:" + email).digest("base64url").slice(0, 32); }
function emOptinUrl(email, seg) {
  return `https://trekkr.online/kabari?e=${Buffer.from(email).toString("base64url")}&t=${emOptinSig(email)}&s=${seg}`;
}
function emUtm(url, seg) {
  const u = String(url || "");
  if (!/^https?:\/\//i.test(u)) return u;
  const [base, hash] = u.split("#");
  const q = `utm_source=brevo&utm_medium=email&utm_campaign=${EM_KEY}&utm_content=seg${seg}`;
  return base + (base.includes("?") ? "&" : "?") + q + (hash != null ? "#" + hash : "");
}

async function brevo(method, path, body) {
  const key = String(process.env.BREVO_API_KEY || "").trim();
  if (!key) throw new Error("BREVO_API_KEY belum diset");
  const r = await fetch("https://api.brevo.com/v3/" + path, {
    method, headers: { "api-key": key, "Content-Type": "application/json", Accept: "application/json" },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch (e) {}
  if (!r.ok) { const err = new Error((d && d.message) || `Brevo ${path} ${r.status}`); err.status = r.status; err.code = d && d.code; throw err; }
  return d;
}

// Build { email → contact } with exactly one segment per email (priority A/E, B, D, C; A = account linked to a player profile, E = account without one).
async function emBuildAudience() {
  const get = (q) => supaRest("GET", q).catch((e) => { console.error("[email]", e.message); return []; });
  const [users, players, pclaims, rclaims, calc, calcRes, tl, tll, venues, admins, optins, consents] = await Promise.all([
    supaAdmin("GET", "users?per_page=1000").then((d) => (d && d.users) || []).catch(() => []),
    get("players?select=name,display_name,region,clubs,claim_email,user_id&or=(claim_email.not.is.null,user_id.not.is.null)"),
    get("profile_claims?select=email,player_name"), get("reg_claims?select=email,player_name"),
    get("calculator_leads?select=email,name"), get("calculator_results?select=email"),
    get("tournament_leads?select=email,pic_name,location"), get("tournament_leads_legacy?select=email,name,city"),
    get("venue_leads?select=email,pic_name,region,venue_community"), get("admins?select=email"),
    get("email_optins?select=email"), get("account_consents?select=email,marketing,source&marketing=eq.true"),
  ]);
  let lb = [];
  try { lb = JSON.parse((await cached60("leaderboard:" + JSON.stringify({ limit: "5000" }), () => getNationalLeaderboard({ limit: "5000" }))).body).leaderboard || []; } catch (e) {}
  const lbBy = {}; lb.forEach((p) => { lbBy[normName(p.name)] = p; });
  const pByUser = {}, pByEmail = {};
  players.forEach((p) => { if (p.user_id) pByUser[p.user_id] = p; const e = emNorm(p.claim_email); if (e) pByEmail[e] = p; });
  const adminSet = new Set(admins.map((a) => emNorm(a.email)).filter(Boolean));
  // Ecosystem consent (all three brands): "Ya, kabari saya" or the new login checkbox.
  // Older checkbox consent named Trekkr only, so it covers Trekkr promos but not TurnamenPadel.
  const isEco = (c) => /ekosistem/i.test(String(c.source || ""));
  const ecoSet = new Set(optins.map((o) => emNorm(o.email)).concat(consents.filter(isEco).map((c) => emNorm(c.email))).filter(Boolean));
  const legacySet = new Set(consents.filter((c) => !isEco(c)).map((c) => emNorm(c.email)).filter(Boolean));
  const out = {};
  const first = (s) => String(s || "").trim().split(/\s+/)[0] || "";
  function playerAttrs(p) {
    if (!p) return {};
    const l = lbBy[normName(p.name)] || {};
    const n = l.totalMatches || 0;
    return {
      name: publicName(p.name, p.display_name || l.displayName), city: String(p.region || l.region || "").split(",")[0].trim(),
      matches: n, level: n >= CALIB_MATCHES ? (l.level || "") : n ? "Kalibrasi" : "Belum ada rating",
      venue: String(p.clubs || l.clubs || "").split(/[,;]/)[0].trim(),
      passport: "https://trekkr.online/player/" + String(p.name || "").toLowerCase().replace(/[^a-z0-9]+/g, ""),
      claim: "https://trekkr.online/join?name=" + encodeURIComponent(p.name || "") + "&act=claim",
    };
  }
  function add(email, seg, info) {
    const e = emNorm(email);
    if (!e || adminSet.has(e) || out[e]) return;
    out[e] = Object.assign({ email: e, seg, name: "", city: "", matches: 0, level: "", venue: "", passport: "", claim: "" }, info || {});
  }
  users.forEach((u) => { const e = emNorm(u.email); const p = pByUser[u.id] || pByEmail[e];
    add(e, p ? "A" : "E",Object.assign({ name: (u.user_metadata && (u.user_metadata.full_name || u.user_metadata.name)) || "" }, playerAttrs(p))); });
  players.forEach((p) => { if (p.claim_email) add(p.claim_email, "B", playerAttrs(p)); });
  const byName = {}; players.forEach((p) => { byName[normName(p.name)] = p; });
  pclaims.concat(rclaims).forEach((c) => add(c.email, "B", playerAttrs(byName[normName(c.player_name)]) || {}));
  venues.forEach((v) => add(v.email, "D", { name: v.pic_name || "", city: String(v.region || "").split(",")[0].trim(), venue: v.venue_community || "" }));
  calc.forEach((c) => add(c.email, "C", { name: c.name || "" }));
  tl.forEach((c) => add(c.email, "C", { name: c.pic_name || "", city: c.location || "" }));
  tll.forEach((c) => add(c.email, "C", { name: c.name || "", city: c.city || "" }));
  calcRes.forEach((c) => add(c.email, "C", {}));
  Object.values(out).forEach((c) => {
    c.firstName = first(c.name);
    c.optin = ecoSet.has(c.email) || legacySet.has(c.email);
    c.promoOk = ecoSet.has(c.email) || (EM_SEGS[c.seg].brand === "trekkr" && legacySet.has(c.email));
  });
  return out;
}

async function emLists() {
  const d = await brevo("GET", "contacts/lists?limit=50");
  const by = {};
  ((d && d.lists) || []).forEach((l) => { Object.keys(EM_SEGS).forEach((s) => {
    if (l.name === EM_SEGS[s].list) by[s] = l;
    if (l.name === EM_SEGS[s].list + " · Izin") by[s + "+"] = l;   // consented members only (promo)
  }); });
  return by;
}
async function emEnsureList(seg, lists) {
  if (lists[seg]) return lists[seg].id;
  const f = await brevo("GET", "contacts/folders?limit=50");
  let folder = ((f && f.folders) || []).find((x) => x.name === "Trekkr Email") || null;
  if (!folder) folder = await brevo("POST", "contacts/folders", { name: "Trekkr Email" });
  const name = EM_SEGS[seg.replace("+", "")].list + (seg.endsWith("+") ? " · Izin" : "");
  const l = await brevo("POST", "contacts/lists", { name, folderId: folder.id });
  lists[seg] = { id: l.id, name, uniqueSubscribers: 0 };
  return l.id;
}

async function emTemplates() {
  const rows = await supaRest("GET", "email_templates?select=seg,fields,brevo_campaign_id,updated_at,updated_by").catch(() => []);
  const out = {};
  Object.keys(EM_SEGS).forEach((s) => { out[s] = { seg: s, fields: Object.assign({}, EM_DEFAULTS[s]), campaignId: null, updatedAt: null, updatedBy: null }; });
  (rows || []).forEach((r) => { if (out[r.seg]) Object.assign(out[r.seg], { fields: Object.assign({}, EM_DEFAULTS[r.seg], r.fields || {}), campaignId: r.brevo_campaign_id || null, updatedAt: r.updated_at, updatedBy: r.updated_by }); });
  return out;
}

// Render a template to email HTML. mode "brevo" → Brevo merge tags; "preview" → sample values.
function emRender(seg, f, mode) {
  const tp = EM_SEGS[seg].brand === "tp";
  const accent = tp ? "#0A0A0B" : "#FF6A00";
  const tok = (s, url) => String(s || "").replace(/\{(\w+)\}/g, (m, k) => {
    const t = EM_TOKENS[k]; if (!t) return m;
    if (mode === "preview") return t[2];
    return `{{ contact.${t[0]} | default : '${t[1]}' }}`;
  });
  const txt = (s) => tok(escHtml(s)).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  // A button link that is exactly {passport} / {klaim} uses the contact's own URL (synced with UTM already).
  const urlTok = (String(f.buttonUrl || "").trim().match(/^\{(passport|klaim)\}$/) || [])[1];
  const btnUrl = urlTok
    ? (mode === "preview" ? EM_TOKENS[urlTok][2] : `{{ contact.${EM_TOKENS[urlTok][0]} | default : '${emUtm(EM_TOKENS[urlTok][1], seg)}' }}`)
    : emUtm(tok(f.buttonUrl), seg);
  const optUrl = mode === "preview" ? "#" : `{{ contact.OPTIN_URL }}`;
  const P = (h) => `<p style="margin:0 0 14px;font-family:${EMAIL_FONT};font-size:15px;line-height:1.6;color:#27272A">${h}</p>`;
  const body = String(f.body || "").split(/\n\s*\n/).map((p) => P(txt(p).replace(/\n/g, "<br>"))).join("");
  const bullets = String(f.bullets || "").split("\n").map((s) => s.trim()).filter(Boolean);
  const box = bullets.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px;background:#FAFAFA;border:1px solid #E4E4E7;border-radius:10px"><tr><td style="padding:12px 16px">`
    + (f.boxTitle ? `<div style="font-family:${EMAIL_FONT};font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#71717A;margin-bottom:6px">${txt(f.boxTitle)}</div>` : "")
    + bullets.map((b) => `<div style="font-family:${EMAIL_FONT};font-size:14px;line-height:1.5;color:#27272A;padding:4px 0">${txt(b)}</div>`).join("")
    + `</td></tr></table>` : "";
  const button = f.buttonLabel ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 8px"><tr><td align="center" bgcolor="${accent}" style="border-radius:10px;background:${accent}">`
    + `<a href="${btnUrl}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${EMAIL_FONT};font-size:15px;font-weight:700;line-height:1;color:${tp ? "#FF6A00" : "#FFFFFF"};text-decoration:none;border-radius:10px">${txt(f.buttonLabel)}</a></td></tr></table>` : "";
  const note = f.note ? `<p style="margin:6px 0 0;font-family:${EMAIL_FONT};font-size:13px;line-height:1.5;color:#71717A">${txt(f.note)}</p>` : "";
  const optin = f.optinLabel ? `<tr><td style="padding:18px 32px 24px;border-top:1px solid #E4E4E7">`
    + `<p style="margin:0 0 10px;font-family:${EMAIL_FONT};font-size:14px;font-weight:700;color:#27272A">${txt(f.optinText)}</p>`
    + `<a href="${optUrl}" target="_blank" style="display:inline-block;padding:9px 16px;border:1.5px solid ${tp ? "#0A0A0B" : "#FF6A00"};border-radius:8px;font-family:${EMAIL_FONT};font-size:13px;font-weight:700;color:${tp ? "#0A0A0B" : "#FF6A00"};text-decoration:none">${txt(f.optinLabel)}</a></td></tr>` : "";
  const head = tp
    ? `<tr><td style="background:#0A0A0B;padding:22px 32px"><span style="font-family:${EMAIL_FONT};font-size:20px;font-weight:800;letter-spacing:1px;color:#FF6A00">TURNAMEN PADEL</span></td></tr>`
    : `<tr><td style="background-color:#FF6A00;background-image:linear-gradient(135deg,#FF6A00,#FF9A3D);padding:22px 32px"><span style="font-family:${EMAIL_FONT};font-size:22px;font-weight:800;letter-spacing:1px;color:#FFFFFF">TREKKR</span><span style="font-family:${EMAIL_FONT};font-size:12px;font-weight:600;color:rgba(255,255,255,.9)">&nbsp;&nbsp;Padel Rankings · Indonesia</span></td></tr>`;
  const unsub = mode === "preview" ? "#" : "{{ unsubscribe }}";
  const brandLine = tp ? "TurnamenPadel · by Trekkr" : "Trekkr — ELO rankings for padel in Indonesia";
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>`
    + `<body style="margin:0;padding:0;background:#F5F5F7"><div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#F5F5F7">${tok(escHtml(f.preheader || ""))}</div>`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F5F5F7"><tr><td align="center" style="padding:28px 14px">`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E4E4E7">`
    + head
    + `<tr><td style="padding:30px 32px 22px"><h1 style="margin:0 0 14px;font-family:${EMAIL_FONT};font-size:22px;line-height:1.3;font-weight:800;color:#0D0D0D">${txt(f.heading)}</h1>${body}${box}${button}${note}</td></tr>`
    + optin
    + `<tr><td style="padding:18px 32px;border-top:1px solid #E4E4E7;background:#FAFAFA"><p style="margin:0 0 6px;font-family:${EMAIL_FONT};font-size:12px;font-weight:700;color:#3F3F46">${brandLine}</p>`
    + `<p style="margin:0;font-family:${EMAIL_FONT};font-size:11px;line-height:1.5;color:#9A9AA2">Trekkr · Emerald View, Bintaro, Tangerang Selatan 15227, Indonesia. Kamu menerima email ini karena alamat ini pernah dipakai di ${tp ? "TurnamenPadel" : "Trekkr"}. <a href="${unsub}" style="color:#9A9AA2">Berhenti berlangganan</a></p></td></tr>`
    + `</table></td></tr></table></body></html>`;
}

async function emOverview(params) {
  if (!verifyAdminKey(params && params.key, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const aud = await emBuildAudience();
  const segs = {};
  Object.keys(EM_SEGS).forEach((s) => { segs[s] = Object.assign({ seg: s, count: 0, optin: 0, promo: 0, brevoListId: null, brevoCount: null, brevoPromoCount: null }, EM_SEGS[s]); });
  Object.values(aud).forEach((c) => { segs[c.seg].count++; if (c.optin) segs[c.seg].optin++; if (c.promoOk) segs[c.seg].promo++; });
  const tpl = await emTemplates();
  let account = null, brevoErr = null;
  try {
    const [acc, lists] = await Promise.all([brevo("GET", "account"), emLists()]);
    const plan = (acc.plan || []).find((p) => p.creditsType === "sendLimit") || (acc.plan || [])[0] || {};
    account = { plan: plan.type || "", credits: plan.credits != null ? plan.credits : null };
    Object.keys(lists).forEach((k) => {
      const s = segs[k.replace("+", "")]; if (!s) return;
      const n = lists[k].uniqueSubscribers != null ? lists[k].uniqueSubscribers : null;
      if (k.endsWith("+")) s.brevoPromoCount = n; else { s.brevoListId = lists[k].id; s.brevoCount = n; }
    });
  } catch (e) { brevoErr = e.message; }
  const camps = {};
  await Promise.all(Object.keys(tpl).filter((s) => tpl[s].campaignId).map(async (s) => {
    try {
      const c = await brevo("GET", `emailCampaigns/${tpl[s].campaignId}?statistics=globalStats`);
      const g = (c.statistics && c.statistics.globalStats) || {};
      camps[s] = { id: c.id, name: c.name, status: c.status, sentDate: c.sentDate || null, scheduledAt: c.scheduledAt || null,
        stats: { sent: g.sent || 0, delivered: g.delivered || 0, opens: g.uniqueViews || 0, clicks: g.uniqueClicks || 0,
          unsub: g.unsubscriptions || 0, bounces: (g.hardBounces || 0) + (g.softBounces || 0), spam: g.complaints || 0 } };
    } catch (e) { camps[s] = { id: tpl[s].campaignId, error: e.message }; }
  }));
  const optinsBySeg = {};
  try { (await supaRest("GET", `email_optins?select=seg&source=eq.${EM_KEY}`) || []).forEach((o) => { optinsBySeg[o.seg] = (optinsBySeg[o.seg] || 0) + 1; }); } catch (e) {}
  return respond(200, {
    campaignKey: EM_KEY, total: Object.keys(aud).length, optin: Object.values(aud).filter((c) => c.optin).length,
    segments: Object.values(segs), templates: tpl, campaigns: camps, optinsFromEmail: optinsBySeg, account, brevoError: brevoErr,
    tokens: Object.keys(EM_TOKENS), sender: { name: process.env.BREVO_SENDER_NAME || "Trekkr", email: process.env.BREVO_SENDER_EMAIL || "" },
  });
}

async function emPreview(body) {
  if (!verifyAdminKey(body && body.adminKey, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const seg = String(body.seg || ""); if (!EM_SEGS[seg]) return respond(400, { error: "Segmen tidak dikenal" });
  const f = Object.assign({}, EM_DEFAULTS[seg], emCleanFields(body.fields));
  return respond(200, { html: emRender(seg, f, "preview"), subject: String(f.subject).replace(/\{(\w+)\}/g, (m, k) => (EM_TOKENS[k] ? EM_TOKENS[k][2] : m)) });
}
function emCleanFields(x) {
  const out = {};
  EM_FIELDS.forEach((k) => { if (x && x[k] != null) out[k] = String(x[k]).slice(0, k === "body" || k === "bullets" ? 3000 : 300); });
  return out;
}
function emBrevoSubject(s) { return String(s || "").replace(/\{(\w+)\}/g, (m, k) => (EM_TOKENS[k] ? `{{ contact.${EM_TOKENS[k][0]} | default : '${EM_TOKENS[k][1]}' }}` : m)); }

// Save template; optionally create/update the Brevo campaign draft for this segment.
async function emSave(body) {
  const ak = verifyAdminKey(body && body.adminKey, ["superadmin"]);
  if (!ak) return respond(401, ADMIN_KEY_DENIED);
  const seg = String(body.seg || ""); if (!EM_SEGS[seg]) return respond(400, { error: "Segmen tidak dikenal" });
  const f = Object.assign({}, EM_DEFAULTS[seg], emCleanFields(body.fields));
  f.audience = f.audience === "optin" ? "optin" : "all";
  if (!f.subject.trim()) return respond(400, { error: "Subjek wajib diisi" });
  const cur = (await emTemplates())[seg];
  let campaignId = cur.campaignId, campaign = null;
  if (body.pushToBrevo) {
    const lists = await emLists();
    const listId = await emEnsureList(f.audience === "optin" ? seg + "+" : seg, lists);
    const sender = { name: EM_SEGS[seg].brand === "tp" ? "TurnamenPadel" : (process.env.BREVO_SENDER_NAME || "Trekkr"), email: process.env.BREVO_SENDER_EMAIL };
    if (!sender.email) return respond(500, { error: "BREVO_SENDER_EMAIL belum diset" });
    const payload = { subject: emBrevoSubject(f.subject), previewText: emBrevoSubject(f.preheader), sender, htmlContent: emRender(seg, f, "brevo"), recipients: { listIds: [listId] } };
    let existing = null;
    if (campaignId) { try { existing = await brevo("GET", `emailCampaigns/${campaignId}`); } catch (e) { existing = null; } }
    if (existing && existing.status !== "draft") return respond(400, { error: `Campaign segmen ${seg} sudah berstatus "${existing.status}" — tidak bisa diubah lagi.` });
    if (existing) await brevo("PUT", `emailCampaigns/${campaignId}`, payload);
    else { const c = await brevo("POST", "emailCampaigns", Object.assign({ name: `${EM_KEY} · Seg ${seg} · ${EM_SEGS[seg].label}` }, payload)); campaignId = c.id; }
    campaign = { id: campaignId, status: "draft" };
  }
  const row = { seg, fields: f, brevo_campaign_id: campaignId || null, updated_at: new Date().toISOString(), updated_by: ak.u };
  await supaRest("POST", "email_templates?on_conflict=seg", [row], "resolution=merge-duplicates,return=minimal");
  return respond(200, { ok: true, campaign });
}

// Push the segment's contacts (with personalisation attributes) into its Brevo list.
async function emSync(body) {
  if (!verifyAdminKey(body && body.adminKey, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const want = body.seg && EM_SEGS[body.seg] ? [body.seg] : Object.keys(EM_SEGS);
  const aud = Object.values(await emBuildAudience());
  // Ensure custom attributes exist (Brevo returns 400 if already there).
  await Promise.all(EM_ATTRS.map((a) => brevo("POST", `contacts/attributes/normal/${a}`, { type: "text" }).catch(() => null)));
  const lists = await emLists();
  const result = {};
  for (const seg of want) {
    const listId = await emEnsureList(seg, lists);
    const rows = aud.filter((c) => c.seg === seg);
    if (!rows.length) { result[seg] = { listId, sent: 0 }; continue; }
    const jsonBody = rows.map((c) => ({ email: c.email, attributes: {
      FIRSTNAME: c.firstName || "", SEGMENT: seg, CITY: c.city || "", LEVEL: c.level || "", MATCHES: c.matches ? String(c.matches) : "",
      VENUE: c.venue || "", PASSPORT_URL: emUtm(c.passport || "https://trekkr.online/join", seg),
      CLAIM_URL: emUtm(c.claim || "https://trekkr.online/join", seg), OPTIN_URL: emOptinUrl(c.email, seg),
    } }));
    await brevo("POST", "contacts/import", { jsonBody, listIds: [listId], updateExistingContacts: true, emptyContactsAttributes: false });
    // Consented members also go into the segment's promo list ("<list> · Izin").
    const promoId = await emEnsureList(seg + "+", lists);
    const promo = jsonBody.filter((j, i) => rows[i].promoOk);
    if (promo.length) await brevo("POST", "contacts/import", { jsonBody: promo, listIds: [promoId], updateExistingContacts: true, emptyContactsAttributes: false });
    // A contact belongs to one segment only: drop these emails from the other segments' lists.
    for (const other of Object.keys(EM_SEGS)) {
      if (other === seg) continue;
      for (const key of [other, other + "+"]) {
        if (!lists[key]) continue;
        for (let i = 0; i < rows.length; i += 150) {
          await brevo("POST", `contacts/lists/${lists[key].id}/contacts/remove`, { emails: rows.slice(i, i + 150).map((c) => c.email) }).catch(() => null);
        }
      }
    }
    result[seg] = { listId, sent: rows.length, promo: promo.length };
  }
  return respond(200, { ok: true, result, note: "Brevo memproses impor di latar belakang (biasanya < 1 menit)." });
}

async function emTest(body) {
  if (!verifyAdminKey(body && body.adminKey, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const seg = String(body.seg || ""); const to = emNorm(body.email);
  if (!EM_SEGS[seg] || !to) return respond(400, { error: "Segmen / email tujuan tidak valid" });
  const t = (await emTemplates())[seg];
  if (!t.campaignId) return respond(400, { error: "Simpan ke Brevo dulu untuk membuat campaign." });
  // Brevo only sends tests to existing contacts.
  await brevo("POST", "contacts", { email: to, updateEnabled: true }).catch(() => null);
  await brevo("POST", `emailCampaigns/${t.campaignId}/sendTest`, { emailTo: [to] });
  return respond(200, { ok: true });
}

async function emSend(body) {
  const ak = verifyAdminKey(body && body.adminKey, ["superadmin"]);
  if (!ak) return respond(401, ADMIN_KEY_DENIED);
  const seg = String(body.seg || "");
  if (!EM_SEGS[seg]) return respond(400, { error: "Segmen tidak dikenal" });
  if (String(body.confirm || "") !== `KIRIM ${seg}`) return respond(400, { error: `Ketik "KIRIM ${seg}" untuk konfirmasi` });
  const t = (await emTemplates())[seg];
  if (!t.campaignId) return respond(400, { error: "Belum ada campaign untuk segmen ini." });
  const c = await brevo("GET", `emailCampaigns/${t.campaignId}`);
  if (c.status !== "draft") return respond(400, { error: `Campaign sudah berstatus "${c.status}".` });
  if (body.scheduledAt) await brevo("PUT", `emailCampaigns/${t.campaignId}`, { scheduledAt: String(body.scheduledAt) });
  else await brevo("POST", `emailCampaigns/${t.campaignId}/sendNow`);
  console.log("[email] send", seg, t.campaignId, "by", ak.u, body.scheduledAt || "now");
  return respond(200, { ok: true, scheduledAt: body.scheduledAt || null });
}

// Public: "Ya, kabari saya" from the email (signed per address).
async function emOptin(body) {
  const b = body || {};
  let email = "";
  try { email = emNorm(Buffer.from(String(b.e || ""), "base64url").toString("utf8")); } catch (e) {}
  if (!email || !authSecret() || String(b.t || "") !== emOptinSig(email)) return respond(400, { error: "Link tidak valid" });
  const seg = EM_SEGS[b.s] ? b.s : null;
  await supaRest("POST", "email_optins?on_conflict=email", [{ email, seg, source: EM_KEY, opted_in_at: new Date().toISOString() }], "resolution=ignore-duplicates,return=minimal");
  return respond(200, { ok: true });
}

// ── Funnel kampanye klaim (Passport terkunci → klik → mulai masuk → masuk) ──
// Anonim: hanya nama event, nama profil yang dilihat, dan id acak per browser.
const FUNNEL_EVENTS = new Set(["lock_view", "lock_click", "auth_start", "auth_done", "card_share", "card_download",
  // Player Passport 2.0 (progress → next action). Only the passport's public name is sent.
  "player_passport_view", "player_progress_view", "player_stats_explanation_open", "player_next_goal_click",
  "player_match_cta_click", "player_league_cta_click", "player_tournament_cta_click", "player_academy_cta_click",
  "player_passport_share"]);
async function funnelLog(body) {
  const b = body || {};
  const event = String(b.event || "");
  if (!FUNNEL_EVENTS.has(event)) return respond(400, { error: "event tidak dikenal" });
  const row = { event, player: String(b.player || "").slice(0, 80) || null, sid: String(b.sid || "").replace(/[^a-z0-9]/gi, "").slice(0, 40) || null };
  try { await supaRest("POST", "funnel_events", [row], "return=minimal"); } catch (e) { console.error("[funnel]", e.message); }
  return respond(200, { ok: true });
}
async function funnelStats(params) {
  if (!verifyAdminKey(params && params.key, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const days = Math.min(365, Math.max(1, parseInt((params && params.days) || "30", 10) || 30));
  const d = await supaRest("POST", "rpc/funnel_stats", { days });
  return respond(200, d || {}, { "Cache-Control": "no-store" });
}

async function accountClaimsList(params) {
  if (!verifyAdminKey(params && params.key, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const status = String((params && params.status) || "pending");
  const rows = await supaRest("GET", `profile_claims?status=eq.${encodeURIComponent(status)}&order=created_at.desc&select=id,email,player_name,status,created_at,updates`) || [];
  // email_match: the signed-in (verified) email equals the email already on the profile.
  const names = [...new Set(rows.map((r) => r.player_name).filter(Boolean))];
  const onFile = {};
  if (names.length) {
    const pls = await supaRest("GET", `players?name=in.(${names.map((n) => `"${String(n).replace(/"/g, '\\"')}"`).map(encodeURIComponent).join(",")})&select=name,claim_email`).catch(() => []);
    (pls || []).forEach((p) => { onFile[p.name] = String(p.claim_email || "").trim().toLowerCase(); });
  }
  rows.forEach((r) => {
    const f = onFile[r.player_name] || "";
    r.profile_has_email = !!f;
    r.email_match = !!f && f === String(r.email || "").trim().toLowerCase();
  });
  return respond(200, { claims: rows });
}

async function accountClaimsResolve(body) {
  const ak = verifyAdminKey(body && body.adminKey, ["superadmin"]);
  if (!ak) return respond(401, ADMIN_KEY_DENIED);
  const claimId = parseInt((body && body.claimId), 10);
  const action = String((body && body.action) || "").toLowerCase();
  const admin = ak.u;
  if (!claimId || (action !== "approve" && action !== "reject")) return respond(400, { error: "claimId & action wajib" });
  const cr = await supaRest("GET", `profile_claims?id=eq.${claimId}&select=id,user_id,email,player_name,status,updates&limit=1`);
  if (!cr || !cr.length) return respond(404, { error: "Klaim tidak ditemukan" });
  const claim = cr[0];
  const now = new Date().toISOString();
  if (action === "approve") {
    // Link the player row only if still unclaimed (guards a race / double-claim).
    await supaRest("PATCH", `players?name=eq.${encodeURIComponent(claim.player_name)}&user_id=is.null`, { user_id: claim.user_id });
    // Apply the photo / details the player filed with the claim (whitelisted fields only).
    const up = claim.updates && typeof claim.updates === "object" ? claim.updates : null;
    if (up) {
      const patch = {};
      ["display_name", "gender", "region", "ig", "photo_url"].forEach((k) => { if (up[k]) patch[k] = String(up[k]); });
      if (Object.keys(patch).length) {
        try { await supaRest("PATCH", `players?name=eq.${encodeURIComponent(claim.player_name)}&user_id=eq.${claim.user_id}`, patch); }
        catch (e) { console.error("claim updates:", e.message); }
      }
    }
    // Auto-confirm the account's email so they can log in right away.
    try { await supaAdmin("PUT", `users/${claim.user_id}`, { email_confirm: true }); } catch (e) { console.error("confirm email:", e.message); }
    await supaRest("PATCH", `profile_claims?id=eq.${claimId}`, { status: "approved", resolved_at: now, resolved_by: admin });
    try {
      const url = passportUrl(claim.player_name);
      await sendBrevoEmail(claim.email, "Your Trekkr profile is verified ✅",
        tplClaimApproved(claim.player_name, url, `${appBaseUrl()}/login`));
    } catch (e) { console.error("claim approved email:", e.message); }
  } else {
    await supaRest("PATCH", `profile_claims?id=eq.${claimId}`, { status: "rejected", resolved_at: now, resolved_by: admin });
  }
  return respond(200, { ok: true });
}

// ── Player full-name change (moderated) ──
// The player's `name` is their unique identity and the join key across ELO_Log,
// Registrations and Venue tabs, so a change is queued for admin review rather
// than applied instantly (unlike the alias/display_name, which accountProfile
// updates on the spot).
async function submitNameRequest(body) {
  const user = await supaVerifyUser(body && body.token);
  if (!user) return respond(401, { error: "Silakan login dulu" });
  const rows = await supaRest("GET", `players?user_id=eq.${user.id}&select=name&limit=1`);
  if (!rows || !rows.length) return respond(403, { error: "Akun belum terhubung ke profil (menunggu persetujuan admin)" });
  const oldName = String(rows[0].name || "").trim();
  const newName = String((body && body.new_name) || "").trim().replace(/\s+/g, " ");
  if (newName.length < 2) return respond(400, { error: "Nama terlalu pendek" });
  if (newName.length > 60) return respond(400, { error: "Nama terlalu panjang" });
  if (normName(newName) === normName(oldName)) return respond(400, { error: "Nama sama dengan sekarang" });
  // Reject if the target name already belongs to a different player.
  const taken = await supaRest("GET", `players?name=eq.${encodeURIComponent(newName)}&select=name,user_id&limit=1`);
  if (taken && taken.length && (taken[0].user_id !== user.id)) {
    return respond(409, { error: "Nama ini sudah dipakai pemain lain" });
  }
  // Keep the admin queue clean: cancel any earlier pending request from this user.
  try { await supaRest("PATCH", `name_change_requests?user_id=eq.${user.id}&status=eq.pending`, { status: "superseded", resolved_at: new Date().toISOString() }); } catch (e) {}
  await supaRest("POST", "name_change_requests", [{ user_id: user.id, email: user.email || "", old_name: oldName, new_name: newName, status: "pending" }], "return=minimal");
  await notifyOwner(
    `✏️ Name change request: ${oldName} → ${newName}`,
    `<h2>A player asked to change their full name</h2>` +
    `<p><b>From:</b> ${escHtml(oldName)}<br>` +
    `<b>To:</b> ${escHtml(newName)}<br>` +
    `<b>Account:</b> ${escHtml(user.email || "")}</p>` +
    `<p>Review &amp; approve in the superadmin console.</p>`
  );
  return respond(200, { ok: true });
}

async function listNameRequests(params) {
  if (!verifyAdminKey(params && params.key, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const status = String((params && params.status) || "pending");
  const rows = await supaRest("GET", `name_change_requests?status=eq.${encodeURIComponent(status)}&order=created_at.desc&select=id,email,old_name,new_name,status,created_at`);
  return respond(200, { requests: rows || [] });
}

async function resolveNameRequest(body) {
  const ak = verifyAdminKey(body && body.adminKey, ["superadmin"]);
  if (!ak) return respond(401, ADMIN_KEY_DENIED);
  const reqId = parseInt((body && body.reqId), 10);
  const action = String((body && body.action) || "").toLowerCase();
  const admin = ak.u;
  if (!reqId || (action !== "approve" && action !== "reject")) return respond(400, { error: "reqId & action wajib" });
  const rr = await supaRest("GET", `name_change_requests?id=eq.${reqId}&select=id,user_id,email,old_name,new_name,status&limit=1`);
  if (!rr || !rr.length) return respond(404, { error: "Request tidak ditemukan" });
  const req = rr[0];
  if (req.status !== "pending") return respond(400, { error: "Sudah diproses" });
  const now = new Date().toISOString();
  if (action === "reject") {
    await supaRest("PATCH", `name_change_requests?id=eq.${reqId}`, { status: "rejected", resolved_at: now, resolved_by: admin });
    return respond(200, { ok: true, applied: false });
  }
  const oldName = String(req.old_name || "").trim();
  const newName = String(req.new_name || "").trim();
  if (!newName) return respond(400, { error: "Nama baru kosong" });
  // Guard: don't overwrite another player who now holds the target name.
  const taken = await supaRest("GET", `players?name=eq.${encodeURIComponent(newName)}&select=name,user_id&limit=1`);
  if (taken && taken.length && (taken[0].user_id !== req.user_id)) {
    await supaRest("PATCH", `name_change_requests?id=eq.${reqId}`, { status: "rejected", resolved_at: now, resolved_by: admin });
    return respond(200, { ok: true, applied: false, reason: "name_taken" });
  }
  // Apply: rename the canonical Players.name, then re-point ELO_Log, Registrations
  // and every Venue tab from the old name to the new one so history isn't orphaned.
  await supaRest("PATCH", `players?user_id=eq.${req.user_id}`, { name: newName });
  if (oldName && normName(oldName) !== normName(newName)) {
    try { await rebindPlayerNames(getSheets(), new Set([oldName.toLowerCase()]), newName); }
    catch (e) { console.error("name-change rebind:", e.message); }
  }
  await supaRest("PATCH", `name_change_requests?id=eq.${reqId}`, { status: "approved", resolved_at: now, resolved_by: admin });
  // Tell the player their new name is live.
  if (req.email) {
    try { await sendBrevoEmail(req.email, "Your Trekkr name change is approved ✅", tplNameApproved(newName, passportUrl(newName))); }
    catch (e) { console.error("name approved email:", e.message); }
  }
  return respond(200, { ok: true, applied: true });
}

module.exports = async (req, res) => {
  const event = {
    path: req.url,
    url: req.url,
    httpMethod: req.method,
    queryStringParameters: req.query || {},
    headers: req.headers || {},
    body: typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}),
    isBase64Encoded: false
  };

  try {
    // GET boleh memakai cache baca singkat di adapter Supabase (hemat kuota);
    // request tulis selalu membaca data segar.
    const result = await require("./_supasheets").runRequest({ cacheReads: req.method === "GET" }, () => netlifyHandler(event));
    if (result.headers) {
      for (const [key, value] of Object.entries(result.headers)) {
        res.setHeader(key, value);
      }
    }
    return res.status(result.statusCode || 200).send(result.body);
  } catch (err) {
    console.error("Vercel Adapter Error:", err);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};


// ==============================================================
// 3. FUNGSI GOOGLE SHEETS & LOGIKA APLIKASI
// ==============================================================

// ── AUTH ──
async function login({ username, password }) {
  if (!username || !password) return respond(400, { error: "Username and password required" });
  const u = String(username).trim();
  if (supaOn()) {
    // Case-insensitive username/email match; verify scrypt hash (or legacy plaintext).
    let rows = [];
    try { rows = await supaRest("GET", `admins?username=ilike.${encodeURIComponent(u)}&select=username,password,role,venue,status&limit=1`); } catch (e) { console.error("login:", e.message); }
    const a = rows && rows[0];
    if (!a) return respond(401, { error: "Invalid credentials" });
    if (String(a.status || "active") === "pending") return respond(403, { error: "Akun belum aktif — selesaikan onboarding lewat link di email Anda." });
    if (!pwVerify(password, a.password)) return respond(401, { error: "Invalid credentials" });
    const role = a.role || "venue_admin", venue = a.venue || "";
    const token = Buffer.from(`${a.username}:${role}:${venue}:${Date.now()}`).toString("base64");
    return respond(200, { token, role, venue, username: a.username, adminKey: issueAdminKey(a.username, role, venue) });
  }
  // Non-Supabase fallback: legacy plaintext compare over the Admins sheet.
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.admins}!A2:E` });
  const rows = res.data.values || [];
  const match = rows.find((r) => r[0] === username && pwVerify(password, r[1]));
  if (!match) return respond(401, { error: "Invalid credentials" });
  const role = match[2] || "venue_admin";
  const venue = match[3] || "";
  const token = Buffer.from(`${username}:${role}:${venue}:${Date.now()}`).toString("base64");
  return respond(200, { token, role, venue, username, adminKey: issueAdminKey(username, role, venue) });
}

// ── PLAYERS ──
// Badge pemain (kolom players.badges, dipisah koma — mis. "coach" dari Stellar
// Squad Academy). Additive: dibaca langsung dari Supabase; tanpa Supabase → kosong.
async function playerBadgeMap() {
  if (!supaOn()) return {};
  try {
    const rows = await supaRest("GET", "players?badges=not.is.null&select=name,badges") || [];
    const out = {};
    for (const r of rows) {
      const list = String(r.badges || "").split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
      if (r.name && list.length) out[normName(r.name)] = list;
    }
    return out;
  } catch (e) { return {}; }
}

async function getPlayers(params) {
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` });
  const rows = res.data.values || [];
  let players = rows.map((r) => ({
    name: r[0] || "", ig: r[1] || "", verified: r[2] === "TRUE",
    displayName: r[3] || r[0] || "", gender: (r[4] || "M").toUpperCase(),
    region: r[5] || "", photoUrl: ibbHostFix(r[6] || ""), clubs: r[7] || "", createdAt: r[8] || "",
    winnerAt: r[9] || "", tournaments: r[10] || "",
  }));
  if (params.gender) players = players.filter((p) => p.gender === params.gender.toUpperCase());
  if (params.region) players = players.filter((p) => p.region.toLowerCase().includes(params.region.toLowerCase()));
  if (params.search) {
    const q = params.search.toLowerCase();
    players = players.filter((p) => p.name.toLowerCase().includes(q) || p.displayName.toLowerCase().includes(q) || p.ig.toLowerCase().includes(q));
  }
  return respond(200, { players });
}

// Extract { phone, email, jersey } from one registration player/values object.
// The jersey key name varies by form ("jersey", "Ukuran Jersey", "size"…).
function regFieldsFromObj(o) {
  if (!o || typeof o !== "object") return { phone: "", email: "", jersey: "" };
  let jersey = "";
  for (const k of Object.keys(o)) {
    if (/jersey|ukuran|size/i.test(k)) { const v = o[k]; if (v != null && String(v).trim()) { jersey = String(v).trim(); break; } }
  }
  const pick = (k) => { const v = o[k]; return v != null ? String(v).trim() : ""; };
  return { phone: pick("phone"), email: pick("email"), jersey };
}
// Index registrations by normalized player name -> { phone, email, jersey, paymentProofUrl }.
// Team registrations keep the two players inside data.player1 / data.player2 (the
// row's own `name` is the TEAM name), so index each player from there; older
// single-player registrations store flat values keyed by the row's own name.
// Rows arrive oldest-first so later (more recent) non-empty values win.
function regIndexFromRows(rows) {
  const idx = {};
  const put = (name, f, pay) => {
    const key = normName(name); if (!key) return;
    const cur = idx[key] || { phone: "", email: "", jersey: "", paymentProofUrl: "" };
    if (f.phone) cur.phone = f.phone;
    if (f.email) cur.email = f.email;
    if (f.jersey) cur.jersey = f.jersey;
    if (pay) cur.paymentProofUrl = ibbHostFix(String(pay));
    idx[key] = cur;
  };
  (rows || []).forEach((reg) => {
    let data = reg.data;
    if (typeof data === "string") { try { data = JSON.parse(data || "{}"); } catch (e) { data = {}; } }
    data = data && typeof data === "object" ? data : {};
    const pay = reg.paymentProofUrl || "";
    if (data.player1 || data.player2) {
      [data.player1, data.player2].forEach((p) => { if (p && p.name) put(p.name, regFieldsFromObj(p), pay); });
    } else {
      const f = regFieldsFromObj(data);
      if (!f.phone && reg.phone) f.phone = String(reg.phone).trim();
      put(reg.name, f, pay);
    }
  });
  return idx;
}

// Full registration + contact record for every player, for the superadmin
// "Export Data → Registrasi" option. Includes PII (claim_email + marketing
// consent, plus phone / jersey / payment proof from Registrations), so this is
// superadmin-gated at the route. Additive endpoint — no existing contract changed.
// Fetch every row of a PostgREST select, 1000 at a time (PostgREST caps one
// response at db-max-rows, ~1000), so large tables aren't silently truncated.
// `base` already carries ?select=...&order=... . A stable order is required for
// correct offset paging.
async function supaSelectAll(base) {
  const PAGE = 1000; let out = [], off = 0;
  for (;;) {
    const sep = base.includes("?") ? "&" : "?";
    const rows = await supaRest("GET", `${base}${sep}limit=${PAGE}&offset=${off}`).catch(() => []);
    const arr = Array.isArray(rows) ? rows : [];
    out = out.concat(arr);
    if (arr.length < PAGE) break;
    off += PAGE;
  }
  return out;
}
async function getPlayerRegistrations() {
  if (supaOn()) {
    const [rows, consents, regs] = await Promise.all([
      // Paginated: there are >1000 players, so a single request would drop the rest.
      supaSelectAll("players?select=name,ig,verified,display_name,gender,region,photo_url,clubs,created_at,winner_at,tournaments,claim_email,phone&order=id.asc"),
      supaRest("GET", "account_consents?select=email,marketing").catch(() => []),
      supaRest("GET", "registrations?select=name,phone,payment_proof_url,data,timestamp&order=timestamp.asc").catch(() => []),
    ]);
    // Marketing consent keyed by email (latest choice already stored one-per-user).
    const cmap = {};
    (consents || []).forEach((c) => { const e = String(c.email || "").trim().toLowerCase(); if (e) cmap[e] = !!c.marketing; });
    const regIdx = regIndexFromRows((regs || []).map((r) => ({ name: r.name, phone: r.phone, paymentProofUrl: r.payment_proof_url, data: r.data })));
    const players = (rows || []).map((r) => {
      const email = String(r.claim_email || "").trim();
      const ekey = email.toLowerCase();
      const reg = regIdx[normName(r.name)] || {};
      return {
        name: r.name || "", displayName: r.display_name || r.name || "", gender: (r.gender || "M").toUpperCase(),
        region: r.region || "", ig: r.ig || "", clubs: r.clubs || "",
        verified: r.verified === true || String(r.verified).toUpperCase() === "TRUE",
        createdAt: r.created_at || "", winnerAt: r.winner_at || "", tournaments: r.tournaments || "",
        // Email: verified claim_email first, else the email given at registration.
        photoUrl: ibbHostFix(r.photo_url || ""), email: email || reg.email || "",
        // Marketing consent is keyed on the verified account email only.
        marketing: ekey ? cmap[ekey] === true : false, hasConsentRecord: ekey ? (ekey in cmap) : false,
        // Phone lives on the player record (players.phone); the registration is a
        // fallback. Jersey & payment proof exist only on the registration.
        phone: String(r.phone || "").trim() || reg.phone || "", jersey: reg.jersey || "", paymentProofUrl: reg.paymentProofUrl || "",
      };
    });
    return respond(200, { players });
  }
  // Sheets fallback: claim_email is col L; marketing consent lives only in Supabase.
  const sheets = getSheets();
  const [pRes, rRes] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:M` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.registrations}!A2:K` }).catch(() => ({ data: { values: [] } })),
  ]);
  // Registrations cols: A reg_id,B form_id,C timestamp,D name,E gender,F phone,
  // G photo_url,H payment_proof_url,I data(JSON),J linked,K status.
  const regIdx = regIndexFromRows((rRes.data.values || []).map((x) => ({ name: x[3], phone: x[5], paymentProofUrl: x[7], data: x[8] })));
  const players = (pRes.data.values || []).map((r) => {
    const reg = regIdx[normName(r[0])] || {};
    return {
      name: r[0] || "", displayName: r[3] || r[0] || "", gender: (r[4] || "M").toUpperCase(),
      region: r[5] || "", ig: r[1] || "", clubs: r[7] || "", verified: r[2] === "TRUE",
      createdAt: r[8] || "", winnerAt: r[9] || "", tournaments: r[10] || "",
      photoUrl: ibbHostFix(r[6] || ""), email: String(r[11] || "").trim() || reg.email || "", marketing: false, hasConsentRecord: false,
      phone: String(r[12] || "").trim() || reg.phone || "", jersey: reg.jersey || "", paymentProofUrl: reg.paymentProofUrl || "",
    };
  });
  return respond(200, { players });
}

async function getPlayerDetail(name) {
  const sheets = getSheets();
  const pRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:L` });
  const pRows = pRes.data.values || [];
  const slugOf = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  // Exact name first, then the URL slug form (/player/rahadiannagung → "Rahadian N Agung").
  let pRow = pRows.find((r) => r[0]?.toLowerCase() === name.toLowerCase())
    || pRows.find((r) => r[0] && slugOf(r[0]) === slugOf(name));
  const eRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` });
  const eRows = eRes.data.values || [];
  if (!pRow) {
    // Many rated players (tournament-only entrants, imports) have ELO history but
    // no Players row. Build their passport from the ELO_Log name instead of a 404,
    // matching by name or by the URL slug form (/player/mattmcmahon).
    const slug = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const hit = eRows.find((r) => r[1] && (normName(r[1]) === normName(name) || slug(r[1]) === slug(name)));
    if (!hit) return respond(404, { error: "Player not found" });
    pRow = [hit[1], "", "FALSE", hit[1], "", "", "", "", "", "", "", ""];
    // Gender from their recorded matches (per-player gender columns), best effort.
    if (supaOn()) {
      try {
        const q = `"${String(hit[1]).replace(/"/g, "")}"`;
        const vm = await supaRest("GET", `venue_matches?or=(p1_team1.eq.${encodeURIComponent(q)},p2_team1.eq.${encodeURIComponent(q)},p1_team2.eq.${encodeURIComponent(q)},p2_team2.eq.${encodeURIComponent(q)})&select=p1_team1,p2_team1,p1_team2,p2_team2,p1_team1_gender,p2_team1_gender,p1_team2_gender,p2_team2_gender&limit=20`) || [];
        const cnt = { M: 0, F: 0 };
        for (const m of vm) for (const c of ["p1_team1", "p2_team1", "p1_team2", "p2_team2"]) {
          if (normName(m[c]) === normName(hit[1])) { const g = String(m[c + "_gender"] || "").toUpperCase(); if (cnt[g] != null) cnt[g]++; }
        }
        if (cnt.F > cnt.M) pRow[4] = "F"; else if (cnt.M) pRow[4] = "M";
      } catch (e) { /* default gender */ }
    }
  }

  const player = {
    name: pRow[0], ig: pRow[1] || "", verified: pRow[2] === "TRUE",
    displayName: pRow[3] || pRow[0], display: publicName(pRow[0], pRow[3]), gender: (pRow[4] || "M").toUpperCase(),
    region: pRow[5] || "", photoUrl: ibbHostFix(pRow[6] || ""), clubs: pRow[7] || "", createdAt: pRow[8] || "",
    winnerAt: pRow[9] || "", tournaments: pRow[10] || "",
    // Claim_Email (col L) set => profile has been claimed; the passport then gates
    // further edits behind the registered email. We never expose the email itself.
    claimed: !!String(pRow[11] || "").trim(),
    badges: (await playerBadgeMap())[normName(pRow[0])] || [],
  };
  // A profile is also claimed once a Trekkr account is linked (players.user_id),
  // even with no claim_email — match the /live page's definition so the passport
  // shows "Verified" and blocks a re-claim. One small extra read on Supabase.
  if (supaOn()) {
    try {
      const cr = await supaRest("GET", `players?name=eq.${encodeURIComponent(pRow[0])}&select=user_id,claim_email&limit=1`);
      const row0 = cr && cr[0];
      if (row0) player.claimed = (row0.user_id != null) || String(row0.claim_email || "").trim() !== "";
    } catch (e) { /* fall back to the sheet-derived claimed flag */ }
  }

  // Match ELO_Log by the player's Name (col A) OR their Display_Name/alias (col D).
  // Some sessions were recorded under a player's short name/alias; keying only on
  // the canonical Name (as the passport now does) dropped that history entirely.
  const aliasSet = new Set([normName(pRow[0]), normName(pRow[3])].filter(Boolean));
  const history = eRows.filter((r) => aliasSet.has(normName(r[1]))).map((r) => ({
    sessionId: r[0], elo: parseInt(r[2]) || 1350, delta: parseInt(r[3]) || 0, w: parseInt(r[4]) || 0, l: parseInt(r[5]) || 0, timestamp: r[6] || "",
  }));

  const totalW = history.reduce((s, h) => s + h.w, 0);
  const totalL = history.reduce((s, h) => s + h.l, 0);
  const totalMatches = totalW + totalL;
  const winRate = totalMatches > 0 ? Math.round((totalW / totalMatches) * 100) : 0;
  // Unrated = no ELO_Log history at all (a self-registered player who has not been
  // given a starting rating yet). Their ELO is assigned at their first PlayRank match.
  const unrated = history.length === 0;
  const currentElo = history.length > 0 ? history[history.length - 1].elo : 1350;

  let streak = 0, streakType = "";
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].delta > 0) { if (streakType === "" || streakType === "W") { streak++; streakType = "W"; } else break; }
    else if (history[i].delta < 0) { if (streakType === "" || streakType === "L") { streak++; streakType = "L"; } else break; }
  }

  // Tournament achievements (podium + round reached), recorded by turnamenpadel.
  // Additive: absence of the tab/rows just yields an empty list.
  let achievements = [];
  try {
    const aRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `Achievements!A2:K` });
    achievements = (aRes.data.values || [])
      .filter((r) => aliasSet.has(normName(r[0])) || aliasSet.has(normName(r[1])))
      .map((r) => ({ eventId: r[2] || "", eventName: r[3] || "", category: r[4] || "", level: r[5] || "", placement: r[7] || "", stage: r[8] || "", date: r[9] || "" }));
    // Best placement first, then most recent.
    const RANK = { "Juara 1": 1, "Juara 2": 2, "Juara 3": 3, "Peringkat 4": 4, "Semifinalis": 5, "Perempatfinalis": 6 };
    achievements.sort((a, b) => (RANK[a.placement] || 9) - (RANK[b.placement] || 9) || String(b.date).localeCompare(String(a.date)));
  } catch (e) { achievements = []; }

  // Tournament history computed from the recorded matches (system tournaments +
  // imported tournaments), so the passport no longer depends on the hand-typed
  // Players.Tournaments / Winner_At columns. Additive field; best placement from
  // the Achievements rows of the same event is attached when known.
  let tournamentHistory = [];
  if (supaOn()) {
    try {
      const names = [pRow[0], pRow[3]].filter((x) => String(x || "").trim());
      const rows = await supaRest("POST", "rpc/player_tournament_history", { p_names: names }) || [];
      const RANKP = { "Juara 1": 1, "Juara 2": 2, "Juara 3": 3, "Peringkat 4": 4, "Semifinalis": 5, "Perempatfinalis": 6 };
      const bestByEvent = {};
      achievements.forEach((a) => { const cur = bestByEvent[a.eventId]; if (!cur || (RANKP[a.placement] || 9) < (RANKP[cur] || 9)) bestByEvent[a.eventId] = a.placement; });
      tournamentHistory = rows.map((r) => ({
        eventId: r.event_id || "", eventName: r.event_name || r.venue || "", venue: r.venue || "",
        date: r.played_on || "", matches: r.matches || 0, w: r.wins || 0, l: r.losses || 0,
        placement: (r.event_id && bestByEvent[r.event_id]) || "",
      }));
    } catch (e) { console.error("[passport] tournament history:", e.message); tournamentHistory = []; }
  }

  return respond(200, { player, stats: { currentElo, unrated, totalMatches, totalW, totalL, winRate, streak: `${streak}${streakType}` }, history, achievements, tournamentHistory });
}

// Return a single player's matches across all venue tabs, de-duplicated, in ONE
// batchGet (instead of the browser fetching every venue's full match list). Also
// returns the venues the player has appeared in. Match order is venue-order then
// row-order — the same order the client used to build, so ELO-delta alignment holds.
// Passport match-name key: normName() PLUS tolerance for cosmetic drift in
// imported/hand-entered match data, so a slot recorded with a stray annotation
// or trailing punctuation still resolves to the same registered player. It strips
//   - bracketed / parenthesised annotations, e.g. "Fifi Yanti [walk out]", and
//   - stray periods / middots and surrounding dashes, e.g. "Yuliana Sarah Henni K."
// This ONLY affects the isMe() comparison below (which rows belong to the player);
// display still uses the raw slot text, and no field name, ELO, or dedup key changes.
function matchKey(s) {
  return normName(String(s || "")
    .replace(/\[[^\]]*\]/g, " ")            // [walk out], [walk over], …
    .replace(/\([^)]*\)/g, " ")             // (walk out)
    .replace(/[.·]+/g, " ")            // stray periods / middots
    .replace(/^[\s-]+|[\s-]+$/g, " "));     // leading/trailing dashes
}

async function getPlayerMatches(name) {
  const sheets = getSheets();
  const target = matchKey(name);
  // Venue display names (ordered) + the set of tabs that actually exist, so a venue
  // whose Venue_ tab is missing doesn't make the whole batchGet fail.
  const [vRes, meta, pRes] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A2:A` }),
    sheets.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: "sheets(properties(title))" }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:D` }),
  ]);
  // Match venue rows by the player's Name (col A) OR Display_Name/alias (col D):
  // sessions recorded under a short name/alias would otherwise be invisible on the
  // passport now that it is keyed by the canonical Name.
  const pRow = (pRes.data.values || []).find((r) => matchKey(r[0]) === target || matchKey(r[3]) === target);
  const aliasSet = new Set([target]);
  if (pRow) { if (pRow[0]) aliasSet.add(matchKey(pRow[0])); if (pRow[3]) aliasSet.add(matchKey(pRow[3])); }
  const isMe = (n) => aliasSet.has(matchKey(n));
  const existingTitles = (meta.data.sheets || []).map((s) => s.properties.title);
  const existingTabs = new Set(existingTitles);
  // Map each venue TAB we'll read -> a display name. Prefer the Venues-registry
  // name (nicer display); also include any orphan `Venue_*` tab not covered by the
  // registry — e.g. a tab renamed by hand (Venue_Makassar -> Venue_Hari_Pajak_Makassar)
  // — so passport history survives renames without editing the registry.
  const tabToName = {};
  (vRes.data.values || []).forEach((r) => {
    const nm = r[0]; if (!nm) return;
    const tab = venueTabName(nm);
    if (existingTabs.has(tab) && !tabToName[tab]) tabToName[tab] = nm;
  });
  existingTitles.forEach((t) => {
    if (/^Venue_/.test(t) && !tabToName[t]) tabToName[t] = t.replace(/^Venue_/, "").replace(/_/g, " ");
  });
  const venueTabs = Object.keys(tabToName);
  if (!venueTabs.length) return respond(200, { matches: [], playedVenues: [] });
  // Read whole columns (A:M), NOT A2:M. A bounded range like `Venue_X!A2:M` throws
  // "exceeds grid limits" when a venue tab has been trimmed to a single (header-only)
  // row — and because batchGet is all-or-nothing, one such tab failed the entire
  // request, so Playing History came back empty for EVERY player. `A:M` never trips
  // the grid limit; we skip the header row (index 0) below, matching the old A2:M.
  const ranges = venueTabs.map((t) => `${t}!A:M`);
  // Also split into bounded chunks fetched in parallel (guards the request URL as the
  // number of venues grows) and keep the result aligned 1:1 with venueTabs even if a
  // chunk fails, so one bad tab degrades to "that venue missing" instead of a 500.
  const CHUNK = 25;
  const starts = [];
  for (let i = 0; i < ranges.length; i += CHUNK) starts.push(i);
  const chunkResults = await Promise.all(starts.map((start) => {
    const slice = ranges.slice(start, start + CHUNK);
    return sheets.spreadsheets.values.batchGet({ spreadsheetId: SHEET_ID, ranges: slice })
      .then((r) => {
        const vrs = r.data.valueRanges || [];
        return vrs.length === slice.length ? vrs : slice.map((_, k) => vrs[k] || { values: [] });
      })
      .catch((e) => { console.error("player matches batchGet chunk:", e && e.message); return slice.map(() => ({ values: [] })); });
  }));
  const valueRanges = chunkResults.flat();
  const matches = [];
  const playedVenueSet = new Set();
  const seen = new Set();
  valueRanges.forEach((vr, i) => {
    const venue = tabToName[venueTabs[i]];
    let appeared = false;
    // slice(1): drop the header row (we read A:M, which includes row 1).
    for (const r of (vr.values || []).slice(1)) {
      const p1t1 = r[2] || "", p2t1 = r[3] || "", p1t2 = r[4] || "", p2t2 = r[5] || "";
      if (![p1t1, p2t1, p1t2, p2t2].some(isMe)) continue;
      appeared = true;
      const week = r[0] || "", date = r[1] || "";
      const scoreT1 = parseInt(r[6]) || 0, scoreT2 = parseInt(r[7]) || 0;
      // Same fingerprint the client used, so a match stored in multiple venue tabs
      // is counted once.
      const key = [String(week).trim(), String(date).trim(), p1t1.toLowerCase().trim(), p2t1.toLowerCase().trim(), p1t2.toLowerCase().trim(), p2t2.toLowerCase().trim(), String(scoreT1), String(scoreT2)].join("__");
      if (seen.has(key)) continue;
      seen.add(key);
      const [g1, g2, g3, g4] = venueRowGenders(r);
      // `gender` = this player's own gender in the match (falls back to the row's
      // category when the slot is blank); `category` = M / F / MIXED for the whole match.
      const myEntry = [[p1t1, g1], [p2t1, g2], [p1t2, g3], [p2t2, g4]].find(([n]) => isMe(n));
      const category = matchCategory([g1, g2, g3, g4]);
      matches.push({
        week, date, p1t1, p2t1, p1t2, p2t2, scoreT1, scoreT2,
        gender: toGender(myEntry ? myEntry[1] : "", category === "MIXED" ? "M" : category),
        genders: { p1t1: g1, p2t1: g2, p1t2: g3, p2t2: g4 }, category,
        sourceUrl: venueRowSource(r), venue,
      });
    }
    if (appeared) playedVenueSet.add(venue);
  });
  return respond(200, { matches, playedVenues: Array.from(playedVenueSet) });
}

async function addPlayer(body) {
  const { name, gender, ig, displayName, photoUrl, clubs } = body;
  let region = body.region;
  if (!name) return respond(400, { error: "Name is required" });
  const startElo = parseInt(body.elo) || 1350;
  const sheets = getSheets();
  const now = new Date().toISOString();
  // If a club/venue was given but no explicit region, inherit the region
  // registered for that venue (Venues tab col C). Ranked-match players added by a
  // venue admin then get both their venue (Clubs) and region tagged automatically.
  if (clubs && !String(region || "").trim()) {
    try {
      const vr = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A2:C` });
      const hit = (vr.data.values || []).find((r) => String(r[0] || "").trim().toLowerCase() === String(clubs).trim().toLowerCase());
      if (hit && hit[2]) region = hit[2];
    } catch (e) { console.error("addPlayer venue region:", e.message); }
  }
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[ name, ig || "", ig ? "TRUE" : "FALSE", displayName || name, (gender || "M").toUpperCase(), region || "", ibbHostFix(photoUrl || ""), clubs || "", now ]] },
  });
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [["INITIAL", name, startElo, 0, 0, 0, now]] },
  });
  return respond(200, { success: true });
}

async function updatePlayer(body) {
  const { name, updates } = body;
  if (!name || !updates) return respond(400, { error: "name and updates required" });
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:J` });
  const rows = res.data.values || [];
  const ri = rows.findIndex((r) => r[0]?.toLowerCase() === name.toLowerCase());
  if (ri === -1) return respond(404, { error: "Player not found" });
  const sr = ri + 2, c = rows[ri];
  const updated = [
    updates.name || c[0] || "", updates.ig || c[1] || "", updates.ig ? "TRUE" : c[2] || "FALSE",
    updates.displayName || c[3] || c[0] || "", (updates.gender || c[4] || "M").toUpperCase(),
    updates.region || c[5] || "", ibbHostFix(updates.photoUrl || c[6] || ""), updates.clubs || c[7] || "", c[8] || "", c[9] || "",
  ];
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.players}!A${sr}:J${sr}`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [updated] },
  });
  return respond(200, { success: true });
}

async function claimProfile({ name, ig_handle, session_id }) {
  if (!name || !ig_handle) return respond(400, { error: "name and ig_handle required" });
  const sheets = getSheets();
  const now = new Date().toISOString();
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.claims}!A:E`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[name, ig_handle, session_id || "", "PENDING", now]] },
  });
  const existing = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:J` });
  const rows = existing.data.values || [];
  const ri = rows.findIndex((r) => r[0]?.toLowerCase() === name.toLowerCase());
  
  if (ri === -1) {
    await sheets.spreadsheets.values.append({
      spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED",
      requestBody: { values: [[name, ig_handle, "TRUE", name, "M", "", "", "", now]] },
    });
  } else {
    const sr = ri + 2;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID, range: `${TABS.players}!B${sr}:C${sr}`, valueInputOption: "USER_ENTERED",
      requestBody: { values: [[ig_handle, "TRUE"]] },
    });
  }
  return respond(200, { success: true });
}

// ── PROFILE EDIT REQUESTS (moderated: display name / IG / photo only) ──
const EDIT_REQUESTS_HEADER = ["Request_ID", "Player_Name", "Display_Name", "IG", "Photo_URL", "Status", "Created_At", "Resolved_At", "Email", "Gender", "Type", "Region"];
// Create the Edit_Requests tab (with header row) if it does not exist yet, so the
// feature is self-bootstrapping and the first submitted edit doesn't fail with
// "Unable to parse range: Edit_Requests!A:H".
async function ensureEditRequestsTab(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const existing = (meta.data.sheets || []).map((s) => s.properties.title);
  if (existing.includes(TABS.edit_requests)) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: TABS.edit_requests } } }] },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.edit_requests}!A1`, valueInputOption: "RAW",
    requestBody: { values: [EDIT_REQUESTS_HEADER] },
  });
}
async function submitEditRequest(body) {
  const { name } = body;
  if (!name) return respond(400, { error: "name required" });
  const sheets = getSheets();
  const pres = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:L` });
  const prows = pres.data.values || [];
  const pi = prows.findIndex((r) => r[0]?.toLowerCase() === name.toLowerCase());
  if (pi === -1) return respond(404, { error: "Player not found" });
  // Claim gate: once a profile has been claimed (Claim_Email in col L is set), any
  // further edit must present the SAME registered email. A brand-new claim requires
  // a valid email, which becomes the profile's Claim_Email on approval.
  const claimEmail = normEmail(prows[pi][11] || "");
  const submittedEmail = normEmail(body.email || "");
  if (claimEmail) {
    if (submittedEmail !== claimEmail) return respond(403, { error: "Email tidak cocok dengan yang terdaftar untuk profil ini." });
  } else {
    if (!validEmail(submittedEmail)) return respond(400, { error: "Email wajib diisi untuk klaim profil." });
  }
  await ensureEditRequestsTab(sheets);
  let photoUrl = "", photoError = "";
  const photoFolderId = process.env.GOOGLE_PHOTO_FOLDER_ID || process.env.REG_DRIVE_FOLDER_ID || "";
  try { if (body.photo) photoUrl = await uploadImage(body.photo, `pp_${String(name).replace(/[^a-z0-9]/gi, "_")}_${Date.now()}.jpg`, photoFolderId); }
  catch (e) { photoError = e.message || "upload failed"; console.error("edit photo upload:", photoError); }
  const reqId = "ER_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  const now = new Date().toISOString();
  const displayName = String(body.displayName || "").trim();
  const ig = String(body.ig || "").trim().replace(/^@+/, "");
  const gender = String(body.gender || "").trim().toUpperCase().startsWith("F") ? "F" : (String(body.gender || "").trim() ? "M" : "");
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.edit_requests}!A:J`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[reqId, name, displayName, ig, photoUrl, "PENDING", now, "", submittedEmail, gender]] },
  });
  return respond(200, { success: true, reqId, photoUrl, photoError });
}
// Live name check for the New Player Registration form: does a player with this
// name already exist? If so, the form recommends claiming instead of re-registering.
async function checkPlayerName(params) {
  const name = String((params && params.name) || "").trim();
  if (!name) return respond(200, { exists: false });
  const sheets = getSheets();
  const pres = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:A` });
  const hit = (pres.data.values || []).find((r) => normName(r[0]) === normName(name));
  if (!hit) return respond(200, { exists: false });
  const canonical = hit[0];
  return respond(200, { exists: true, name: canonical, slug: String(canonical).toLowerCase().replace(/[^a-z0-9]+/g, "") });
}
// New Player Registration (moderated like the claim flow). Files a PENDING request
// tagged Type=NEW; on approval a fresh Players row is created (see resolveEditRequest).
async function registerNewPlayer(body) {
  const first = String((body && body.firstName) || "").trim();
  const last = String((body && body.lastName) || "").trim();
  const name = (first + " " + last).replace(/\s+/g, " ").trim();
  if (!name) return respond(400, { error: "Nama depan & belakang wajib diisi." });
  const email = normEmail(body && body.email);
  if (!validEmail(email)) return respond(400, { error: "Email tidak valid." });
  const sheets = getSheets();
  const pres = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:A` });
  const exists = (pres.data.values || []).some((r) => normName(r[0]) === normName(name));
  if (exists) return respond(409, { error: "Nama sudah terdaftar. Silakan klaim profil tersebut.", exists: true, name, slug: String(name).toLowerCase().replace(/[^a-z0-9]+/g, "") });
  await ensureEditRequestsTab(sheets);
  let photoUrl = "", photoError = "";
  const photoFolderId = process.env.GOOGLE_PHOTO_FOLDER_ID || process.env.REG_DRIVE_FOLDER_ID || "";
  try { if (body.photo) photoUrl = await uploadImage(body.photo, `pp_${name.replace(/[^a-z0-9]/gi, "_")}_${Date.now()}.jpg`, photoFolderId); }
  catch (e) { photoError = e.message || "upload failed"; console.error("register photo upload:", photoError); }
  const reqId = "ER_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  const now = new Date().toISOString();
  const ig = String(body.ig || "").trim().replace(/^@+/, "");
  const gender = String(body.gender || "").trim().toUpperCase().startsWith("F") ? "F" : "M";
  const region = String(body.region || "").trim();
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.edit_requests}!A:L`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[reqId, name, name, ig, photoUrl, "PENDING", now, "", email, gender, "NEW", region]] },
  });
  return respond(200, { success: true, reqId, photoUrl, photoError });
}
async function listEditRequests(params) {
  const sheets = getSheets();
  // Read from row 1 (not A2:H) so requests are found whether or not a header
  // row exists — a manually-created tab has no header, putting the first
  // request in row 1. The header row itself is skipped by label below.
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.edit_requests}!A:L` }).catch(() => ({ data: { values: [] } }));
  const rows = res.data.values || [];
  const want = String(params.status || "PENDING").toUpperCase();
  const requests = rows
    .map((r) => ({ reqId: r[0], name: r[1], displayName: r[2] || "", ig: r[3] || "", photoUrl: ibbHostFix(r[4] || ""), status: (r[5] || "PENDING").toUpperCase(), createdAt: r[6] || "", resolvedAt: r[7] || "", email: r[8] || "", gender: r[9] || "", type: (r[10] || "EDIT").toUpperCase(), region: r[11] || "" }))
    .filter((x) => x.reqId && x.reqId !== EDIT_REQUESTS_HEADER[0] && (want === "ALL" || x.status === want))
    .reverse();
  return respond(200, { requests });
}
async function resolveEditRequest(body) {
  const { reqId, action } = body;
  if (!reqId || !action) return respond(400, { error: "reqId and action required" });
  const sheets = getSheets();
  // Read from row 1 so the sheet-row math (ri + 1) is correct regardless of
  // whether the tab has a header row.
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.edit_requests}!A:L` });
  const rows = res.data.values || [];
  const ri = rows.findIndex((r) => r[0] === reqId);
  if (ri === -1) return respond(404, { error: "Request not found" });
  const r = rows[ri], sr = ri + 1, now = new Date().toISOString();
  if (String(r[5] || "").toUpperCase() !== "PENDING") return respond(400, { error: "Already resolved" });
  if (action === "approve") {
    const pres = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:L` });
    const prows = pres.data.values || [];
    const pi = prows.findIndex((x) => x[0]?.toLowerCase() === String(r[1] || "").toLowerCase());
    // New-player registration (Type=NEW): approval creates a brand-new Players row.
    if (String(r[10] || "").toUpperCase() === "NEW") {
      if (pi !== -1) {
        // The name was taken since the form was filed → don't create a duplicate.
        await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.edit_requests}!F${sr}:H${sr}`, valueInputOption: "USER_ENTERED", requestBody: { values: [["REJECTED", r[6] || "", now]] } });
        return respond(200, { success: true, applied: false, reason: "name_taken" });
      }
      const nn = String(r[2] || r[1] || "").trim(), ig = String(r[3] || "").trim(), ph = String(r[4] || "").trim();
      const email = normEmail(r[8] || ""), gender = (String(r[9] || "").trim().toUpperCase() === "F") ? "F" : "M", region = String(r[11] || "").trim();
      // No ELO seed — the rating forms once they play recorded matches at a partner venue.
      const newRow = [nn, ig, "TRUE", nn, gender, region, ibbHostFix(ph), "", now, "", "", email];
      await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A:L`, valueInputOption: "USER_ENTERED", requestBody: { values: [newRow] } });
      await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.edit_requests}!F${sr}:H${sr}`, valueInputOption: "USER_ENTERED", requestBody: { values: [["APPROVED", r[6] || "", now]] } });
      return respond(200, { success: true, applied: true, created: true });
    }
    if (pi !== -1) {
      const psr = pi + 2, c = prows[pi];
      // Option A guard: if the profile is already claimed (Claim_Email set), only a
      // request from that SAME email may be approved. A stale/foreign claim is rejected
      // instead of overwriting the owner's profile.
      const existingClaim = normEmail(c[11] || ""), reqEmailG = normEmail(r[8] || "");
      if (existingClaim && reqEmailG && existingClaim !== reqEmailG) {
        await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.edit_requests}!F${sr}:H${sr}`, valueInputOption: "USER_ENTERED", requestBody: { values: [["REJECTED", r[6] || "", now]] } });
        return respond(200, { success: true, applied: false, reason: "email_mismatch" });
      }
      const nn = String(r[2] || "").trim(), ig = String(r[3] || "").trim(), ph = String(r[4] || "").trim();
      const reqEmail = normEmail(r[8] || ""), reqGender = String(r[9] || "").trim().toUpperCase();
      const genderVal = (reqGender === "F" || reqGender === "M") ? reqGender : (c[4] || "M");
      // Claim approval writes the profile to Players: it is now VERIFIED, its gender
      // is applied, and the registered email is stored in Claim_Email (col L). Option A:
      // the FIRST approved claim's email wins — keep an existing Claim_Email if set.
      // Passport edits change the canonical Name (col A); Display_Name (col D, used by
      // the turnamenpadel boards) is left untouched.
      const updated = [
        nn || c[0] || "", ig || c[1] || "", "TRUE",
        c[3] || "", genderVal, c[5] || "", ibbHostFix(ph || c[6] || ""), c[7] || "", c[8] || "", c[9] || "", c[10] || "",
        (String(c[11] || "").trim() || reqEmail || ""),
      ];
      await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A${psr}:L${psr}`, valueInputOption: "USER_ENTERED", requestBody: { values: [updated] } });
      // If the approval renamed the player (col A), re-point their ELO_Log and
      // Venue match rows to the new name so Playing History / ELO don't orphan.
      const oldName = String(c[0] || "").trim();
      if (nn && normName(nn) !== normName(oldName) && oldName) {
        try { await rebindPlayerNames(sheets, new Set([oldName.toLowerCase()]), nn); }
        catch (e) { console.error("rename rebind:", e.message); }
      }
    }
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.edit_requests}!F${sr}:H${sr}`, valueInputOption: "USER_ENTERED", requestBody: { values: [["APPROVED", r[6] || "", now]] } });
    return respond(200, { success: true, applied: true });
  }
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.edit_requests}!F${sr}:H${sr}`, valueInputOption: "USER_ENTERED", requestBody: { values: [["REJECTED", r[6] || "", now]] } });
  return respond(200, { success: true, applied: false });
}

// ── PLAYER ACCOUNTS: register / set-password / login / self-edit / claims ──

// Register: create (or resend) an account for a player, email a set-password link.
// Links to an existing Players row when the name matches (claim → admin approval);
// otherwise creates a new player. Always responds generically to avoid leaking which
// emails/names exist.
async function registerPlayer(body) {
  const email = normEmail(body && body.email);
  const name = String((body && body.name) || "").trim();
  if (!validEmail(email)) return respond(400, { error: "Email tidak valid" });
  if (!name) return respond(400, { error: "Nama wajib diisi" });
  const sheets = getSheets();
  await ensurePlayerAuthTab(sheets);

  const existingAuth = await findAuthByEmail(sheets, email);
  if (existingAuth && String(existingAuth.row[4] || "").toLowerCase() === "active") {
    return respond(200, { success: true, message: "Jika email valid, instruksi telah dikirim." });
  }

  // Match an existing player by normalized name.
  const pRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` });
  const pRows = pRes.data.values || [];
  const pi = pRows.findIndex((r) => normName(r[0]) === normName(name));
  const isClaim = pi !== -1;
  const playerName = isClaim ? pRows[pi][0] : name;

  // Prevent two accounts claiming the same player.
  if (isClaim) {
    const aRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.player_auth}!A2:K` }).catch(() => ({ data: { values: [] } }));
    const taken = (aRes.data.values || []).some((r) => normName(r[1]) === normName(playerName) && normEmail(r[0]) !== email && ["active", "pending_claim"].includes(String(r[4] || "").toLowerCase()));
    if (taken) return respond(200, { success: true, message: "Jika email valid, instruksi telah dikirim." });
  }

  // Create a new player row if the name is new.
  if (!isClaim) {
    const now = new Date().toISOString();
    await sheets.spreadsheets.values.append({
      spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED",
      requestBody: { values: [[name, "", "FALSE", name, (body.gender || "M").toUpperCase(), body.region || "", "", "", now]] },
    });
    await sheets.spreadsheets.values.append({
      spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED",
      requestBody: { values: [["INITIAL", name, 1350, 0, 0, 0, now]] },
    });
  }

  const rawToken = makeToken();
  const tokenHash = hashToken(rawToken);
  const exp = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  const now = new Date().toISOString();
  const rowVals = [email, playerName, "", "", "pending_set", tokenHash, exp, "set", isClaim ? "TRUE" : "FALSE", now, ""];
  if (existingAuth) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.player_auth}!A${existingAuth.rowIndex}:K${existingAuth.rowIndex}`, valueInputOption: "USER_ENTERED", requestBody: { values: [rowVals] } });
  } else {
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.player_auth}!A:K`, valueInputOption: "USER_ENTERED", requestBody: { values: [rowVals] } });
  }

  const link = `${appBaseUrl()}/set-password?e=${encodeURIComponent(email)}&token=${rawToken}`;
  const html = tplWelcomeSetPassword(playerName, link);
  try {
    await sendBrevoEmail(email, "Welcome to Trekkr — set your password 🎾", html);
  } catch (e) {
    console.error("register email:", e.message);
    return respond(502, { error: "Gagal mengirim email. Coba lagi nanti." });
  }
  return respond(200, { success: true, message: "Cek email untuk membuat kata sandi.", claim: isClaim });
}

// Set password from the emailed token → activates the account (or moves a claim to
// pending_claim awaiting admin approval).
async function setPlayerPassword(body) {
  const email = normEmail(body && body.email);
  const token = String((body && body.token) || "");
  const password = String((body && body.password) || "");
  if (!email || !token) return respond(400, { error: "Token tidak valid" });
  if (password.length < 8) return respond(400, { error: "Kata sandi minimal 8 karakter" });
  const sheets = getSheets();
  const found = await findAuthByEmail(sheets, email);
  if (!found) return respond(400, { error: "Token tidak valid atau kedaluwarsa" });
  const r = found.row;
  if (String(r[7] || "") !== "set" || hashToken(token) !== String(r[5] || "")) return respond(400, { error: "Token tidak valid atau kedaluwarsa" });
  if (r[6] && Date.now() > new Date(r[6]).getTime()) return respond(400, { error: "Link kedaluwarsa. Silakan daftar ulang." });
  const { salt, hash } = hashPassword(password);
  const isClaim = String(r[8] || "").toUpperCase() === "TRUE";
  const status = isClaim ? "pending_claim" : "active";
  // C=hash D=salt E=status F=token(clear) G=exp(clear) H=type(clear)
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.player_auth}!C${found.rowIndex}:H${found.rowIndex}`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[hash, salt, status, "", "", ""]] },
  });
  return respond(200, { success: true, status, claim: isClaim, message: isClaim ? "Kata sandi dibuat. Menunggu persetujuan admin sebelum kamu bisa mengubah passport." : "Kata sandi dibuat. Silakan login." });
}

// Login → returns a signed session token (valid 30 days).
async function loginPlayer(body) {
  const email = normEmail(body && body.email);
  const password = String((body && body.password) || "");
  if (!email || !password) return respond(400, { error: "Email dan kata sandi wajib diisi" });
  const sheets = getSheets();
  const found = await findAuthByEmail(sheets, email);
  if (!found) return respond(401, { error: "Email atau kata sandi salah" });
  const r = found.row, status = String(r[4] || "").toLowerCase();
  if (!["active", "pending_claim"].includes(status)) return respond(403, { error: "Akun belum aktif. Cek email untuk membuat kata sandi." });
  if (!verifyPassword(password, r[3], r[2])) return respond(401, { error: "Email atau kata sandi salah" });
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.player_auth}!K${found.rowIndex}`, valueInputOption: "USER_ENTERED", requestBody: { values: [[new Date().toISOString()]] } });
  const token = signSession({ email, name: r[1], exp: Date.now() + 30 * 24 * 3600 * 1000 });
  return respond(200, { success: true, token, name: r[1], status, canEdit: status === "active" });
}

// Authenticated self-edit of the owner's own passport (display name / IG / photo) —
// applied directly, no moderation. Requires an active (claim-approved) account.
async function updateOwnProfile(body) {
  const session = verifySession(body && body.token);
  if (!session) return respond(401, { error: "Sesi tidak valid. Silakan login ulang." });
  const sheets = getSheets();
  const found = await findAuthByEmail(sheets, session.email);
  if (!found || String(found.row[4] || "").toLowerCase() !== "active") return respond(403, { error: "Akun belum aktif / klaim belum disetujui admin." });
  const playerName = found.row[1];
  const pRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` });
  const pRows = pRes.data.values || [];
  const pi = pRows.findIndex((x) => normName(x[0]) === normName(playerName));
  if (pi === -1) return respond(404, { error: "Player tidak ditemukan" });
  const psr = pi + 2, c = pRows[pi];
  let photoUrl = c[6] || "", photoError = "";
  if (body.photo) {
    try { photoUrl = await uploadImage(body.photo, `pp_${String(playerName).replace(/[^a-z0-9]/gi, "_")}_${Date.now()}.jpg`, process.env.GOOGLE_PHOTO_FOLDER_ID || process.env.REG_DRIVE_FOLDER_ID || ""); }
    catch (e) { photoError = e.message || "upload failed"; console.error("self-edit photo:", photoError); }
  }
  const dn = body.displayName != null ? String(body.displayName).trim() : (c[3] || c[0] || "");
  const ig = body.ig != null ? String(body.ig).trim().replace(/^@+/, "") : (c[1] || "");
  // Keep the key name (col A) unchanged; only update display name / IG / photo / verified.
  const updated = [
    c[0] || "", ig || c[1] || "", ig ? "TRUE" : (c[2] || "FALSE"),
    dn || c[3] || c[0] || "", c[4] || "M", c[5] || "", photoUrl, c[7] || "", c[8] || "", c[9] || "",
  ];
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A${psr}:J${psr}`, valueInputOption: "USER_ENTERED", requestBody: { values: [updated] } });
  return respond(200, { success: true, displayName: dn, ig, photoUrl, photoError });
}

// Admin: list pending account claims (players registering against an existing name).
async function listAccountClaims(params) {
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.player_auth}!A2:K` }).catch(() => ({ data: { values: [] } }));
  const want = String((params && params.status) || "pending_claim").toLowerCase();
  const claims = (res.data.values || [])
    .map((r) => ({ email: r[0], name: r[1], status: String(r[4] || "").toLowerCase(), createdAt: r[9] || "" }))
    .filter((x) => x.email && (want === "all" || x.status === want))
    .reverse();
  return respond(200, { claims });
}

// Admin: approve/reject a claim (email identifies the account row).
async function resolveAccountClaim(body) {
  const email = normEmail(body && body.email);
  const action = String((body && body.action) || "");
  if (!email || !["approve", "reject"].includes(action)) return respond(400, { error: "email dan action wajib" });
  const sheets = getSheets();
  const found = await findAuthByEmail(sheets, email);
  if (!found) return respond(404, { error: "Akun tidak ditemukan" });
  if (String(found.row[4] || "").toLowerCase() !== "pending_claim") return respond(400, { error: "Klaim sudah diproses" });
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.player_auth}!E${found.rowIndex}`, valueInputOption: "USER_ENTERED", requestBody: { values: [[action === "approve" ? "active" : "rejected"]] } });
  return respond(200, { success: true, status: action === "approve" ? "active" : "rejected" });
}

// ── VENUES ──
function venueTabName(name) {
  return `Venue_${name.replace(/[^a-zA-Z0-9]/g, "_")}`;
}

// ── VENUE TAB SCHEMA (per-player gender) ──────────────────────────────────────
// Each venue match row holds a gender for EVERY player slot so Mixed Doubles
// (one man + one woman per team) is represented exactly. 13 columns:
//   0 Week | 1 Date | 2 P1_Team1 | 3 P2_Team1 | 4 P1_Team2 | 5 P2_Team2 |
//   6 Score_T1 | 7 Score_T2 |
//   8 P1_Team1_Gender | 9 P2_Team1_Gender | 10 P1_Team2_Gender | 11 P2_Team2_Gender |
//   12 Source_URL
// Legacy rows (pre-migration) had a single Gender in col 8 and Source_URL in col 9.
const VENUE_HEADER = [
  "Week", "Date", "P1_Team1", "P2_Team1", "P1_Team2", "P2_Team2",
  "Score_T1", "Score_T2",
  "P1_Team1_Gender", "P2_Team1_Gender", "P1_Team2_Gender", "P2_Team2_Gender",
  "Source_URL",
];
const VENUE_READ_RANGE = "A2:M"; // full data range for the 13-col layout

// Normalise any gender-ish value to "M" / "F". Returns `fallback` when unknown
// (empty when no fallback given, so callers can defer to the Players tab).
function toGender(v, fallback = "") {
  const s = String(v == null ? "" : v).toUpperCase().trim();
  if (s.startsWith("F")) return "F";
  if (s.startsWith("M")) return "M";
  return fallback;
}

// True when a venue row is in the legacy 10-col layout — none of the columns that
// only exist in the new layout (idx 10/11/12) carry data.
function isLegacyVenueRow(r) {
  return !String(r[10] || "").trim() && !String(r[11] || "").trim() && !String(r[12] || "").trim();
}

// Four per-player genders [P1_Team1, P2_Team1, P1_Team2, P2_Team2] from a venue row,
// transparently handling both the new and legacy layouts. Legacy rows apply their
// single gender to all four players (those matches were all-male or all-female).
function venueRowGenders(r) {
  if (isLegacyVenueRow(r)) {
    const g = toGender(r[8], "M");
    return [g, g, g, g];
  }
  return [toGender(r[8], ""), toGender(r[9], ""), toGender(r[10], ""), toGender(r[11], "")];
}

// Source_URL from col M (new layout) or col J (legacy row).
function venueRowSource(r) {
  return isLegacyVenueRow(r) ? (r[9] || "") : (r[12] || "");
}

// Derive the match category from four per-player genders:
//   all M -> "M" (Men's Doubles), all F -> "F" (Women's Doubles), otherwise "MIXED".
function matchCategory(genders) {
  const gs = genders.map((g) => toGender(g, "")).filter(Boolean);
  if (!gs.length) return "M";
  if (gs.every((g) => g === "M")) return "M";
  if (gs.every((g) => g === "F")) return "F";
  return "MIXED";
}

// Pull four per-player genders out of a client-supplied match object, accepting every
// shape a caller might send: a `genders` array/object, per-slot fields
// (p1t1Gender / p1t1_gender), or a single `gender` applied to the whole match (legacy).
// Unknown slots come back as "" so downstream code can fall back to the Players tab.
function extractMatchGenders(m) {
  if (m && Array.isArray(m.genders)) return m.genders.slice(0, 4).map((g) => toGender(g, ""));
  if (m && m.genders && typeof m.genders === "object") {
    return [m.genders.p1t1, m.genders.p2t1, m.genders.p1t2, m.genders.p2t2].map((g) => toGender(g, ""));
  }
  const perSlot = [
    m.p1t1Gender != null ? m.p1t1Gender : m.p1t1_gender,
    m.p2t1Gender != null ? m.p2t1Gender : m.p2t1_gender,
    m.p1t2Gender != null ? m.p1t2Gender : m.p1t2_gender,
    m.p2t2Gender != null ? m.p2t2Gender : m.p2t2_gender,
  ];
  if (perSlot.some((g) => g != null && String(g).trim() !== "")) return perSlot.map((g) => toGender(g, ""));
  const single = toGender(m.gender, "");
  return [single, single, single, single];
}

// Build a 13-col venue match row from names + per-player genders. `genders` may be an
// array [g1,g2,g3,g4], an object {p1t1,p2t1,p1t2,p2t2}, or a single string that is
// applied to all four slots (backward-compatible with single-gender callers). Any slot
// that can't be resolved to M/F falls back to "M".
function buildVenueRow({ week, date, p1t1, p2t1, p1t2, p2t2, scoreT1, scoreT2, genders, source }) {
  let g;
  if (Array.isArray(genders)) g = genders;
  else if (genders && typeof genders === "object") g = [genders.p1t1, genders.p2t1, genders.p1t2, genders.p2t2];
  else g = [genders, genders, genders, genders];
  return [
    week, date, p1t1 || "", p2t1 || "", p1t2 || "", p2t2 || "",
    scoreT1, scoreT2,
    toGender(g[0], "M"), toGender(g[1], "M"), toGender(g[2], "M"), toGender(g[3], "M"),
    source || "",
  ];
}

async function getVenues() {
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A2:P` });
  const rows = res.data.values || [];
  const venues = rows.map((r) => ({
    name: r[0] || "", location: r[1] || "", region: r[2] || "", schedule: r[3] || "",
    // col F holds the venue's RECLUB link (was "contact/social"); expose both the
    // legacy `contact` key and the clearer `reclubUrl` alias.
    prizePool: r[4] || "", contact: r[5] || "", reclubUrl: r[5] || "", logoUrl: r[6] || "", createdAt: r[7] || "", registerUrl: r[8] || "",
    featured: String(r[9] || "").toUpperCase() === "TRUE",
    sortOrder: r[10] != null && String(r[10]).trim() !== "" ? Number(r[10]) : null,
    hidden: String(r[11] || "").toUpperCase() === "TRUE",
    // Payment + admin contact (venue page booking). Cols M..P.
    bankName: r[12] || "", bankAccount: r[13] || "", bankHolder: r[14] || "", adminWa: r[15] || "",
  }));
  return respond(200, { venues });
}

async function addVenue(body) {
  const { name, location, region, schedule, prizePool, contact, logoUrl, registerUrl } = body;
  if (!name) return respond(400, { error: "Venue name required" });
  const sheets = getSheets();
  const now = new Date().toISOString();
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.venues}!A:I`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[ name, location || "", region || "", schedule || "", prizePool || "", contact || "", logoUrl || "", now, registerUrl || "" ]] },
  });
  const tabName = venueTabName(name);
  try {
    const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
    const exists = spreadsheet.data.sheets.some((s) => s.properties.title === tabName);
    if (!exists) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: SHEET_ID, requestBody: { requests: [{ addSheet: { properties: { title: tabName } } }] },
      });
      await sheets.spreadsheets.values.update({
        spreadsheetId: SHEET_ID, range: `${tabName}!A1:M1`, valueInputOption: "USER_ENTERED",
        requestBody: { values: [VENUE_HEADER] },
      });
    }
  } catch (e) { console.error("Error creating venue tab:", e); }
  return respond(200, { success: true });
}

async function updateVenue(body) {
  const { name, updates } = body;
  if (!name || !updates) return respond(400, { error: "name and updates required" });
  const sheets = getSheets();
  // A new logo may arrive as a base64 data URL. Upload it through the same image
  // pipeline the rest of the app uses (Supabase Storage; imgbb/Drive only as fallback)
  // and store the returned public URL in the Logo_URL column.
  let logoUrl = updates.logoUrl;
  if (updates.logo) {
    try {
      const safe = String(name).replace(/[^a-z0-9]/gi, "_");
      const folderId = process.env.GOOGLE_PHOTO_FOLDER_ID || process.env.REG_DRIVE_FOLDER_ID || "";
      logoUrl = await uploadImage(updates.logo, `venuelogo_${safe}_${Date.now()}.jpg`, folderId);
    } catch (e) { return respond(500, { error: "Logo upload failed: " + (e.message || e) }); }
  }
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A2:I` });
  const rows = res.data.values || [];
  const ri = rows.findIndex((r) => r[0]?.toLowerCase() === name.toLowerCase());
  if (ri === -1) return respond(404, { error: "Venue not found" });
  const sr = ri + 2, c = rows[ri];
  const updated = [
    updates.name || c[0] || "", updates.location || c[1] || "", updates.region || c[2] || "",
    updates.schedule || c[3] || "", updates.prizePool || c[4] || "", updates.contact || c[5] || "",
    logoUrl || c[6] || "", c[7] || "", updates.registerUrl || c[8] || "",
  ];
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.venues}!A${sr}:I${sr}`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [updated] },
  });
  // Payment + admin-contact fields live in cols M..P; write them separately so the
  // A:I update above never clobbers featured/order/hidden (J:L). Only touched when
  // one of these keys is present in the update.
  if (["bankName", "bankAccount", "bankHolder", "adminWa"].some((k) => updates[k] != null)) {
    const cur = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!M${sr}:P${sr}` }).catch(() => ({ data: { values: [] } }));
    const m = (cur.data.values && cur.data.values[0]) || [];
    const pay = [
      updates.bankName != null ? updates.bankName : (m[0] || ""),
      updates.bankAccount != null ? updates.bankAccount : (m[1] || ""),
      updates.bankHolder != null ? updates.bankHolder : (m[2] || ""),
      updates.adminWa != null ? updates.adminWa : (m[3] || ""),
    ];
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID, range: `${TABS.venues}!M${sr}:P${sr}`, valueInputOption: "USER_ENTERED",
      requestBody: { values: [pay] },
    });
  }
  return respond(200, { success: true, logoUrl: logoUrl || c[6] || "" });
}

function getWeekNumber(d) {
  d = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
}

async function getVenueMatches(venueName, params) {
  const sheets = getSheets();
  const tab = venueTabName(venueName);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${tab}!${VENUE_READ_RANGE}` }).catch(() => ({ data: { values: [] } }));
  const rows = res.data.values || [];
  let matches = rows.map((r) => {
    const [g1, g2, g3, g4] = venueRowGenders(r);
    return {
      week: r[0] || "", date: r[1] || "", p1t1: r[2] || "", p2t1: r[3] || "", p1t2: r[4] || "", p2t2: r[5] || "",
      scoreT1: parseInt(r[6]) || 0, scoreT2: parseInt(r[7]) || 0,
      // `gender` stays the match category (M / F / MIXED) for backward compatibility.
      gender: matchCategory([g1, g2, g3, g4]),
      genders: { p1t1: g1, p2t1: g2, p1t2: g3, p2t2: g4 },
      sourceUrl: venueRowSource(r),
    };
  });
  if (params.week) matches = matches.filter((m) => m.week === params.week);
  if (params.gender) matches = matches.filter((m) => m.gender === params.gender.toUpperCase());
  return respond(200, { matches, venue: venueName });
}

async function addVenueMatch(venueName, body) {
  const { matches } = body;
  if (!matches || !matches.length) return respond(400, { error: "matches array required" });
  const sheets = getSheets();
  const tab = venueTabName(venueName);
  const now = new Date().toISOString().split("T")[0];
  const weekNum = getWeekNumber(new Date());
  
  // Per-player gender for each match, so Mixed Doubles is written slot-by-slot.
  const matchGenders = matches.map((m) => extractMatchGenders(m));
  const rows = matches.map((m, i) => buildVenueRow({
    week: m.week || `W${weekNum}`, date: m.date || now,
    p1t1: m.p1t1, p2t1: m.p2t1, p1t2: m.p1t2, p2t2: m.p2t2,
    scoreT1: m.scoreT1 || 0, scoreT2: m.scoreT2 || 0,
    genders: matchGenders[i], source: m.sourceUrl || "",
  }));

  try {
    await sheets.spreadsheets.values.append({
      spreadsheetId: SHEET_ID, range: `${tab}!A:M`, valueInputOption: "USER_ENTERED",
      requestBody: { values: rows },
    });
  } catch (err) {
    return respond(500, { error: `Failed to write to venue tab. Make sure tab ${tab} exists.` });
  }

  // Map each player name to their own gender (first non-blank slot seen) so a newly
  // auto-created female player in a Mixed match gets "F", not the old hardcoded "M".
  const genderByName = {};
  matches.forEach((m, i) => {
    const g = matchGenders[i];
    [m.p1t1, m.p2t1, m.p1t2, m.p2t2].forEach((nm, s) => {
      const key = String(nm || "").toLowerCase();
      if (key && !genderByName[key] && g[s]) genderByName[key] = g[s];
    });
  });

  // Create new players if they don't exist + keep every player's clubs list current
  const newPlayers = [];
  let clubsUpdated = 0;
  try {
    const allPlayersNames = [...new Set(matches.flatMap((m) => [m.p1t1, m.p2t1, m.p1t2, m.p2t2]).filter(Boolean))];
    // Read name (col A) + clubs (col H) so we can append the venue to existing players.
    const pRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:H` });
    const pRows = pRes.data.values || [];
    const idx = {}; // lowercaseName -> { row: sheetRowNumber|null, clubs: string }
    pRows.forEach((r, i) => { idx[(r[0] || "").toLowerCase()] = { row: i + 2, clubs: r[7] || "" }; });

    const isoNow = new Date().toISOString();
    const seedElo = parseInt(body.startElo) || levelToElo(body.level) || 1200;
    const clubUpdates = []; // batched column-H writes for existing players

    for (const p of allPlayersNames) {
      const key = p.toLowerCase();
      if (!idx[key]) {
        // brand-new player — seed clubs with this venue
        newPlayers.push(p);
        await sheets.spreadsheets.values.append({
          spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED",
          requestBody: { values: [[ p, "", "FALSE", p, genderByName[key] || "M", "", "", venueName, isoNow ]] },
        });
        await sheets.spreadsheets.values.append({
          spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED",
          requestBody: { values: [["INITIAL", p, seedElo, 0, 0, 0, isoNow]] },
        });
        idx[key] = { row: null, clubs: venueName }; // mark as seen this batch
      } else {
        // existing player — append this venue to clubs if not already there
        const merged = mergeClub(idx[key].clubs, venueName);
        if (merged !== null && idx[key].row) {
          idx[key].clubs = merged;
          clubUpdates.push({ range: `${TABS.players}!H${idx[key].row}`, values: [[merged]] });
        }
      }
    }

    if (clubUpdates.length) {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: SHEET_ID,
        requestBody: { valueInputOption: "USER_ENTERED", data: clubUpdates },
      });
      clubsUpdated = clubUpdates.length;
    }
  } catch(e) { console.warn("Player auto-create / clubs update error:", e) }

  return respond(200, { success: true, added: rows.length, newPlayers, clubsUpdated });
}

// One-shot backfill. Two distinct sources, two distinct columns:
//   - Column H (clubs)       <- venue/community a player has played venue matches at
//   - Column K (tournaments) <- named tournament EVENTS a player has entered
// Manually-entered values already in either cell are preserved (kept first).
async function syncPlayerClubs() {
  const sheets = getSheets();

  // mergeSet: combine an existing comma cell with a Set of new labels, preserving order
  // (existing manual entries first, then new ones), deduped case-insensitively.
  const mergeSet = (cell, set) => {
    const existing = String(cell || "").split(",").map((s) => s.trim()).filter(Boolean);
    const seen = new Set(existing.map((s) => s.toLowerCase()));
    const out = [...existing];
    set.forEach((v) => { if (!seen.has(String(v).toLowerCase())) { out.push(v); seen.add(String(v).toLowerCase()); } });
    return out.join(", ");
  };

  // 1. Venue/community: scan each venue match tab (players in cols C/D/E/F = idx 2..5)
  const vRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A2:A` });
  const venueNames = (vRes.data.values || []).map((r) => r[0]).filter(Boolean);
  const venueByPlayer = {}; // lowercaseName -> Set(venueName)
  for (const vName of venueNames) {
    const tab = venueTabName(vName);
    const r = await sheets.spreadsheets.values
      .get({ spreadsheetId: SHEET_ID, range: `${tab}!A2:F` })
      .catch(() => ({ data: { values: [] } }));
    for (const row of (r.data.values || [])) {
      [row[2], row[3], row[4], row[5]].filter(Boolean).forEach((pname) => {
        const key = String(pname).trim().toLowerCase();
        if (!key) return;
        (venueByPlayer[key] || (venueByPlayer[key] = new Set())).add(vName);
      });
    }
  }

  // 2. Tournaments: entrant players get the EVENT NAME of the tournament they entered.
  //    Chain: Tournament_Entrants.Tournament_ID -> Tournaments.Event_ID -> Tournament_Events.Name
  const tournByPlayer = {}; // lowercaseName -> Set(eventName)
  let tournamentEntrants = 0;
  try {
    // Event_ID(0), Name(1) -> label = event Name only (venue is intentionally NOT recorded)
    const evRes = await sheets.spreadsheets.values
      .get({ spreadsheetId: SHEET_ID, range: `${TABS.t_events}!A2:B` })
      .catch(() => ({ data: { values: [] } }));
    const eventName = {}; // Event_ID -> tournament label
    (evRes.data.values || []).forEach((r) => {
      if (r[0]) eventName[r[0]] = (r[1] && String(r[1]).trim()) || "";
    });

    // Tournament_ID(0), Event_ID(1)
    const tRes = await sheets.spreadsheets.values
      .get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:B` })
      .catch(() => ({ data: { values: [] } }));
    const tourEvent = {}; // Tournament_ID -> Event_ID
    (tRes.data.values || []).forEach((r) => { if (r[0]) tourEvent[r[0]] = r[1] || ""; });

    // Tournament_ID(0), Entrant_ID(1), Player1_Name(2), _(3), Player2_Name(4)
    const enRes = await sheets.spreadsheets.values
      .get({ spreadsheetId: SHEET_ID, range: `${TABS.t_entrants}!A2:E` })
      .catch(() => ({ data: { values: [] } }));
    (enRes.data.values || []).forEach((r) => {
      const label = eventName[tourEvent[r[0]]];
      if (!label) return;
      [r[2], r[4]].filter(Boolean).forEach((pname) => {
        const key = String(pname).trim().toLowerCase();
        if (!key) return;
        (tournByPlayer[key] || (tournByPlayer[key] = new Set())).add(label);
        tournamentEntrants++;
      });
    });
  } catch (e) { console.warn("Tournament clubs scan error:", e); }

  // 3. Read players A:K, write H (venue/community) and K (tournaments) separately.
  const pRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` });
  const pRows = pRes.data.values || [];
  const updates = [];
  let clubsChanged = 0, tournChanged = 0;
  pRows.forEach((row, i) => {
    const key = (row[0] || "").trim().toLowerCase();
    const rowNum = i + 2;

    const vset = venueByPlayer[key];
    if (vset && vset.size) {
      const joined = mergeSet(row[7], vset);
      if (joined !== String(row[7] || "")) { updates.push({ range: `${TABS.players}!H${rowNum}`, values: [[joined]] }); clubsChanged++; }
    }

    const tset = tournByPlayer[key];
    if (tset && tset.size) {
      const joined = mergeSet(row[10], tset);
      if (joined !== String(row[10] || "")) { updates.push({ range: `${TABS.players}!K${rowNum}`, values: [[joined]] }); tournChanged++; }
    }
  });

  if (updates.length) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: { valueInputOption: "USER_ENTERED", data: updates },
    });
  }

  return respond(200, {
    success: true,
    engine: "clubs-sync-v3",
    venuesScanned: venueNames.length,
    tournamentEntrantsScanned: tournamentEntrants,
    clubsUpdated: clubsChanged,
    tournamentsUpdated: tournChanged,
  });
}

async function getVenueWeeklyRanking(venueName, params) {
  const sheets = getSheets();
  const tab = venueTabName(venueName);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${tab}!${VENUE_READ_RANGE}` }).catch(() => ({ data: { values: [] } }));
  const rows = res.data.values || [];
  const wkNum = (w) => parseInt(String(w || "").replace(/\D/g, ""), 10) || 0;
  const allWeeks = [...new Set(rows.map((r) => r[0]).filter(Boolean))].sort((a, b) => wkNum(b) - wkNum(a));
  const lastWeek = (rows.filter((r) => r[0]).slice(-1)[0] || [])[0];
  const week = params.week || lastWeek || allWeeks[0] || `W${getWeekNumber(new Date())}`;
  const weekMatches = rows.filter((r) => r[0] === week);
  const stats = {};

  weekMatches.forEach((r) => {
    const t1 = [r[2], r[3]].filter(Boolean);
    const t2 = [r[4], r[5]].filter(Boolean);
    const s1 = parseInt(r[6]) || 0;
    const s2 = parseInt(r[7]) || 0;
    // Each player is bucketed by their OWN gender (their slot's cell), so a woman in a
    // Mixed Doubles match still ranks on the Women's leaderboard. Blank cells are
    // resolved from the Players tab below.
    const [g1, g2, g3, g4] = venueRowGenders(r);
    const slotGender = { [r[2]]: g1, [r[3]]: g2, [r[4]]: g3, [r[5]]: g4 };

    [...t1, ...t2].forEach((p) => {
      if (!stats[p]) stats[p] = { w: 0, l: 0, played: 0, pd: 0, gender: "" };
      if (!stats[p].gender) stats[p].gender = toGender(slotGender[p], "");
    });
    t1.forEach((p) => { stats[p].pd += (s1 - s2); });
    t2.forEach((p) => { stats[p].pd += (s2 - s1); });
    if (s1 > s2) {
      t1.forEach((p) => { stats[p].w++; stats[p].played++; });
      t2.forEach((p) => { stats[p].l++; stats[p].played++; });
    } else if (s2 > s1) {
      t2.forEach((p) => { stats[p].w++; stats[p].played++; });
      t1.forEach((p) => { stats[p].l++; stats[p].played++; });
    } else {
      [...t1, ...t2].forEach((p) => { stats[p].played++; });
    }
  });

  const eRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` });
  const eRows = eRes.data.values || [];
  const latestElo = {};
  eRows.forEach((r) => { if (r[1]) latestElo[r[1].toLowerCase()] = parseInt(r[2]) || 1350; });

  // Per-player ELO change *within this game week*, so the ranking can show how
  // much a player moved this week rather than only their carried-over career
  // ELO (a champion by wins may still sit below a higher-rated runner-up).
  // ELO_Log rows: [session, player, new_elo, elo_change, w, l, ts]. We attribute
  // a log entry to the week when its timestamp falls inside the week's match
  // window (padded a day), since venue matches and their ELO_Log entries are
  // written together per session.
  const DAY = 864e5;
  const weekTs = weekMatches.map((r) => Date.parse(r[1])).filter((n) => !isNaN(n));
  const wkLo = weekTs.length ? Math.min(...weekTs) - DAY : -Infinity;
  const wkHi = weekTs.length ? Math.max(...weekTs) + DAY : Infinity;
  const eloDelta = {};
  eRows.forEach((r) => {
    if (!r[1]) return;
    const t = Date.parse(r[6]);
    if (isNaN(t) || t < wkLo || t > wkHi) return;
    const k = r[1].toLowerCase();
    eloDelta[k] = (eloDelta[k] || 0) + (parseInt(r[3]) || 0);
  });

  // Join the global Players tab so the leaderboard can show photos/display names.
  // Match by normalised name (case/space-insensitive) to survive minor mismatches.
  const pRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` }).catch(() => ({ data: { values: [] } }));
  const info = {};
  (pRes.data.values || []).forEach((r) => {
    if (!r[0]) return;
    info[normName(r[0])] = { displayName: r[3] || r[0], verified: r[2] === "TRUE", photoUrl: ibbHostFix(r[6] || ""), region: r[5] || "", gender: toGender(r[4], "") };
  });

  let ranking = Object.keys(stats).map((p) => {
    const gi = info[normName(p)] || {};
    return {
      name: p, displayName: gi.displayName || p, w: stats[p].w, l: stats[p].l, pd: stats[p].pd, played: stats[p].played,
      // Prefer the gender from the match row; fall back to the player's profile, then "M".
      gender: stats[p].gender || gi.gender || "M", elo: latestElo[p.toLowerCase()] || 1350,
      eloChange: eloDelta[p.toLowerCase()] || 0,
      photoUrl: gi.photoUrl || "", verified: !!gi.verified, region: gi.region || "",
    };
  });

  ranking.sort((a, b) => b.w - a.w || b.pd - a.pd || b.elo - a.elo);
  if (params.gender) ranking = ranking.filter((p) => p.gender === params.gender.toUpperCase());
  const matches = weekMatches.map((r) => {
    const [g1, g2, g3, g4] = venueRowGenders(r);
    return {
      t1: [r[2], r[3]].filter(Boolean), t2: [r[4], r[5]].filter(Boolean),
      s1: parseInt(r[6]) || 0, s2: parseInt(r[7]) || 0,
      gender: matchCategory([g1, g2, g3, g4]),
      genders: { p1t1: g1, p2t1: g2, p1t2: g3, p2t2: g4 },
      ts: r[1] || "",
    };
  });
  return respond(200, { week, weeks: allWeeks, venue: venueName, ranking, matches });
}

// ── SESSIONS ──

// Normalize a raw match list (as sent by the PlayRank clients) to {names[4], s1, s2},
// dropping anything without 4 named players and two numeric scores.
function normMatchList(matches) {
  if (!Array.isArray(matches)) return [];
  return matches.map((m) => ({
    names: [m.p1t1, m.p2t1, m.p1t2, m.p2t2].map((n) => String(n || "").trim()),
    s1: parseInt(m.scoreT1, 10), s2: parseInt(m.scoreT2, 10),
  })).filter((m) => m.names.every(Boolean) && !isNaN(m.s1) && !isNaN(m.s2));
}

// Option C (server-authoritative ELO). Given a session's raw ordered matches,
// seed each player's current ELO (latest ELO_Log row) + career match count
// (Σ wins+losses across ELO_Log), then REPLAY every match through the
// calibration-aware engine so the STORED numbers are computed by the server,
// not trusted from the client. A player counts as calibrating until CALIB_MATCHES
// career matches; the flag is re-evaluated per match so it flips off mid-session
// once the threshold is crossed. Returns one summary row per player who played,
// same shape saveSession writes. Returns null when there are no usable matches
// (so saveSession can fall back to the client's elo_results).
async function computeSessionElo(sheets, matches) {
  const list = normMatchList(matches);
  if (!list.length) return null;
  let eloRows = [];
  try { const er = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` }); eloRows = er.data.values || []; } catch (e) {}
  const st = {};
  const getP = (name) => {
    const k = normName(name);
    if (!st[k]) st[k] = { name, elo: 1350, matchCount: 0, w: 0, l: 0, startElo: undefined, firstElo: undefined, cw: 0, cl: 0, seedMatches: undefined };
    return st[k];
  };
  // Seed: latest row wins for ELO; career matches = Σ(w+l) across all rows;
  // firstElo = earliest recorded ELO (for trajectory); cw/cl = career W/L.
  eloRows.forEach((r) => {
    const nm = r[1]; if (!nm) return;
    const p = getP(nm);
    const elo = parseInt(r[2], 10); if (!isNaN(elo)) { if (p.firstElo === undefined) p.firstElo = elo; p.elo = elo; }
    const w = parseInt(r[4], 10) || 0, l = parseInt(r[5], 10) || 0;
    p.matchCount += w + l; p.cw += w; p.cl += l;
  });
  // Replay this session's matches in order.
  for (const m of list) {
    const P = m.names.map(getP);
    P.forEach((p) => {
      if (p.startElo === undefined) p.startElo = p.elo;
      if (p.firstElo === undefined) p.firstElo = p.elo;   // brand-new player: baseline = seed
      if (p.seedMatches === undefined) p.seedMatches = p.matchCount;  // career matches before this session
      p.calibrating = p.matchCount < CALIB_MATCHES;
    });
    const res = rmCalcElo(
      { name: P[0].name, elo: P[0].elo, matchCount: P[0].matchCount, calibrating: P[0].calibrating },
      { name: P[1].name, elo: P[1].elo, matchCount: P[1].matchCount, calibrating: P[1].calibrating },
      { name: P[2].name, elo: P[2].elo, matchCount: P[2].matchCount, calibrating: P[2].calibrating },
      { name: P[3].name, elo: P[3].elo, matchCount: P[3].matchCount, calibrating: P[3].calibrating },
      m.s1, m.s2);
    res.forEach((r, i) => { const p = P[i]; p.elo = r.newElo; p.matchCount += 1; p.w += r.w; p.l += r.l; });
  }
  return Object.values(st)
    .filter((p) => (p.w + p.l) > 0)
    .map((p) => {
      const careerW = p.cw + p.w, careerL = p.cl + p.l, careerN = careerW + careerL;
      return {
        player: p.name, new_elo: p.elo, elo_change: p.elo - (p.startElo || 0), w: p.w, l: p.l,
        calibrating: p.matchCount < CALIB_MATCHES,
        // --- Step 5 flag inputs (dominant-calibration detection) ---
        matchesAfter: p.matchCount,
        gain: p.elo - (p.firstElo != null ? p.firstElo : (p.startElo || p.elo)),
        winRate: careerN ? careerW / careerN : 0,
        seedCalibrating: (p.seedMatches || 0) < CALIB_MATCHES,
      };
    });
}

// Step 5 — flag a calibrating player whose performance is dominant enough to
// suggest a mis-seed / sandbagging, so an admin can review or re-seed EARLY
// (from the 5th match) instead of waiting the full 3 sessions. Tunable.
const FLAG_MIN_MATCHES = 5;    // evaluate from the 5th career match
const FLAG_GAIN        = 200;  // ELO climbed >= this from first recorded ELO
const FLAG_WINRATE     = 0.80; // career win rate >= this
function detectCalibrationFlags(results) {
  return (results || [])
    .filter((r) => r.seedCalibrating && r.matchesAfter >= FLAG_MIN_MATCHES && r.gain >= FLAG_GAIN && r.winRate >= FLAG_WINRATE)
    .map((r) => ({ player: r.player, reason: "dominant-calibration", gain: Math.round(r.gain), winRate: Math.round(r.winRate * 100), matches: r.matchesAfter, elo: r.new_elo }));
}
// Persist new flags (dedup: skip if an OPEN flag for that player already exists).
async function raiseCalibrationFlags(flags) {
  if (!flags || !flags.length || !supaOn()) return;
  for (const f of flags) {
    try {
      const open = await supaRest("GET", `calibration_flags?player=eq.${encodeURIComponent(f.player)}&status=eq.open&select=id&limit=1`);
      if (open && open.length) continue;
      await supaRest("POST", "calibration_flags", [{ player: f.player, reason: f.reason, gain: String(f.gain), win_rate: String(f.winRate), matches: String(f.matches), elo: String(f.elo), status: "open" }], "return=minimal");
    } catch (e) { /* best-effort */ }
  }
}
// Open calibration flags — for admin review UIs (e.g. the Ranked Match player list).
async function listCalibrationFlags() {
  if (!supaOn()) return respond(200, { flags: [] });
  try {
    const rows = await supaRest("GET", "calibration_flags?status=eq.open&order=id.desc&select=id,player,reason,gain,win_rate,matches,elo,created_at");
    return respond(200, { flags: rows || [] }, { "Cache-Control": "no-store" });
  } catch (e) { return respond(200, { flags: [] }); }
}
// Admin marks a flag reviewed. Accepts { player } (resolves all open for that
// player) or { id } (a single flag).
async function resolveCalibrationFlag(body) {
  const b = body || {};
  if (!supaOn()) return respond(200, { ok: true });
  try {
    if (b.id != null) await supaRest("PATCH", `calibration_flags?id=eq.${encodeURIComponent(b.id)}`, { status: "resolved" });
    else if (b.player) await supaRest("PATCH", `calibration_flags?player=eq.${encodeURIComponent(b.player)}&status=eq.open`, { status: "resolved" });
    else return respond(400, { error: "player atau id wajib diisi" });
    return respond(200, { ok: true });
  } catch (e) { return respond(500, { error: "Gagal resolve flag" }); }
}

async function saveSession(body) {
  const { sessionName, venue, sourceUrl, matchCount, playerCount, players, matches, elo_results } = body;
  const sheets = getSheets();
  const sessionId = `SES_${Date.now()}`;
  const now = new Date().toISOString();

  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.sessions}!A:I`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[ sessionId, sessionName || "Manual Entry", sourceUrl || "", "Americano", "N/A", venue || "Unknown", playerCount || 0, matchCount || 0, now ]] },
  });

  // Option C: recompute ELO on the server (calibration-aware) when raw matches
  // are provided; otherwise fall back to the client's elo_results so older
  // clients and Americano imports keep working unchanged.
  let results = null, source = "client";
  try {
    const server = await computeSessionElo(sheets, matches);
    if (server && server.length) { results = server; source = "server"; }
  } catch (e) { console.error("computeSessionElo:", e); }
  if (!results && elo_results && elo_results.length > 0) {
    results = elo_results.map((r) => ({ player: r.player, new_elo: r.new_elo || 1350, elo_change: r.elo_change || 0, w: r.w || 0, l: r.l || 0 }));
  }

  if (results && results.length > 0) {
    const eloRows = results.map((r) => [ sessionId, r.player, r.new_elo || 1350, r.elo_change || 0, r.w || 0, r.l || 0, now ]);
    await sheets.spreadsheets.values.append({
      spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED",
      requestBody: { values: eloRows },
    });
  }

  // Step 5: flag dominant-calibration performers (only on the server-authoritative
  // path, which carries the trajectory inputs). Best-effort persist + return.
  let flags = [];
  if (source === "server") {
    flags = detectCalibrationFlags(results);
    await raiseCalibrationFlags(flags);
  }

  return respond(200, { success: true, sessionId, source, results: results || [], flags });
}

async function listSessions(params) {
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.sessions}!A2:I` });
  const rows = res.data.values || [];
  let sessions = rows.map((r) => ({
    id: r[0], name: r[1], sourceUrl: r[2], format: r[3], courts: r[4], venue: r[5], playerCount: r[6], roundCount: r[7], createdAt: r[8],
  }));
  if (params.venue) sessions = sessions.filter((s) => s.venue.toLowerCase().includes(params.venue.toLowerCase()));
  return respond(200, { sessions });
}

async function recordManualMatch(body) {
  const { venue, gender, p1t1, p2t1, p1t2, p2t2, scoreT1, scoreT2, levels } = body || {};
  const names = [p1t1, p2t1, p1t2, p2t2].map((n) => String(n || "").trim());
  if (names.some((n) => !n)) return respond(400, { error: "All four players are required" });
  if (new Set(names.map((n) => n.toLowerCase())).size !== 4) return respond(400, { error: "The four players must be distinct" });
  const s1 = parseInt(scoreT1, 10), s2 = parseInt(scoreT2, 10);
  if (isNaN(s1) || isNaN(s2)) return respond(400, { error: "Both scores are required" });
  if (!venue || !String(venue).trim()) return respond(400, { error: "Venue / community is required" });
  const venueName = String(venue).trim();
  // Per-player genders (Mixed Doubles aware). `pg[i]` aligns with `names[i]`.
  const pg = extractMatchGenders(body);
  const lv = levels || {};
  const sheets = getSheets();

  // current ELO + match count per player (latest row per player wins)
  let eloRows = [];
  try { const er = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` }); eloRows = er.data.values || []; } catch (e) {}
  const latest = {}, mcount = {};
  // matchCount = Σ(menang+kalah) karier (sama dengan computeSessionElo), bukan jumlah baris.
  eloRows.forEach((r) => { const nm = r[1] || ""; if (!nm) return; const k = normName(nm); latest[k] = parseInt(r[2], 10) || 1350; mcount[k] = (mcount[k] || 0) + (parseInt(r[4], 10) || 0) + (parseInt(r[5], 10) || 0); });
  const mk = (name) => { const k = normName(name); return latest[k] != null ? { name, elo: latest[k], matchCount: mcount[k] || 0 } : { name, elo: levelToElo(lv[name]), matchCount: 0 }; };
  const P = names.map(mk);
  const results = rmCalcElo(P[0], P[1], P[2], P[3], s1, s2);

  // Look up the venue once: whether it already exists + its registered region
  // (Venues tab col C), so brand-new players inherit both venue and region.
  let venueExists = false, venueRegionVal = "";
  try {
    const vr = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A2:C` });
    const hit = (vr.data.values || []).find((r) => (r[0] || "").trim().toLowerCase() === venueName.toLowerCase());
    if (hit) { venueExists = true; venueRegionVal = hit[2] || ""; }
  } catch (e) {}

  // create brand-new players in the Players tab (region inherited from the venue)
  try {
    const pr = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:A` });
    const have = new Set((pr.data.values || []).map((r) => (r[0] || "").toLowerCase()));
    const isoNow = new Date().toISOString();
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      if (!have.has(name.toLowerCase())) {
        await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED", requestBody: { values: [[name, "", "FALSE", name, pg[i] || "M", venueRegionVal, "", venueName, isoNow]] } });
        have.add(name.toLowerCase());
      }
    }
  } catch (e) { console.error("record-match players:", e); }

  // register venue + ensure its match-log tab, then append the match
  try {
    if (!venueExists) await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A:I`, valueInputOption: "USER_ENTERED", requestBody: { values: [[venueName, "Community", "", "", "", "", "", new Date().toISOString(), ""]] } });
  } catch (e) {}
  const tab = venueTabName(venueName);
  try {
    const ss = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
    if (!ss.data.sheets.some((s) => s.properties.title === tab)) {
      await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { requests: [{ addSheet: { properties: { title: tab } } }] } });
      await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${tab}!A1:M1`, valueInputOption: "USER_ENTERED", requestBody: { values: [VENUE_HEADER] } });
    }
  } catch (e) { console.error("record-match tab:", e); }
  const dateStr = new Date().toISOString().split("T")[0];
  const matchRow = buildVenueRow({ week: `W${getWeekNumber(new Date())}`, date: dateStr, p1t1, p2t1, p1t2, p2t2, scoreT1: s1, scoreT2: s2, genders: pg, source: "superadmin" });
  try { await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${tab}!A:M`, valueInputOption: "USER_ENTERED", requestBody: { values: [matchRow] } }); }
  catch (e) { return respond(500, { error: "Failed to write match to venue tab" }); }

  // write ELO to ELO_Log via a session so the leaderboard updates
  const sessionId = `SES_${Date.now()}`;
  const tsNow = new Date().toISOString();
  try {
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.sessions}!A:I`, valueInputOption: "USER_ENTERED", requestBody: { values: [[sessionId, "Manual Match (Superadmin)", "", "Manual", "N/A", venueName, 4, 1, tsNow]] } });
    const logRows = results.map((r) => [sessionId, r.name, r.newElo, r.delta, r.w, r.l, tsNow]);
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED", requestBody: { values: logRows } });
  } catch (e) { return respond(500, { error: "Match saved but ELO write failed: " + e.message }); }

  return respond(200, { success: true, sessionId, venue: venueName, results: results.map((r) => ({ name: r.name, newElo: r.newElo, delta: r.delta, w: r.w, l: r.l })) });
}

// Batch import: read ELO/state ONCE, compute ALL matches in memory in order (identical
// to running record-match sequentially), then write in a few batched calls. Validates
// everything up-front — nothing is written unless every row is valid (all-or-nothing).
// Walkover / walk-out: slot placeholder ("[Walk Over] 1", "Walk Out 2", "- Walk Out 1 -")
// atau pemain asli bertanda walk out ("Nama [walk Out]"). Standar rating: match WO
// tetap tercatat (klasemen liga menghitungnya), tapi TIDAK mengubah rating siapa pun
// dan placeholder tidak dibuat sebagai pemain.
const WALKOVER_RE = /walk\s*-?\s*(over|out)|\bw\/o\b/i;
function isWalkoverName(n) { return WALKOVER_RE.test(String(n || "")); }
function isWalkoverMatch(names) { return (names || []).some(isWalkoverName); }

async function importMatches(body) {
  const raw = (body && body.matches) || [];
  const newPlayerLevel = String((body && body.newPlayerLevel) || "Lower Bronze");
  if (!Array.isArray(raw) || !raw.length) return respond(400, { error: "No matches provided" });
  const matches = [], errors = [];
  raw.forEach((m, i) => {
    const venue = String(m.venue || "").trim();
    // Per-player genders (Mixed Doubles aware); each defaults to "M" when unknown.
    const pg = extractMatchGenders(m).map((x) => x || "M");
    const names = [m.p1t1, m.p2t1, m.p1t2, m.p2t2].map((n) => String(n || "").trim());
    const s1 = parseInt(m.scoreT1, 10), s2 = parseInt(m.scoreT2, 10);
    const rowNo = m.row || i + 1;
    if (!venue) errors.push(`Row ${rowNo}: venue missing`);
    if (names.some((n) => !n)) errors.push(`Row ${rowNo}: four players required`);
    else if (new Set(names.map((n) => n.toLowerCase())).size !== 4) errors.push(`Row ${rowNo}: players must be distinct`);
    if (isNaN(s1) || isNaN(s2)) errors.push(`Row ${rowNo}: scores must be numbers`);
    matches.push({ venue, pg, names, s1, s2, rowNo, week: String(m.week == null ? "" : m.week).trim() });
  });
  if (errors.length) return respond(400, { error: "Validation failed", details: errors.slice(0, 50) });

  const sheets = getSheets();
  let eloRows = [];
  try { const er = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` }); eloRows = er.data.values || []; } catch (e) {}
  const latest = {}, mcount = {};
  // matchCount = Σ(menang+kalah) karier (sama dengan computeSessionElo), bukan jumlah baris.
  eloRows.forEach((r) => { const nm = r[1] || ""; if (!nm) return; const k = normName(nm); latest[k] = parseInt(r[2], 10) || 1350; mcount[k] = (mcount[k] || 0) + (parseInt(r[4], 10) || 0) + (parseInt(r[5], 10) || 0); });
  const existingPlayers = new Set();
  try { const pr = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:A` }); (pr.data.values || []).forEach((r) => { if (r[0]) existingPlayers.add(r[0].toLowerCase()); }); } catch (e) {}
  const existingVenues = new Set();
  const venueRegion = {}; // venue name (lower) -> region, so new players inherit it
  try { const vr = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A2:C` }); (vr.data.values || []).forEach((r) => { if (r[0]) { const k = String(r[0]).trim().toLowerCase(); existingVenues.add(k); if (r[2]) venueRegion[k] = r[2]; } }); } catch (e) {}
  const sheetTitles = new Set();
  try { const ss = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID }); ss.data.sheets.forEach((s) => sheetTitles.add(s.properties.title)); } catch (e) {}

  // Week column drives the league "Series" split. Optional: an admin can pass a
  // series/week per batch (body.week) or per row (m.week) — e.g. "1", "2" — so each
  // import becomes its own Series. When absent, fall back to the calendar ISO week
  // (unchanged behaviour, used by PlayRank weekly rankings).
  const batchWeek = String((body && body.week != null ? body.week : "")).trim();
  const defaultWeek = `W${getWeekNumber(new Date())}`;
  const dateStr = new Date().toISOString().split("T")[0], tsNow = new Date().toISOString();
  const sessionId = `SES_IMP_${Date.now()}`;
  const eloLogRows = [], venueRows = {}, venueDisplay = {}, newPlayerRows = [], newVenueRows = [], stat = {};
  const mk = (name) => { const k = normName(name); return latest[k] != null ? { name, elo: latest[k], matchCount: mcount[k] || 0 } : { name, elo: levelToElo(newPlayerLevel), matchCount: 0 }; };

  let walkovers = 0;
  for (const m of matches) {
    const [n1, n2, n3, n4] = m.names;
    const wo = isWalkoverMatch(m.names);
    if (wo) walkovers++;
    const results = wo ? [] : rmCalcElo(mk(n1), mk(n2), mk(n3), mk(n4), m.s1, m.s2);
    results.forEach((r) => {
      const k = normName(r.name);
      latest[k] = r.newElo; mcount[k] = (mcount[k] || 0) + r.w + r.l;
      eloLogRows.push([sessionId, r.name, r.newElo, r.delta, r.w, r.l, tsNow]);
      if (!stat[r.name]) stat[r.name] = { w: 0, l: 0, played: 0, elo: r.newElo };
      stat[r.name].w += r.w; stat[r.name].l += r.l; stat[r.name].played += 1; stat[r.name].elo = r.newElo;
    });
    m.names.forEach((n, i) => { const k = n.toLowerCase(); if (!isWalkoverName(n) && !existingPlayers.has(k)) { existingPlayers.add(k); newPlayerRows.push([n, "", "FALSE", n, m.pg[i] || "M", venueRegion[String(m.venue).toLowerCase()] || "", "", m.venue, tsNow]); } });
    const tab = venueTabName(m.venue);
    if (!venueRows[tab]) { venueRows[tab] = []; venueDisplay[tab] = m.venue; }
    const wk = m.week || batchWeek || defaultWeek;
    venueRows[tab].push(buildVenueRow({ week: wk, date: dateStr, p1t1: n1, p2t1: n2, p1t2: n3, p2t2: n4, scoreT1: m.s1, scoreT2: m.s2, genders: m.pg, source: "import" }));
    const vk = m.venue.toLowerCase();
    if (!existingVenues.has(vk)) { existingVenues.add(vk); newVenueRows.push([m.venue, "Community", "", "", "", "", "", tsNow, ""]); }
  }

  const addReqs = [];
  Object.keys(venueRows).forEach((tab) => { if (!sheetTitles.has(tab)) addReqs.push({ addSheet: { properties: { title: tab } } }); });
  if (addReqs.length) {
    try {
      await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { requests: addReqs } });
      for (const req of addReqs) {
        const tab = req.addSheet.properties.title;
        await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${tab}!A1:M1`, valueInputOption: "USER_ENTERED", requestBody: { values: [VENUE_HEADER] } });
      }
    } catch (e) { return respond(500, { error: "Failed creating venue tabs: " + e.message }); }
  }
  if (newVenueRows.length) { try { await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A:I`, valueInputOption: "USER_ENTERED", requestBody: { values: newVenueRows } }); } catch (e) {} }
  if (newPlayerRows.length) { try { await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED", requestBody: { values: newPlayerRows } }); } catch (e) { return respond(500, { error: "Failed creating players: " + e.message }); } }
  for (const tab of Object.keys(venueRows)) {
    try { await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${tab}!A:M`, valueInputOption: "USER_ENTERED", requestBody: { values: venueRows[tab] } }); }
    catch (e) { return respond(500, { error: `Failed writing venue ${venueDisplay[tab]}: ` + e.message }); }
  }
  try {
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.sessions}!A:I`, valueInputOption: "USER_ENTERED", requestBody: { values: [[sessionId, "Tournament Import", "", "Import", "N/A", Object.values(venueDisplay).join(", ").slice(0, 80), Object.keys(stat).length, matches.length, tsNow]] } });
    if (eloLogRows.length) await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED", requestBody: { values: eloLogRows } });
  } catch (e) { return respond(500, { error: "ELO write failed: " + e.message }); }

  const players = Object.keys(stat).map((n) => ({ name: n, elo: stat[n].elo, w: stat[n].w, l: stat[n].l, played: stat[n].played })).sort((a, b) => b.elo - a.elo);
  return respond(200, { success: true, imported: matches.length, walkovers, sessionId, players });
}

// ── ELO / LEADERBOARD ──
// POST /api/elo/set-level { name, elo } — superadmin only (Des 2026).
// Deliberate re-level: appends one CURATION row to ELO_Log (same 7 columns as
// every ELO row: session, player, new_elo, elo_change=0, wins=0, losses=0, time).
// The latest row is the player's rating, so this sets it without touching any
// match history or the ELO calculation; wins/losses 0 keeps match counts intact.
async function setPlayerLevel(body) {
  const b = body || {};
  const want = String(b.name || "").trim();
  const elo = parseInt(b.elo, 10);
  if (!want) return respond(400, { error: "name required" });
  if (!Number.isFinite(elo) || elo < 400 || elo > 3500) return respond(400, { error: "elo must be between 400 and 3500" });
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:C` });
  // Prefer the Players-tab spelling; fall back to the ELO_Log spelling for rated
  // players who have no Players row.
  const rec = (await playerLookup())[normName(want)];
  let canon = rec ? rec.name : "", current = null;
  const key = normName(canon || want);
  for (const r of (res.data.values || [])) {
    if (r[1] && normName(r[1]) === key) { if (!rec) canon = r[1]; current = parseInt(r[2], 10); }
  }
  if (!canon) return respond(404, { error: `Player "${want.slice(0, 60)}" not found` });
  const old = Number.isFinite(current) ? current : 1350;
  const now = new Date().toISOString();
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED",
    // elo_change 0: a re-level is not a result — a non-zero delta would show up as a
    // fake win/loss streak and "last change" on the passport.
    requestBody: { values: [["CURATION", canon, elo, 0, 0, 0, now]] },
  });
  return respond(200, { success: true, name: canon, oldElo: old, newElo: elo });
}

async function getLatestElo() {
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` });
  const rows = res.data.values || [];
  const latest = {}, career = {};
  rows.forEach((r) => {
    if (r[1]) {
      latest[r[1]] = { sessionId: r[0], elo: parseInt(r[2]) || 1350, delta: parseInt(r[3]) || 0, w: parseInt(r[4]) || 0, l: parseInt(r[5]) || 0, timestamp: r[6] || "" };
      // career matches = Σ(wins+losses) across ALL rows (the last-row w/l alone
      // understates it). Used for calibration status + anchor-pool detection.
      career[r[1]] = (career[r[1]] || 0) + (parseInt(r[4]) || 0) + (parseInt(r[5]) || 0);
    }
  });
  Object.keys(latest).forEach((n) => { latest[n].matches = career[n] || 0; });
  return respond(200, { players: latest });
}

// Per-session ELO changes recorded at a venue (for the venue admin's Match History
// → "ELO history"). Newest session first; each session lists players with their
// new ELO and change. Reads sessions + elo_log directly via Supabase.
async function getVenueSessions(venueName, params) {
  if (!supaOn()) return respond(200, { venue: venueName, sessions: [] });
  const limit = Math.min(100, parseInt((params && params.limit) || "40", 10) || 40);
  let sess = [];
  try { sess = await supaRest("GET", `sessions?venue=eq.${encodeURIComponent(venueName)}&select=session_id,session_name,format,created_at&order=created_at.desc&limit=${limit}`) || []; }
  catch (e) { console.error("[venue] sessions:", e.message); return respond(500, { error: "read failed" }); }
  const ids = sess.map((s) => s.session_id).filter(Boolean);
  let logs = [];
  if (ids.length) {
    try { logs = await supaRest("GET", `elo_log?session_id=in.(${ids.map(encodeURIComponent).join(",")})&select=session_id,player,new_elo,elo_change,wins,losses`) || []; }
    catch (e) { console.error("[venue] sessions elo:", e.message); }
  }
  const byS = {};
  logs.forEach((l) => { (byS[l.session_id] || (byS[l.session_id] = [])).push({
    player: l.player, newElo: Math.round(Number(l.new_elo) || 0), eloChange: Math.round(Number(l.elo_change) || 0),
    w: Math.round(Number(l.wins) || 0), l: Math.round(Number(l.losses) || 0),
  }); });
  const sessions = sess.map((s) => ({
    sessionId: s.session_id, name: s.session_name || "", format: s.format || "", date: s.created_at || "",
    results: (byS[s.session_id] || []).sort((a, b) => b.eloChange - a.eloChange),
  }));
  return respond(200, { venue: venueName, sessions }, { "Cache-Control": "no-store" });
}
async function getEloHistory(player) {
  if (!player) return respond(400, { error: "player param required" });
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` });
  const rows = res.data.values || [];
  const history = rows.filter((r) => r[1]?.toLowerCase() === player.toLowerCase()).map((r) => ({
    sessionId: r[0], elo: parseInt(r[2]) || 1350, delta: parseInt(r[3]) || 0, w: parseInt(r[4]) || 0, l: parseInt(r[5]) || 0, timestamp: r[6] || "",
  }));
  return respond(200, { player, history });
}

function getTierName(elo) {
  if (elo >= 3000) return "Platinum";
  if (elo >= 2500) return "Gold";
  if (elo >= 2100) return "Silver";
  if (elo >= 1800) return "Upper Bronze";
  if (elo >= 1500) return "Bronze";
  if (elo >= 1200) return "Lower Bronze";
  if (elo >= 900) return "Upper Beginner";
  return "Beginner";
}

// ==============================================================
// SERIES TIER BOUNDARIES (T1/T2/T3) — percentile-based, cached
// ==============================================================
// Cutoffs are derived from the ACTIVE player population (calibrated
// >= CALIB_MATCHES, last match within TIER_ACTIVE_DAYS) rather than fixed ELO
// numbers, then applied to everyone. Cached in the `tier_boundaries` table with
// a lazy TTL; `tiers/recompute` forces a fresh compute. Falls back gracefully
// for a small population (see the ladder in computeTierBoundaries).
const TIER_ACTIVE_DAYS = 90;                    // "active" = last match within this window
const TIER_MIN_POOL    = 20;                    // below this, step down the fallback ladder
const TIER_TTL_MS      = 24 * 60 * 60 * 1000;   // recompute the cache after 24h
const TIER_SPLIT       = { t1: 0.80, t2: 0.50 };// top 20% = T1, bottom 50% = T3
const TIER_ABS         = { t1: 2000, t2: 1500 };// last-resort absolute cutoffs
function supaOn() { return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY); }
function quantileAsc(sortedAsc, q) {
  if (!sortedAsc.length) return null;
  const i = Math.min(sortedAsc.length - 1, Math.max(0, Math.round(q * (sortedAsc.length - 1))));
  return sortedAsc[i];
}
async function computeTierBoundaries() {
  const sheets = getSheets();
  let rows = [];
  try { const er = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` }); rows = er.data.values || []; } catch (e) {}
  // Per player: latest ELO (last row wins), career matches (Σ w+l), last match ts.
  const st = {};
  rows.forEach((r) => {
    const nm = r[1]; if (!nm) return;
    const k = normName(nm);
    if (!st[k]) st[k] = { elo: 1350, matches: 0, lastTs: 0 };
    const elo = Math.round(parseFloat(r[2])); if (!isNaN(elo)) st[k].elo = elo;
    st[k].matches += (parseInt(r[4], 10) || 0) + (parseInt(r[5], 10) || 0);
    const t = Date.parse(r[6] || ""); if (!isNaN(t) && t > st[k].lastTs) st[k].lastTs = t;
  });
  const nowMs = Date.now();
  const calibrated = Object.values(st).filter((p) => p.matches >= CALIB_MATCHES);
  const active = calibrated.filter((p) => p.lastTs && (nowMs - p.lastTs) <= TIER_ACTIVE_DAYS * 86400000);
  // Fallback ladder: active pool -> all calibrated -> absolute cutoffs.
  let pool = null, method;
  if (active.length >= TIER_MIN_POOL) { pool = active; method = "percentile-active"; }
  else if (calibrated.length >= TIER_MIN_POOL) { pool = calibrated; method = "percentile-alltime"; }
  else { method = "absolute-fallback"; }
  let t1, t2, n = 0;
  if (pool) {
    const elos = pool.map((p) => p.elo).sort((a, b) => a - b);
    n = elos.length;
    t2 = quantileAsc(elos, TIER_SPLIT.t2);
    t1 = quantileAsc(elos, TIER_SPLIT.t1);
    if (t1 < t2) t1 = t2;
  } else { t1 = TIER_ABS.t1; t2 = TIER_ABS.t2; }
  return { t1, t2, n, method, computedAt: new Date().toISOString() };
}
async function tierBoundaries(force) {
  if (!force && supaOn()) {
    try {
      const c = await supaRest("GET", "tier_boundaries?order=id.desc&limit=1");
      if (c && c[0]) {
        const age = Date.now() - Date.parse(c[0].computed_at || "");
        if (age >= 0 && age < TIER_TTL_MS) {
          return { t1: +c[0].t1, t2: +c[0].t2, n: +c[0].pool_n || 0, method: c[0].method || "", computedAt: c[0].computed_at, cached: true };
        }
      }
    } catch (e) {}
  }
  const b = await computeTierBoundaries();
  if (supaOn()) {
    try { await supaRest("POST", "tier_boundaries", [{ t1: String(b.t1), t2: String(b.t2), pool_n: String(b.n), method: b.method }], "return=minimal"); } catch (e) {}
  }
  return b;
}

// Fallback / legacy path: scan the whole ELO_Log and build per-player stats in
// JS. Used when Supabase is off (Google Sheets mode) or if the SQL aggregate
// fails. Returns playerStats keyed by lower(name) with elo, totalW/L,
// totalMatches, winRate and streak — identical shape to the fast path.
async function legacyEloScan(sheets) {
  const eRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` });
  const eRows = eRes.data.values || [];
  // Each row: [sessionId, name, elo, delta, w, l, timestamp]
  const playerStats = {};
  eRows.forEach((r) => {
    if (!r[1]) return;
    const k = r[1].toLowerCase();
    if (!playerStats[k]) playerStats[k] = { elo: 1350, totalW: 0, totalL: 0, history: [] };
    const elo   = parseInt(r[2]) || 1350;
    const delta = parseInt(r[3]) || 0;
    const w     = parseInt(r[4]) || 0;
    const l     = parseInt(r[5]) || 0;
    const ts    = r[6] || "";
    if (r[0] !== "INITIAL") {
      playerStats[k].elo = elo;
      playerStats[k].totalW += w;
      playerStats[k].totalL += l;
      playerStats[k].history.push({ delta, timestamp: ts });
    } else if (playerStats[k].history.length === 0) {
      playerStats[k].elo = elo;
    }
  });
  Object.keys(playerStats).forEach((k) => {
    const ps = playerStats[k];
    ps.totalMatches = ps.totalW + ps.totalL;
    ps.winRate = ps.totalMatches > 0 ? Math.round((ps.totalW / ps.totalMatches) * 100) : 0;
    let streak = 0, streakType = "";
    for (let i = ps.history.length - 1; i >= 0; i--) {
      const d = ps.history[i].delta;
      if (d > 0) { if (streakType === "" || streakType === "W") { streak++; streakType = "W"; } else break; }
      else if (d < 0) { if (streakType === "" || streakType === "L") { streak++; streakType = "L"; } else break; }
      else break;
    }
    ps.streak = streak > 0 ? `${streak}${streakType}` : "—";
    delete ps.history;
  });
  return playerStats;
}

async function getNationalLeaderboard(params) {
  const sheets = getSheets();
  const pRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` });
  const pRows = pRes.data.values || [];
  const playersInfo = {};
  // Resolve ELO_Log names back to the canonical Players row by both the Name
  // (col A) and the Display_Name (col D). Some ELO_Log entries were recorded
  // under a player's alias/short name; without an alias index the join misses
  // and the board falls back to showing that raw alias. Indexing on both keys
  // means every match resolves to — and displays — the canonical Name.
  const infoByKey = {}; // normName(Name) and normName(Display_Name) -> info
  pRows.forEach((r) => {
    if (r[0]) {
      const info = {
        name: r[0], ig: r[1] || "", verified: r[2] === "TRUE",
        displayName: r[3] || r[0], gender: (r[4] || "M").toUpperCase(),
        region: r[5] || "", photoUrl: ibbHostFix(r[6] || ""), clubs: r[7] || "", winnerAt: r[9] || "", tournaments: r[10] || "",
      };
      playersInfo[r[0].toLowerCase()] = info;
      infoByKey[normName(r[0])] = info;
      const alias = normName(r[3]);
      // Never let an alias overwrite a real Name match, and skip blanks.
      if (alias && !infoByKey[alias]) infoByKey[alias] = info;
    }
  });

  // Per-player stats keyed by lower(name). Fast path: Postgres aggregates the
  // whole ELO_Log in one query (home_leaderboard()) — one request, one JSON
  // array — instead of paging ~8k raw rows into the lambda. The SQL reproduces
  // exactly what legacyEloScan() computes (elo, W/L, winRate, streak); on any
  // error it falls back to the row scan so the endpoint never breaks.
  let playerStats = null;
  if (supaOn()) {
    try {
      const rows = await supaRest("POST", "rpc/home_leaderboard", {});
      if (Array.isArray(rows)) {
        playerStats = {};
        rows.forEach((r) => {
          if (!r || !r.key) return;
          playerStats[r.key] = {
            elo: Number(r.elo) || 1350,
            totalW: Number(r.total_w) || 0,
            totalL: Number(r.total_l) || 0,
            totalMatches: Number(r.total_matches) || 0,
            winRate: Number(r.win_rate) || 0,
            streak: r.streak || "—",
          };
        });
      }
    } catch (e) { console.error("[leaderboard] rpc fallback:", e.message); playerStats = null; }
  }
  if (!playerStats) playerStats = await legacyEloScan(sheets);

  const badgeMap = await playerBadgeMap();
  let leaderboard = Object.keys(playerStats).map((k) => {
    const ps  = playerStats[k];
    const elo = ps.elo;
    const info = playersInfo[k] || infoByKey[normName(k)] || { name: k, displayName: k, gender: "M", region: "", clubs: "", verified: false, photoUrl: "", winnerAt: "", tournaments: "" };
    return {
      ...info,
      display:      publicName(info.name, info.displayName),
      badges:       badgeMap[normName(info.name)] || [],
      elo,
      level:        getTierName(elo),
      totalMatches: ps.totalMatches,
      totalW:       ps.totalW,
      totalL:       ps.totalL,
      winRate:      ps.winRate,
      streak:       ps.streak,
    };
  });

  leaderboard.sort((a, b) => b.elo - a.elo);

  if (params.gender) leaderboard = leaderboard.filter((p) => p.gender === params.gender.toUpperCase());
  if (params.region) leaderboard = leaderboard.filter((p) => p.region.toLowerCase().includes(params.region.toLowerCase()));
  if (params.level) leaderboard = leaderboard.filter((p) => p.level.toLowerCase().replace(/\s/g, "") === params.level.toLowerCase().replace(/\s/g, ""));
  
  if (params.search) {
    const q = params.search.toLowerCase();
    leaderboard = leaderboard.filter((p) => p.name.toLowerCase().includes(q) || p.displayName.toLowerCase().includes(q));
  }
  
  if (params.venue) {
    const v = params.venue.toLowerCase();
    leaderboard = leaderboard.filter((p) => (p.clubs || "").toLowerCase().includes(v));
  }

  const page = parseInt(params.page) || 1;
  const limit = parseInt(params.limit) || 20;
  const start = (page - 1) * limit;
  const paginated = leaderboard.slice(start, start + limit);

  return respond(200, {
    leaderboard: paginated, total: leaderboard.length, page, limit,
    totalPages: Math.ceil(leaderboard.length / limit)
  });
}

// Slim homepage payload: the numbers + 5 most-active + 4 newest players, built
// from the (server-cached) leaderboard and players reads. Replaces the homepage
// pulling the full ~500KB leaderboard on every load; the response itself is
// CDN-cached so most visitors are served from the edge. Additive endpoint.
async function getHomeSummary() {
  const lbResp = await cached60("leaderboard:" + JSON.stringify({ limit: "5000" }), () => getNationalLeaderboard({ limit: "5000" }));
  const plResp = await cached60("players:" + JSON.stringify({}), () => getPlayers({}));
  let leaderboard = [], players = [];
  try { leaderboard = JSON.parse(lbResp.body).leaderboard || []; } catch (e) {}
  try { players = JSON.parse(plResp.body).players || []; } catch (e) {}

  const totalMatches = leaderboard.reduce((s, p) => s + (p.totalMatches || 0), 0);
  const playerCount = leaderboard.length;
  const avg = playerCount ? Math.round(totalMatches / playerCount) : 0;

  const topActive = leaderboard.slice()
    .sort((a, b) => (b.totalMatches || 0) - (a.totalMatches || 0))
    .slice(0, 5)
    .map((p) => ({ name: p.name, display: p.display || publicName(p.name, p.displayName), photoUrl: p.photoUrl || "", totalMatches: p.totalMatches || 0, elo: p.elo || 0, level: p.level || "", region: p.region || "" }));

  // Homepage hero passport card: highest-rated calibrated player (additive field).
  const tr = leaderboard.find((p) => (p.totalMatches || 0) >= CALIB_MATCHES) || null;
  const topRated = tr ? { name: tr.name, display: tr.display || publicName(tr.name, tr.displayName), photoUrl: tr.photoUrl || "", elo: tr.elo || 0, level: tr.level || "", region: tr.region || "", gender: tr.gender || "M", totalMatches: tr.totalMatches || 0 } : null;

  const lbMap = {};
  leaderboard.forEach((p) => { lbMap[String(p.name || "").trim().toLowerCase()] = p; });
  const newPlayers = players.slice(-4).reverse().map((p) => {
    const lb = lbMap[String(p.name || "").trim().toLowerCase()] || {};
    return { name: p.name, display: publicName(p.name, p.displayName || p.display_name || lb.displayName), photoUrl: p.photoUrl || "", region: p.region || lb.region || "", level: lb.level || "Unrated" };
  });

  return respond(200, { playerCount, totalMatches, avg, topActive, newPlayers, topRated });
}

// ── PARSE AMERICANO-PADEL.COM (FETCH FIX) ──
async function parseAmericanoUrl({ url, venue, gender }) {
  if (!url) return respond(400, { error: "URL is required" });
  if (!url.includes("americano-padel.com/r/"))
    return respond(400, { error: "Only americano-padel.com URLs supported" });
  try {
    const fetchUrl = url.includes("?ln=") ? url : `${url}?ln=en`;
    
    // Menggunakan fetch untuk handle redirect
    const response = await fetch(fetchUrl, {
      headers: { 
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"
      }
    });

    if (!response.ok) throw new Error(`Server responded with status: ${response.status}`);
    const html = await response.text();

    const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/i) || html.match(/<title>([^<]+)<\/title>/i);
    let sessionName = titleMatch ? titleMatch[1].replace("Americano Padel app - ", "").trim() : "Imported Session";

    const standings = [];
    const standingsRegex = /<td[^>]*player-pos[^>]*>\s*(\d+)\.\s*<\/td>\s*<td>([^<]+)<\/td>\s*<td[^>]*win-loss-tie[^>]*>\s*(\d+)-(\d+)-(\d+)\s*<\/td>\s*<td[^>]*points-diff[^>]*>\s*([^<]+)<\/td>[\s\S]*?<span class="points">\s*(\d+)\s*<\/span>/gi;
    let sM;
    while ((sM = standingsRegex.exec(html)) !== null) {
      standings.push({
        rank: parseInt(sM[1]), name: sM[2].trim(),
        w: parseInt(sM[3]), l: parseInt(sM[4]), t: parseInt(sM[5]),
        diff: parseInt(sM[6]), points: parseInt(sM[7]),
      });
    }

    const matches = [];
    const roundBlocks = html.split(/Round\s+#(\d+)/i);
    
    for (let i = 1; i < roundBlocks.length; i += 2) {
      const roundNum = parseInt(roundBlocks[i]);
      const block = roundBlocks[i + 1] || "";
      const courtBlocks = block.split(/Court\s+(\d+)/i);
      
      for (let j = 1; j < courtBlocks.length; j += 2) {
        const courtNum = parseInt(courtBlocks[j]);
        const cb = courtBlocks[j + 1] || "";

        const nameRegex = /<div[^>]*class="[^"]*team[12][^"]*"[^>]*>\s*([^<]+)\s*<\/div>/gi;
        const names = [];
        let nM;
        while ((nM = nameRegex.exec(cb)) !== null) names.push(nM[1].trim());

        const scoreRegex = /<div[^>]*id="match_\d+_team_[12]_result"[^>]*>\s*(\d+)\s*<\/div>/gi;
        const scores = [];
        let scM;
        while ((scM = scoreRegex.exec(cb)) !== null) scores.push(parseInt(scM[1], 10));

        if (names.length >= 4 && scores.length >= 2) {
          matches.push({
            round: roundNum, court: courtNum,
            p1t1: names[0], p2t1: names[1],
            p1t2: names[2], p2t2: names[3],
            scoreT1: scores[0], scoreT2: scores[1],
            gender: gender || "M",
          });
        }
      }
    }

    const allPlayers = standings.length > 0 ? standings.map((s) => s.name) : [...new Set(matches.flatMap((m) => [m.p1t1, m.p2t1, m.p1t2, m.p2t2]))];

    return respond(200, {
      success: true, sessionName, sourceUrl: url,
      playerCount: allPlayers.length, matchCount: matches.length,
      players: allPlayers, standings, matches,
    });
  } catch (err) {
    console.error("Parse error:", err);
    return respond(500, { error: `Failed to parse: ${err.message}` });
  }
}

// ── ADMINS ──
async function getAdmins() {
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.admins}!A2:E` });
  const rows = res.data.values || [];
  const admins = rows.map((r) => ({
    username: r[0], role: r[2] || "venue_admin", venue: r[3] || "", createdAt: r[4] || "",
  }));
  return respond(200, { admins });
}

async function addAdmin(body) {
  const { username, password, role, venue } = body;
  if (!username || !password) return respond(400, { error: "username and password required" });
  const sheets = getSheets();
  const now = new Date().toISOString();
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.admins}!A:E`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[username, password, role || "venue_admin", venue || "", now]] },
  });
  return respond(200, { success: true });
}
async function getSettings() {
  const sheets = getSheets();
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SHEET_ID,
      range: "Settings!A2:B",
    });
    const rows = res.data.values || [];
    const settings = {};
    rows.forEach((r) => { if (r[0]) settings[r[0]] = r[1] || ""; });
    return respond(200, { settings });
  } catch (e) {
    // Settings tab may not exist yet — return defaults
    return respond(200, { settings: {} });
  }
}
// ==============================================================
// TOURNAMENT HANDLERS (Phase 1: events, tournaments, import, entrants)
// ==============================================================
async function tCreateEvent(body) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const id = genId("EV");
  const now = new Date().toISOString();
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.t_events}!A:H`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[
      id, body.name || "Untitled Event", body.venue || "", body.date || "",
      body.startTime || "", parseInt(body.numCourts) || 1, parseInt(body.matchMinutes) || 15, now,
    ]] },
  });
  return respond(200, { success: true, eventId: id });
}

// ── PUBLIC FEED (Active PlayRank + Events + Event Highlight) ──
async function feedRows(sheets, range) {
  try {
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range });
    return res.data.values || [];
  } catch (e) {
    return [];
  }
}
function feedTrue(v) {
  return String(v == null ? "" : v).trim().toUpperCase() === "TRUE";
}
async function getPublicFeed() {
  const sheets = getSheets();
  const [pr, ev] = await Promise.all([
    feedRows(sheets, `${TABS.playrank_active}!A2:M`),
    feedRows(sheets, `${TABS.t_events}!A2:M`),
  ]);
  const activePlayrank = pr
    .filter((r) => r[0] || r[1])
    .map((r) => ({
      id: r[0] || "", title: r[1] || "", venue: r[2] || "", level: r[3] || "",
      gender: r[4] || "", format: r[5] || "", weekStart: r[6] || "", weekEnd: r[7] || "",
      status: (r[8] || "").toString().toLowerCase(), players: r[9] || "", leader: r[10] || "",
      url: r[11] || "", highlight: feedTrue(r[12]),
    }));
  const events = ev
    .filter((r) => r[0] || r[1])
    .map((r) => ({
      id: r[0] || "", name: r[1] || "", venue: r[2] || "", date: r[3] || "",
      startTime: r[4] || "", status: (r[8] || "").toString().toLowerCase(),
      format: r[9] || "", category: r[10] || "", url: r[11] || "", highlight: feedTrue(r[12]),
    }));
  const norm = []
    .concat(activePlayrank.map((p) => ({
      type: "playrank", title: p.title || p.venue, venue: p.venue,
      date: p.weekStart || p.weekEnd || "", status: p.status, url: p.url, highlight: p.highlight,
    })))
    .concat(events.map((e) => ({
      type: "tournament", title: e.name, venue: e.venue,
      date: e.date || "", status: e.status, url: e.url, highlight: e.highlight,
    })));
  let highlight = norm.filter((x) => x.highlight);
  if (!highlight.length) {
    const rank = { live: 0, active: 0, upcoming: 1 };
    highlight = norm
      .filter((x) => x.status !== "completed" && x.status !== "finished")
      .sort((a, b) =>
        (rank[a.status] == null ? 2 : rank[a.status]) - (rank[b.status] == null ? 2 : rank[b.status]) ||
        String(a.date).localeCompare(String(b.date))
      );
  } else {
    highlight = highlight.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }
  highlight = highlight.slice(0, 3);
  return respond(200, { activePlayrank, events, highlight });
}

async function tListEvents() {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_events}!A2:H` });
  const events = (r.data.values || []).map((x) => ({
    eventId: x[0], name: x[1], venue: x[2], date: x[3], startTime: x[4],
    numCourts: parseInt(x[5]) || 0, matchMinutes: parseInt(x[6]) || 15, createdAt: x[7],
  }));
  return respond(200, { events });
}

async function tCreateTournament(body) {
  if (!body.eventId) return respond(400, { error: "eventId required" });
  const sheets = getSheets();
  await ensureTabs(sheets);
  const id = genId("TM");
  const now = new Date().toISOString();
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A:J`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[
      id, body.eventId, catCode(body.category), String(body.level || "lower_bronze").toLowerCase().trim(),
      String(body.format || "SINGLE").toUpperCase(), parseInt(body.groupSizeTarget) || 4,
      parseInt(body.advancersPerGroup) || 2, "SETUP", body.adminUsername || "", now,
    ]] },
  });
  return respond(200, { success: true, tournamentId: id });
}

async function tListTournaments(params) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` });
  let rows = r.data.values || [];
  if (params.eventId) rows = rows.filter((x) => x[1] === params.eventId);
  const tournaments = rows.map((x) => ({
    tournamentId: x[0], eventId: x[1], category: x[2], level: x[3], format: x[4],
    groupSizeTarget: parseInt(x[5]) || 4, advancersPerGroup: parseInt(x[6]) || 2,
    status: x[7], adminUsername: x[8], createdAt: x[9],
  }));
  return respond(200, { tournaments });
}

async function tGetTournamentRow(sheets, id) {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` });
  const rows = r.data.values || [];
  const idx = rows.findIndex((x) => x[0] === id);
  if (idx === -1) return null;
  const x = rows[idx];
  return {
    rowIndex: idx + 2,
    tournament: {
      tournamentId: x[0], eventId: x[1], category: x[2], level: x[3], format: x[4],
      groupSizeTarget: parseInt(x[5]) || 4, advancersPerGroup: parseInt(x[6]) || 2,
      status: x[7], adminUsername: x[8], createdAt: x[9],
    },
  };
}

async function tGetTournament(id) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const t = await tGetTournamentRow(sheets, id);
  if (!t) return respond(404, { error: "Tournament not found" });
  const enr = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_entrants}!A2:A` });
  const entrantCount = (enr.data.values || []).filter((x) => x[0] === id).length;
  return respond(200, { tournament: t.tournament, entrantCount });
}

// Import pairs from Form_Responses for this tournament's category.
// Existing Trekkr players keep their last ELO; unknown names are auto-created at the category level ELO.
async function tImport(id) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const t = await tGetTournamentRow(sheets, id);
  if (!t) return respond(404, { error: "Tournament not found" });
  const category = t.tournament.category;
  const startElo = levelToElo(t.tournament.level);

  const [pRes, eRes, fRes, enRes] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:J` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_form}!A2:G` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_entrants}!A2:J` }),
  ]);
  const pRows = pRes.data.values || [];
  const eRows = eRes.data.values || [];
  const fRows = fRes.data.values || [];
  const enRows = enRes.data.values || [];

  const playerByName = new Map();
  for (const r of pRows) playerByName.set(normName(r[0]), { name: r[0], displayName: r[3] || r[0] });
  const eloByName = new Map();
  for (const r of eRows) { const v = parseInt(r[2]); if (!isNaN(v)) eloByName.set(normName(r[1]), v); }

  const existingPairs = new Set();
  for (const r of enRows) { if (r[0] === id) existingPairs.add([normName(r[2]), normName(r[4])].sort().join("|")); }

  const now = new Date().toISOString();
  const newPlayerRows = [], newEloRows = [], newEntrantRows = [];
  const createdThisRun = new Set();
  let matched = 0, created = 0, skipped = 0;

  function resolvePlayer(rawName, ig) {
    const nm = normName(rawName);
    if (!nm) return null;
    if (playerByName.has(nm)) {
      matched++;
      return { name: playerByName.get(nm).name, elo: eloByName.has(nm) ? eloByName.get(nm) : startElo, isNew: false };
    }
    const cleanName = String(rawName).trim();
    created++;
    createdThisRun.add(nm);
    newPlayerRows.push([cleanName, ig || "", ig ? "TRUE" : "FALSE", cleanName, catGenderOf(category), "", "", "", now]);
    newEloRows.push(["INITIAL", cleanName, startElo, 0, 0, 0, now]);
    eloByName.set(nm, startElo);
    playerByName.set(nm, { name: cleanName, displayName: cleanName });
    return { name: cleanName, elo: startElo, isNew: true };
  }

  for (const f of fRows) {
    if (catCode(f[1]) !== category) continue;
    const p1 = resolvePlayer(f[2], f[3]);
    const p2 = resolvePlayer(f[4], f[5]);
    if (!p1 || !p2) continue;
    const key = [normName(p1.name), normName(p2.name)].sort().join("|");
    if (existingPairs.has(key)) { skipped++; continue; }
    existingPairs.add(key);
    const seed = Math.round((p1.elo + p2.elo) / 2);
    newEntrantRows.push([
      id, genId("EN"), p1.name, f[3] || "", p2.name, f[5] || "", seed,
      p1.isNew ? "TRUE" : "FALSE", p2.isNew ? "TRUE" : "FALSE", now,
    ]);
  }

  if (newPlayerRows.length) await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED", requestBody: { values: newPlayerRows } });
  if (newEloRows.length) await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED", requestBody: { values: newEloRows } });
  if (newEntrantRows.length) await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.t_entrants}!A:J`, valueInputOption: "USER_ENTERED", requestBody: { values: newEntrantRows } });

  return respond(200, {
    success: true, imported: newEntrantRows.length, newPlayers: newPlayerRows.length,
    matchedNames: matched, skippedDuplicates: skipped, startElo,
  });
}

async function tListEntrants(id) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_entrants}!A2:J` });
  const entrants = (r.data.values || []).filter((x) => x[0] === id).map((x) => ({
    tournamentId: x[0], entrantId: x[1], player1Name: x[2], player1Ig: x[3],
    player2Name: x[4], player2Ig: x[5], seedElo: parseInt(x[6]) || 0,
    isNewP1: x[7] === "TRUE", isNewP2: x[8] === "TRUE", createdAt: x[9],
  }));
  return respond(200, { entrants });
}

async function tUpdateEntrant(body) {
  const { entrantId, updates } = body;
  if (!entrantId || !updates) return respond(400, { error: "entrantId and updates required" });
  const sheets = getSheets();
  await ensureTabs(sheets);
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_entrants}!A2:J` });
  const rows = r.data.values || [];
  const idx = rows.findIndex((x) => x[1] === entrantId);
  if (idx === -1) return respond(404, { error: "Entrant not found" });
  const row = rows[idx];
  while (row.length < 10) row.push("");
  const map = { player1Name: 2, player1Ig: 3, player2Name: 4, player2Ig: 5, seedElo: 6 };
  for (const [k, v] of Object.entries(updates)) { if (k in map) row[map[k]] = v; }
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.t_entrants}!A${idx + 2}:J${idx + 2}`,
    valueInputOption: "USER_ENTERED", requestBody: { values: [row] },
  });
  return respond(200, { success: true });
}

// ==============================================================
// TOURNAMENT HANDLERS (Phase 2: group draw & read/sync)
// ==============================================================
async function rewriteGroups(sheets, id, newRows) {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_groups}!A2:G` });
  const rows = r.data.values || [];
  const keep = rows.filter((x) => x[0] !== id);
  const all = keep.concat(newRows);
  await sheets.spreadsheets.values.clear({ spreadsheetId: SHEET_ID, range: `${TABS.t_groups}!A2:G` });
  if (all.length) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID, range: `${TABS.t_groups}!A2`, valueInputOption: "USER_ENTERED",
      requestBody: { values: all },
    });
  }
}

// Random draw of entrants into balanced groups; overwrites this tournament's group rows.
async function tDrawGroups(id) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const t = await tGetTournamentRow(sheets, id);
  if (!t) return respond(404, { error: "Tournament not found" });
  const enr = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_entrants}!A2:J` });
  const entrants = (enr.data.values || []).filter((x) => x[0] === id);
  if (!entrants.length) return respond(400, { error: "Belum ada peserta untuk diundi" });

  const sizes = computeGroupSizes(entrants.length, t.tournament.groupSizeTarget);
  const shuffled = shuffle(entrants);
  const newRows = [], summary = [];
  let cursor = 0;
  for (let gi = 0; gi < sizes.length; gi++) {
    const label = groupLabel(gi);
    const members = shuffled.slice(cursor, cursor + sizes[gi]);
    cursor += sizes[gi];
    for (const e of members) {
      newRows.push([id, t.tournament.category, label, e[1], e[2], e[4], parseInt(e[6]) || 0]);
    }
    const matches = (sizes[gi] * (sizes[gi] - 1)) / 2;
    summary.push({
      label, size: sizes[gi], matches,
      members: members.map((e) => ({ entrantId: e[1], player1Name: e[2], player2Name: e[4], seedElo: parseInt(e[6]) || 0 })),
    });
  }
  await rewriteGroups(sheets, id, newRows);
  return respond(200, { success: true, groupCount: sizes.length, sizes, groups: summary });
}

// Read current groups for a tournament (also used as "sync from sheet" after manual edits).
async function tGetGroups(id) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_groups}!A2:G` });
  const rows = (r.data.values || []).filter((x) => x[0] === id);
  const map = new Map();
  for (const x of rows) {
    const label = x[2] || "?";
    if (!map.has(label)) map.set(label, []);
    map.get(label).push({ entrantId: x[3], player1Name: x[4], player2Name: x[5], seedElo: parseInt(x[6]) || 0 });
  }
  const groups = [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([label, members]) => ({
    label, size: members.length, matches: (members.length * (members.length - 1)) / 2, members,
  }));
  return respond(200, { groups });
}

// ==============================================================
// TOURNAMENT HANDLERS (Phase 3a: group-stage scheduler)
// ==============================================================
// Round-robin via circle method, returned as equal-sized rounds (each entrant plays <=1 per round).
function roundRobinRounds(ids) {
  let arr = ids.slice();
  const n = arr.length;
  if (n < 2) return [];
  if (n % 2 === 1) arr.push(null);
  const m = arr.length, R = m - 1, half = m / 2;
  let list = arr.slice();
  const rounds = [];
  for (let r = 0; r < R; r++) {
    const round = [];
    for (let i = 0; i < half; i++) {
      const a = list[i], b = list[m - 1 - i];
      if (a !== null && b !== null) round.push([a, b]);
    }
    rounds.push(round);
    const fixed = list[0], rest = list.slice(1);
    rest.unshift(rest.pop());
    list = [fixed, ...rest];
  }
  return rounds;
}
// Concatenate rounds starting at a given round offset (preserves <=2 consecutive guarantee).
function flattenRounds(rounds, offset) {
  const R = rounds.length, out = [];
  for (let i = 0; i < R; i++) for (const mt of rounds[(i + offset) % R]) out.push(mt);
  return out;
}
// Candidate court-orderings: round-offset x within-round rotation. Each keeps <=2 consecutive
// (rounds stay intact; any intra-round order keeps each entrant <=1 per round).
function buildOrderings(rounds) {
  const R = rounds.length;
  if (!R) return [[]];
  const maxLen = Math.max(1, ...rounds.map((r) => r.length));
  const out = [], seen = new Set();
  for (let off = 0; off < R; off++) {
    for (let rot = 0; rot < maxLen; rot++) {
      const order = [];
      for (let i = 0; i < R; i++) {
        const ri = (i + off) % R, round = rounds[ri], L = round.length;
        for (let k = 0; k < L; k++) { const [a, b] = round[(k + rot) % L]; order.push({ a, b, round: ri + 1 }); }
      }
      const sig = order.map((m) => m.a + "-" + m.b).join("|");
      if (!seen.has(sig)) { seen.add(sig); out.push(order); }
    }
  }
  return out;
}
// Greedy LPT: assign each group to the court that frees earliest (creates waves when groups > courts).
// ---- Player play-pattern rule: each pair should play in blocks of 2-3 consecutive
//      matches, never more than 3, and avoid single-then-rest unless forced. ----
function runLengths(order, ids) {
  const slotsOf = {}; ids.forEach((id) => (slotsOf[id] = []));
  order.forEach((m, idx) => { if (slotsOf[m.a]) slotsOf[m.a].push(idx); if (slotsOf[m.b]) slotsOf[m.b].push(idx); });
  const runs = {};
  for (const id of ids) {
    const s = slotsOf[id], rr = []; let cur = 0;
    for (let i = 0; i < s.length; i++) { if (i > 0 && s[i] === s[i - 1] + 1) cur++; else { if (cur > 0) rr.push(cur); cur = 1; } }
    if (cur > 0) rr.push(cur);
    runs[id] = rr;
  }
  return runs;
}
function patternPenalty(order, ids) {
  const runs = runLengths(order, ids); let pen = 0;
  for (const id of ids) for (const len of runs[id]) { if (len === 1) pen += 10; else if (len > 3) pen += (len - 3) * 8; }
  return pen;
}
function otherEnd(e, t) { return e.a === t ? e.b : e.a; }
// Greedy sequencer: keep carrying a team through consecutive matches until its run
// reaches 2-3, then switch to fresh teams. Produces 2-3 blocks, minimal singles.
function greedyCluster(edges, ids, startIdx, target) {
  target = target || 3;
  const M = edges.length; const used = new Array(M).fill(false);
  const deg = {}; ids.forEach((id) => (deg[id] = 0)); edges.forEach((e) => { deg[e.a]++; deg[e.b]++; });
  const order = []; const trail = {}; ids.forEach((id) => (trail[id] = 0));
  const incident = (t) => { const res = []; for (let i = 0; i < M; i++) if (!used[i] && (edges[i].a === t || edges[i].b === t)) res.push(i); return res; };
  const place = (i) => {
    used[i] = true; const e = edges[i]; const prev = order.length >= 1 ? order[order.length - 1] : null;
    order.push(e); deg[e.a]--; deg[e.b]--;
    const inPrev = (t) => prev && (prev.a === t || prev.b === t);
    const ta = inPrev(e.a) ? trail[e.a] + 1 : 1, tb = inPrev(e.b) ? trail[e.b] + 1 : 1;
    for (const id of ids) trail[id] = 0; trail[e.a] = ta; trail[e.b] = tb;
  };
  place(startIdx);
  while (order.length < M) {
    const prev = order[order.length - 1], p = prev.a, q = prev.b, tp = trail[p], tq = trail[q];
    const canCarry = (t, tr) => tr < target && incident(t).length > 0;
    const cp = canCarry(p, tp), cq = canCarry(q, tq);
    let carry = null;
    if (tp >= target && tq >= target) carry = null;
    else if (cp && cq) {
      if (tp === 1 && tq !== 1) carry = p;
      else if (tq === 1 && tp !== 1) carry = q;
      else if (tp === 1 && tq === 1) carry = (deg[p] >= deg[q] ? p : q);
      else carry = (tp <= tq ? p : q);
    } else if (cp) carry = p; else if (cq) carry = q; else carry = null;
    let pick = -1;
    if (carry != null) {
      const inc = incident(carry);
      inc.sort((i, j) => { const xi = otherEnd(edges[i], carry), xj = otherEnd(edges[j], carry); const ti = trail[xi] || 0, tj = trail[xj] || 0; if (ti !== tj) return ti - tj; return (deg[xj] || 0) - (deg[xi] || 0); });
      pick = inc[0];
    } else {
      let cands = []; for (let i = 0; i < M; i++) if (!used[i]) { const e = edges[i]; if (e.a !== p && e.b !== p && e.a !== q && e.b !== q) cands.push(i); }
      if (!cands.length) for (let i = 0; i < M; i++) if (!used[i]) cands.push(i);
      cands.sort((i, j) => (deg[edges[j].a] + deg[edges[j].b]) - (deg[edges[i].a] + deg[edges[i].b]));
      pick = cands[0];
    }
    if (pick < 0) for (let i = 0; i < M; i++) if (!used[i]) { pick = i; break; }
    place(pick);
  }
  return order;
}
function buildClusteredOrderings(rounds, ids, target) {
  const edges = []; rounds.forEach((r, ri) => r.forEach(([a, b]) => edges.push({ a, b, round: ri + 1 })));
  if (edges.length <= 1) return [edges.slice()];
  const out = [], seen = new Set();
  for (let s = 0; s < edges.length; s++) {
    const o = greedyCluster(edges, ids, s, target);
    if (o && o.length === edges.length) { const sig = o.map((m) => m.a + "-" + m.b).join("|"); if (!seen.has(sig)) { seen.add(sig); out.push(o); } }
  }
  if (!out.length) out.push(edges.slice());
  return out;
}
function patternTotal(groups) { let s = 0; for (const g of groups) s += patternPenalty(g.orderings[g.oi] || [], g.entrantIds); return s; }
// ---- Even-spread ordering (player-comfort objective) ----
// Replaces the old "block 2-3" objective. Within a single group on its own court, order the
// matches to: (1) never have a pair play >3 in a row [hard], (2) minimize "play-1-then-break"
// singles down to the unavoidable floor, then (3) minimize each pair's longest idle gap, then
// (4) shrink time-at-venue. Cuts the worst wait from ~105 min to ~75 min for a 6-team group.
function spreadStats(order, ids) {
  const slotsOf = {}; ids.forEach((id) => (slotsOf[id] = []));
  order.forEach((m, idx) => { if (slotsOf[m.a]) slotsOf[m.a].push(idx); if (slotsOf[m.b]) slotsOf[m.b].push(idx); });
  let maxGap = 0, singles = 0, over3 = 0, worstStay = 0;
  for (const id of ids) {
    const s = slotsOf[id]; let cur = 1; const runs = [];
    for (let i = 1; i < s.length; i++) { if (s[i] === s[i - 1] + 1) cur++; else { runs.push(cur); cur = 1; } }
    if (s.length) runs.push(cur);
    for (const L of runs) { if (L === 1) singles++; if (L > 3) over3 += (L - 3); }
    for (let i = 1; i < s.length; i++) { const g = s[i] - s[i - 1] - 1; if (g > maxGap) maxGap = g; }
    if (s.length) { const st = s[s.length - 1] - s[0] + 1; if (st > worstStay) worstStay = st; }
  }
  return { maxGap, singles, over3, worstStay };
}
function spreadCost(order, ids) {
  const f = spreadStats(order, ids);
  return f.over3 * 1e9 + f.singles * 1e5 + f.maxGap * 1e3 + f.worstStay;
}
function spreadTotal(groups) { let s = 0; for (const g of groups) s += spreadCost(g.orderings[g.oi] || [], g.entrantIds); return s; }
// ---- Block-play objective: each team plays in consecutive blocks of `target`
//      (2 for groups of <=5, 3 for groups of >=6), never more than target, rest >=1 between blocks. ----
function blockTargetFor(n) { return n <= 5 ? 2 : 3; }
function blockCost(order, ids, target) {
  const slotsOf = {}; ids.forEach((id) => (slotsOf[id] = []));
  order.forEach((m, idx) => { if (slotsOf[m.a]) slotsOf[m.a].push(idx); if (slotsOf[m.b]) slotsOf[m.b].push(idx); });
  let cost = 0;
  for (const id of ids) {
    const s = slotsOf[id]; if (!s.length) continue;
    const runs = []; let cur = 1, worstGap = 0;
    for (let i = 1; i < s.length; i++) { const gap = s[i] - s[i - 1] - 1; if (gap > worstGap) worstGap = gap; if (gap === 0) cur++; else { runs.push(cur); cur = 1; } }
    runs.push(cur);
    for (const L of runs) { if (L > target) cost += (L - target) * 1e6; else if (L < target) cost += (target - L) * 200; }
    cost += worstGap * 40; // keep the rest between blocks short (>=1 match)
  }
  return cost;
}
function blockTotal(groups) { let s = 0; for (const g of groups) s += blockCost(g.orderings[g.oi] || [], g.entrantIds, g.target || blockTargetFor(g.entrantIds.length)); return s; }
// Local search (simulated annealing, swap + insertion moves) over the match order.
function evenSpreadOrderings(rounds, ids) {
  const edges = []; rounds.forEach((r, ri) => r.forEach(([a, b]) => edges.push({ a, b, round: ri + 1 })));
  const M = edges.length; if (M <= 1) return [edges.slice()];
  const idxOf = (e) => { for (let i = 0; i < M; i++) { const x = edges[i]; if ((x.a === e.a && x.b === e.b) || (x.a === e.b && x.b === e.a)) return i; } return 0; };
  const evalPerm = (perm) => spreadCost(perm.map((i) => edges[i]), ids);
  const iters = Math.min(38000, M * M * 220);
  const anneal = (start) => {
    let cur = start.slice(), cc = evalPerm(cur), best = cur.slice(), bc = cc, T = 5;
    for (let it = 0; it < iters; it++) {
      T *= 0.99993; const c = cur.slice();
      if (Math.random() < 0.5) { const i = Math.floor(Math.random() * M); let j = Math.floor(Math.random() * M); if (i === j) continue; const t = c[i]; c[i] = c[j]; c[j] = t; }
      else { const i = Math.floor(Math.random() * M); const x = c.splice(i, 1)[0]; const j = Math.floor(Math.random() * M); c.splice(j, 0, x); }
      const k = evalPerm(c);
      if (k < cc || Math.random() < Math.exp((cc - k) / (T * 900))) { cur = c; cc = k; if (k < bc) { bc = k; best = c.slice(); } }
    }
    return best;
  };
  const starts = [];
  buildClusteredOrderings(rounds, ids).slice(0, 3).forEach((o) => starts.push(o.map(idxOf)));
  for (let r = 0; r < 6; r++) { const p = [...Array(M).keys()]; for (let i = M - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[p[i], p[j]] = [p[j], p[i]]; } starts.push(p); }
  const seen = new Set(), cands = [];
  for (const s of starts) { const best = anneal(s); const order = best.map((i) => edges[i]); const sig = order.map((m) => m.a + "-" + m.b).join("|"); if (!seen.has(sig)) { seen.add(sig); cands.push(order); } }
  cands.sort((a, b) => spreadCost(a, ids) - spreadCost(b, ids));
  return cands.length ? cands : [edges.slice()];
}
// Choose orderings to (1) avoid cross-court player clashes, then (2) keep good play patterns.
function optimizeOrderings(groups, namesMap) {
  const cost = () => totalClashes(groups, namesMap).clashes * 1e12 + blockTotal(groups);
  let best = cost();
  for (let pass = 0; pass < 5; pass++) {
    let improved = false;
    for (const g of groups) {
      const N = (g.orderings || []).length; if (N < 2) continue;
      let bestOi = g.oi, bestC = best;
      for (let o = 0; o < N; o++) { g.oi = o; const c = cost(); if (c < bestC) { bestC = c; bestOi = o; } }
      g.oi = bestOi; if (bestC < best) { best = bestC; improved = true; }
    }
    if (!improved) break;
  }
  return best;
}
// Parse a list of court numbers ("3,4,5,6" or [3,4,5,6]). Falls back to 1..n when empty.
function parseCourtNumbers(input, n) {
  let arr = Array.isArray(input)
    ? input.map((x) => parseInt(x))
    : String(input == null ? "" : input).split(/[^0-9]+/).map((x) => parseInt(x));
  arr = arr.filter((x) => !isNaN(x) && x > 0);
  arr = arr.filter((v, i) => arr.indexOf(v) === i); // dedupe, keep order
  if (!arr.length) arr = Array.from({ length: Math.max(1, n || 1) }, (_, i) => i + 1);
  return arr;
}
function assignGroupsToCourts(groups, numCourts) {
  const C = Math.max(1, numCourts);
  const courts = Array.from({ length: C }, () => 0);
  // Assign in group order (key = tid|label) so courts fill wave by wave:
  // first C groups -> wave 1 (A,B,...), next C -> wave 2 (C,D,...), etc.
  const sorted = groups.slice().sort((a, b) => String(a.key).localeCompare(String(b.key), undefined, { numeric: true }));
  const assign = {};
  sorted.forEach((g, i) => {
    const ci = i % C;
    assign[g.key] = { court: ci + 1, startSlot: courts[ci] };
    courts[ci] += g.length;
  });
  return assign;
}
// Normalize a clock value that may come back from Sheets in odd formats
// ("8:00", "08:00:00", "8.00", "8:00 AM") into a clean 24h "HH:MM".
function normClock(v) {
  let s = String(v == null ? "" : v).trim();
  if (!s) return "";
  const ap = /(am|pm)/i.exec(s);
  s = s.replace(/\s*(am|pm)/i, "").trim();
  const p = s.split(/[:.]/);
  let h = parseInt(p[0], 10), m = parseInt(p[1], 10);
  if (isNaN(h)) return "";
  if (isNaN(m)) m = 0;
  if (ap) { const pm = /pm/i.test(ap[0]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
  h = ((h % 24) + 24) % 24; m = ((m % 60) + 60) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
function addMinutesToTime(hhmm, minutes) {
  const parts = String(hhmm || "09:00").split(":");
  let total = (parseInt(parts[0]) || 0) * 60 + (parseInt(parts[1]) || 0) + minutes;
  total = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
// Count player clashes (same player in 2+ matches at the same absolute slot, across courts).
function totalClashes(groups, namesMap) {
  const slot = new Map();
  for (const g of groups) {
    const order = g.orderings[g.oi || 0] || [];
    for (let j = 0; j < order.length; j++) {
      const players = [...(namesMap[order[j].a] || []), ...(namesMap[order[j].b] || [])].filter(Boolean);
      const s = g.startSlot + j;
      if (!slot.has(s)) slot.set(s, []);
      slot.get(s).push(players);
    }
  }
  let clashes = 0;
  const detail = [];
  for (const [s, arr] of slot) {
    const count = {};
    for (const players of arr) for (const p of players) count[normName(p)] = (count[normName(p)] || 0) + 1;
    const clashed = Object.keys(count).filter((p) => count[p] > 1);
    if (clashed.length) { clashes += clashed.length; detail.push({ slot: s, players: clashed }); }
  }
  return { clashes, detail };
}
// Coordinate descent over each group's round-offset to minimise clashes (best-effort).
function reduceClashes(groups, namesMap) {
  let best = totalClashes(groups, namesMap).clashes;
  for (let pass = 0; pass < 4 && best > 0; pass++) {
    let improved = false;
    for (const g of groups) {
      const N = (g.orderings || []).length;
      if (N < 2) continue;
      let bestOi = g.oi || 0, bestC = best;
      for (let o = 0; o < N; o++) {
        g.oi = o;
        const c = totalClashes(groups, namesMap).clashes;
        if (c < bestC) { bestC = c; bestOi = o; }
      }
      g.oi = bestOi;
      if (bestC < best) { best = bestC; improved = true; }
    }
    if (!improved) break;
  }
  return best;
}
function mapMatchRow(x) {
  return {
    tournamentId: x[0], matchId: x[1], stage: x[2], groupLabel: x[3], bracket: x[4], round: x[5],
    court: parseInt(x[6]) || 0, slot: parseInt(x[7]) || 0, time: x[8], entrantA: x[9], entrantB: x[10],
    scoreA: x[11], scoreB: x[12], winner: x[13], status: x[14], updatedAt: x[15],
  };
}
// Duplicate Match_ID safety: served matchIds are tagged with their sheet row
// ("rawId::<rowNumber>") so writes resolve to the exact row even if two rows share rawId.
const MID_SEP = "::";
function encMatchId(rawId, rowNum) { return rowNum ? `${rawId}${MID_SEP}${rowNum}` : rawId; }
function decMatchId(s) {
  s = String(s == null ? "" : s);
  const i = s.indexOf(MID_SEP);
  if (i === -1) return { rawId: s, row: 0 };
  return { rawId: s.slice(0, i), row: parseInt(s.slice(i + MID_SEP.length)) || 0 };
}
// Resolve a (possibly row-tagged) matchId to the exact row index. Falls back to
// first-match-by-rawId for legacy/untagged ids. tid (optional) further disambiguates.
function resolveMatchIdx(rows, matchId, tid) {
  const { rawId, row } = decMatchId(matchId);
  if (row >= 2) {
    const idx = row - 2;
    if (idx >= 0 && idx < rows.length && rows[idx] && rows[idx][1] === rawId && (!tid || rows[idx][0] === tid)) return idx;
  }
  return rows.findIndex((x) => x && x[1] === rawId && (!tid || x[0] === tid));
}
async function rewriteEventGroupMatches(sheets, tids, newRows) {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const rows = r.data.values || [];
  const keep = rows.filter((x) => !(tids.includes(x[0]) && x[2] === "GROUP"));
  const all = keep.concat(newRows);
  await sheets.spreadsheets.values.clear({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  if (all.length) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2`, valueInputOption: "USER_ENTERED",
      requestBody: { values: all },
    });
  }
}
// Generate the full group-stage schedule for an event (all categories share the court pool).
async function tScheduleEvent(eventId, body) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const evRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_events}!A2:H` });
  const evRows = evRes.data.values || [];
  const evIdx = evRows.findIndex((x) => x[0] === eventId);
  if (evIdx === -1) return respond(404, { error: "Event not found" });
  const evRow = evRows[evIdx];
  // Allow caller (step 6) to override the event's schedule params; persist the new values so the whole app stays consistent.
  const b = body || {};
  const startTime = normClock((b.startTime && String(b.startTime).trim()) || evRow[4]) || "09:00";
  const numCourtsRaw = parseInt(b.numCourts) || parseInt(evRow[5]) || 1;
  const courtNums = parseCourtNumbers(b.courtNumbers, numCourtsRaw);
  const numCourts = courtNums.length;
  const matchMinutes = parseInt(b.matchMinutes) || parseInt(evRow[6]) || 15;
  const overridden = (b.startTime != null && String(b.startTime).trim() !== "") || b.numCourts != null || b.matchMinutes != null || (b.courtNumbers != null && String(b.courtNumbers).trim() !== "");
  if (overridden) {
    while (evRow.length < 8) evRow.push("");
    evRow[4] = startTime; evRow[5] = numCourts; evRow[6] = matchMinutes;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID, range: `${TABS.t_events}!A${evIdx + 2}:H${evIdx + 2}`,
      valueInputOption: "USER_ENTERED", requestBody: { values: [evRow] },
    });
  }

  const trRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` });
  const tournaments = (trRes.data.values || []).filter((x) => x[1] === eventId);
  if (!tournaments.length) return respond(400, { error: "Belum ada kategori di event ini" });
  const tids = tournaments.map((x) => x[0]);

  const grRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_groups}!A2:G` });
  const grRows = (grRes.data.values || []).filter((x) => tids.includes(x[0]));
  if (!grRows.length) return respond(400, { error: "Belum ada grup. Undi grup tiap kategori dulu." });

  const namesMap = {};
  const gmap = new Map();
  for (const x of grRows) {
    const key = `${x[0]}|${x[2]}`;
    if (!gmap.has(key)) gmap.set(key, { key, tid: x[0], label: x[2], category: x[1], entrantIds: [], offset: 0 });
    gmap.get(key).entrantIds.push(x[3]);
    namesMap[x[3]] = [x[4] || "", x[5] || ""];
  }
  const groups = [...gmap.values()];
  for (const g of groups) {
    g.rounds = roundRobinRounds(g.entrantIds);
    g.target = blockTargetFor(g.entrantIds.length); // 2 for groups <=5, 3 for groups >=6
    const blk = buildClusteredOrderings(g.rounds, g.entrantIds, g.target);
    const spr = evenSpreadOrderings(g.rounds, g.entrantIds).slice(0, 4);
    const seen = new Set(); g.orderings = [];
    for (const o of blk.concat(spr)) { const sig = o.map((m) => m.a + "-" + m.b).join("|"); if (!seen.has(sig)) { seen.add(sig); g.orderings.push(o); } }
    if (!g.orderings.length) g.orderings = [g.rounds.reduce((acc, r, ri) => acc.concat(r.map(([a, b]) => ({ a, b, round: ri + 1 }))), [])];
    let bo = 0, bp = Infinity;
    g.orderings.forEach((o, i) => { const p = blockCost(o, g.entrantIds, g.target); if (p < bp) { bp = p; bo = i; } });
    g.oi = bo;
    g.length = (g.orderings[0] || []).length;
  }

  const assign = assignGroupsToCourts(groups.map((g) => ({ key: g.key, length: g.length })), numCourts);
  for (const g of groups) { g.court = courtNums[assign[g.key].court - 1]; g.startSlot = assign[g.key].startSlot; }

  optimizeOrderings(groups, namesMap);

  const now = new Date().toISOString();
  const newRows = [];
  let count = 0;
  for (const g of groups) {
    const order = g.orderings[g.oi] || [];
    for (let j = 0; j < order.length; j++) {
      const { a, b, round } = order[j];
      const absSlot = g.startSlot + j;
      const time = addMinutesToTime(startTime, absSlot * matchMinutes);
      newRows.push([g.tid, genId("MT"), "GROUP", g.label, "", round, g.court, absSlot, time, a, b, "", "", "", "SCHEDULED", now]);
      count++;
    }
  }

  const { detail } = totalClashes(groups, namesMap);
  const clashes = detail.map((d) => ({ slot: d.slot, time: addMinutesToTime(startTime, d.slot * matchMinutes), players: d.players }));

  await rewriteEventGroupMatches(sheets, tids, newRows);
  return respond(200, {
    success: true, engine: "block-play-v1", scheduledMatches: count, groups: groups.length, numCourts, courts: courtNums, startTime, matchMinutes,
    clashes, clashCount: clashes.length,
  });
}
// All matches for one tournament (admin per-category view).
async function tListMatches(id) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const matches = (r.data.values || [])
    .map((x, i) => ({ ...mapMatchRow(x), _row: i + 2 }))
    .filter((m) => m.tournamentId === id)
    .sort((a, b) => a.slot - b.slot || a.court - b.court)
    .map((m) => { const o = { ...m, matchId: encMatchId(m.matchId, m._row) }; delete o._row; return o; });
  return respond(200, { matches });
}
// Event-wide schedule with team names resolved (for mobile/TV later).
async function tGetEventSchedule(eventId) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const trRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` });
  const trs = (trRes.data.values || []).filter((x) => x[1] === eventId);
  const tids = trs.map((x) => x[0]);
  const catByTid = {};
  for (const x of trs) catByTid[x[0]] = x[2];
  const grRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_groups}!A2:G` });
  const names = {};
  for (const x of (grRes.data.values || [])) if (tids.includes(x[0])) names[x[3]] = `${x[4]} + ${x[5]}`;
  const mRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const matches = (mRes.data.values || []).filter((x) => tids.includes(x[0]) && x[2] === "GROUP").map((x) => ({
    ...mapMatchRow(x), category: catByTid[x[0]] || "", teamA: names[x[9]] || x[9], teamB: names[x[10]] || x[10],
  })).sort((a, b) => a.slot - b.slot || a.court - b.court);
  return respond(200, { matches });
}

// ==============================================================
// TOURNAMENT HANDLERS (Phase 3b: standings & score entry)
// ==============================================================
// Standings for one group. Tiebreak: wins -> head-to-head (among tied) -> game diff -> games for.
function computeGroupStandings(matches, entrantIds) {
  const st = {};
  for (const id of entrantIds) st[id] = { entrantId: id, played: 0, wins: 0, losses: 0, draws: 0, gf: 0, ga: 0 };
  const has = (v) => v !== "" && v !== null && v !== undefined && !isNaN(Number(v));
  const done = matches.filter((m) => has(m.scoreA) && has(m.scoreB));
  for (const m of done) {
    const a = m.entrantA, b = m.entrantB, sa = Number(m.scoreA), sb = Number(m.scoreB);
    if (!st[a] || !st[b]) continue;
    st[a].played++; st[b].played++;
    st[a].gf += sa; st[a].ga += sb; st[b].gf += sb; st[b].ga += sa;
    if (sa > sb) { st[a].wins++; st[b].losses++; }
    else if (sb > sa) { st[b].wins++; st[a].losses++; }
    else { st[a].draws++; st[b].draws++; }
  }
  function h2hWins(id, subset) {
    let w = 0;
    for (const m of done) {
      const a = m.entrantA, b = m.entrantB, sa = Number(m.scoreA), sb = Number(m.scoreB);
      if (a === id && subset.has(b)) { if (sa > sb) w++; }
      else if (b === id && subset.has(a)) { if (sb > sa) w++; }
    }
    return w;
  }
  const arr = Object.values(st);
  arr.forEach((s) => { s.gd = s.gf - s.ga; });
  arr.sort((x, y) => {
    if (y.wins !== x.wins) return y.wins - x.wins;
    const subset = new Set(arr.filter((s) => s.wins === x.wins).map((s) => s.entrantId));
    const hx = h2hWins(x.entrantId, subset), hy = h2hWins(y.entrantId, subset);
    if (hy !== hx) return hy - hx;
    if (y.gd !== x.gd) return y.gd - x.gd;   // PD (points difference)
    if (y.gf !== x.gf) return y.gf - x.gf;   // PF (points for)
    return x.ga - y.ga;                       // PA (points against, lower is better)
  });
  arr.forEach((s, i) => { s.rank = i + 1; });
  return arr;
}
async function tGetStandings(id) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const grRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_groups}!A2:G` });
  const grRows = (grRes.data.values || []).filter((x) => x[0] === id);
  if (!grRows.length) return respond(200, { groups: [] });
  const names = {}, members = new Map();
  for (const x of grRows) {
    const label = x[2];
    if (!members.has(label)) members.set(label, []);
    members.get(label).push(x[3]);
    names[x[3]] = `${x[4]} + ${x[5]}`;
  }
  const mRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const matches = (mRes.data.values || []).filter((x) => x[0] === id && x[2] === "GROUP").map(mapMatchRow);
  const groups = [];
  for (const [label, ids] of [...members.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const gm = matches.filter((m) => m.groupLabel === label);
    const standings = computeGroupStandings(gm, ids).map((s) => ({ ...s, team: names[s.entrantId] || s.entrantId }));
    groups.push({ label, standings });
  }
  return respond(200, { groups });
}
async function tUpdateMatchScore(body) {
  const { matchId, scoreA, scoreB } = body;
  if (!matchId) return respond(400, { error: "matchId required" });
  const sheets = getSheets();
  await ensureTabs(sheets);
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const rows = r.data.values || [];
  const _tid = body.tournamentId;
  const idx = resolveMatchIdx(rows, matchId, _tid);
  if (idx === -1) return respond(404, { error: "Match not found" });
  const row = rows[idx];
  while (row.length < 16) row.push("");
  const sa = (scoreA === undefined || scoreA === null) ? "" : String(scoreA);
  const sb = (scoreB === undefined || scoreB === null) ? "" : String(scoreB);
  row[11] = sa; row[12] = sb;
  const numeric = sa !== "" && sb !== "" && !isNaN(Number(sa)) && !isNaN(Number(sb));
  let winner = "";
  if (numeric) { winner = Number(sa) > Number(sb) ? row[9] : Number(sb) > Number(sa) ? row[10] : ""; }
  row[13] = winner;
  row[14] = numeric ? "DONE" : "SCHEDULED";
  row[15] = new Date().toISOString();
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A${idx + 2}:P${idx + 2}`,
    valueInputOption: "USER_ENTERED", requestBody: { values: [row] },
  });
  return respond(200, { success: true, status: row[14], winner });
}

// ==============================================================
// TOURNAMENT HANDLERS (Phase 4: playoff brackets)
// ==============================================================
function nextPow2(n) { let p = 1; while (p < n) p *= 2; return Math.max(1, p); }
// Standard bracket seed positions: size4 -> [1,4,2,3]; size8 -> [1,8,4,5,2,7,3,6].
function seedOrder(size) {
  if (size < 2) return [1].slice(0, size);
  let pots = [1, 2];
  const rounds = Math.log2(size);
  for (let r = 1; r < rounds; r++) {
    const sum = pots.length * 2 + 1, next = [];
    for (const p of pots) { next.push(p); next.push(sum - p); }
    pots = next;
  }
  return pots;
}
// Build all rounds from an ordered list of round-1 pairings (each [a,b], a/b = entrantId or null=bye).
// round1.length must be a power of 2. Byes pre-resolved & advanced.
function bracketFromRound1(round1, tier) {
  const m1 = round1.length;
  if (m1 < 1) return { matches: [], numRounds: 0, bronze: false, nQual: 0 };
  const numRounds = Math.log2(m1) + 1;
  const rounds = [];
  for (let r = 1; r <= numRounds; r++) {
    const cnt = m1 / Math.pow(2, r - 1), arr = [];
    for (let i = 0; i < cnt; i++) arr.push({ bracket: tier, round: r, idx: i, a: null, b: null, status: "SCHEDULED", winner: "" });
    rounds.push(arr);
  }
  for (let i = 0; i < m1; i++) { rounds[0][i].a = round1[i][0] || null; rounds[0][i].b = round1[i][1] || null; }
  const advance = (w, r, i) => { if (r >= numRounds) return; const m = rounds[r][Math.floor(i / 2)]; if (i % 2 === 0) m.a = w; else m.b = w; };
  for (let i = 0; i < m1; i++) {
    const m = rounds[0][i];
    if (m.a && !m.b) { m.winner = m.a; m.status = "BYE"; advance(m.a, 1, i); }
    else if (!m.a && m.b) { m.winner = m.b; m.status = "BYE"; advance(m.b, 1, i); }
  }
  const nQual = round1.reduce((n, p) => n + (p[0] ? 1 : 0) + (p[1] ? 1 : 0), 0);
  const bronze = nQual >= 4;
  const matches = [];
  for (const arr of rounds) for (const m of arr) matches.push(m);
  if (bronze) matches.push({ bracket: tier, round: "BRONZE", idx: 0, a: null, b: null, status: "SCHEDULED", winner: "" });
  return { matches, numRounds, bronze, size: 2 * m1, nQual };
}
// Performance seeding: place a flat seeded list (best first) into standard bracket slots.
// Avoid same-group pairings in the play-in (round 1). Only reshuffles the non-bye teams,
// so the top seeds keep their byes; two teams from the same group won't meet in round 1.
function avoidSameGroup(round1, groupOf) {
  if (!groupOf) return round1;
  const grp = (id) => (id ? (groupOf[id] || "") : "\u0000");
  const real = []; round1.forEach((m, i) => { if (m[0] && m[1]) real.push(i); });
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const i of real) {
      const m = round1[i];
      if (grp(m[0]) !== grp(m[1])) continue; // no clash
      for (const j of real) {
        if (j === i) continue;
        const n = round1[j];
        if (grp(m[0]) !== grp(n[1]) && grp(n[0]) !== grp(m[1])) { const t = m[1]; m[1] = n[1]; n[1] = t; changed = true; break; }
        if (grp(m[0]) !== grp(n[0]) && grp(n[1]) !== grp(m[1])) { const t = m[1]; m[1] = n[0]; n[0] = t; changed = true; break; }
      }
    }
    if (!changed) break;
  }
  return round1;
}
function buildBracket(seeded, tier, groupOf) {
  const nQual = seeded.length;
  if (nQual < 2) return { matches: [], numRounds: 0, bronze: false, nQual, soleWinner: nQual === 1 ? seeded[0] : null };
  const size = nextPow2(nQual);
  const order = seedOrder(size);
  const pos = order.map((sn) => (sn <= nQual ? seeded[sn - 1] : null));
  const round1 = [];
  for (let i = 0; i < size / 2; i++) round1.push([pos[2 * i] || null, pos[2 * i + 1] || null]);
  avoidSameGroup(round1, groupOf);
  return bracketFromRound1(round1, tier);
}
// World Cup style fixed cross by group position. groupsQual = per-group entrantIds in rank order.
// Applies only when every group has exactly 2 qualifiers and group count is a power of 2 (2,4,8...).
// Pairs group i with mirror group (g-1-i), crossing positions: 1(i) vs 2(mirror), 1(mirror) vs 2(i).
// Guarantees two teams from the same group land in opposite halves (can only meet in the final).
function crossSeedRound1(groupsQual) {
  const g = groupsQual.length;
  if (g < 2) return null;
  if ((g & (g - 1)) !== 0) return null;           // group count must be a power of 2
  if (!groupsQual.every((a) => a.length === 2)) return null; // exactly 2 per group
  const W = groupsQual.map((a) => a[0]), R = groupsQual.map((a) => a[1]);
  const top = [], bot = [];
  // Pair group i with group i + g/2 (4 groups → A↔C, B↔D), rank1 of one vs rank2 of the other.
  // Same-group teams land in opposite bracket halves, so #1 and #2 of a group can only meet in the final.
  for (let i = 0; i < g / 2; i++) {
    const j = i + g / 2;
    top.push([W[i], R[j]]); // e.g. 1A vs 2C
    bot.push([W[j], R[i]]); // e.g. 1C vs 2A
  }
  return top.concat(bot);
}
async function rewritePlayoffMatches(sheets, id, newRows) {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const rows = r.data.values || [];
  const keep = rows.filter((x) => !(x[0] === id && x[2] === "PLAYOFF"));
  const all = keep.concat(newRows);
  await sheets.spreadsheets.values.clear({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  if (all.length) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2`, valueInputOption: "USER_ENTERED", requestBody: { values: all },
    });
  }
}
// Compute current group standings for a tournament -> [{label, standings:[{entrantId,rank,wins,gd,gf}]}]
async function computeTournamentStandings(sheets, id) {
  const grRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_groups}!A2:G` });
  const grRows = (grRes.data.values || []).filter((x) => x[0] === id);
  const members = new Map();
  for (const x of grRows) { const l = x[2]; if (!members.has(l)) members.set(l, []); members.get(l).push(x[3]); }
  const mRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const matches = (mRes.data.values || []).filter((x) => x[0] === id && x[2] === "GROUP").map(mapMatchRow);
  const out = [];
  for (const [label, ids] of [...members.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const gm = matches.filter((m) => m.groupLabel === label);
    out.push({ label, standings: computeGroupStandings(gm, ids) });
  }
  return out;
}
const seedSort = (a, b) => a.rank - b.rank || b.wins - a.wins || b.gd - a.gd || b.gf - a.gf;
async function tGeneratePlayoff(id, body) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const tRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` });
  const tRow = (tRes.data.values || []).find((x) => x[0] === id);
  if (!tRow) return respond(404, { error: "Tournament not found" });
  const format = tRow[4] || "SINGLE", N = parseInt(tRow[6]) || 2;
  const groups = await computeTournamentStandings(sheets, id);
  if (!groups.length) return respond(400, { error: "Belum ada grup/standing. Undi grup & input skor dulu." });

  const b0 = body || {};
  const sched = {
    startTime: b0.startTime || "09:00",
    numCourts: parseInt(b0.numCourts) || 1,
    matchMinutes: parseInt(b0.matchMinutes) || 15,
    date: b0.date || "",
  };
  // Reuse the same court numbers the group stage used (so playoff plays on courts 3-6 too).
  const mResP = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const courtPool = [...new Set((mResP.data.values || [])
    .filter((x) => x[0] === id && x[2] === "GROUP" && x[6] !== "" && x[6] != null)
    .map((x) => parseInt(x[6])).filter((x) => !isNaN(x)))].sort((a, b) => a - b);
  sched.courtNums = courtPool.length ? courtPool : parseCourtNumbers(b0.courtNumbers, sched.numCourts);
  sched.numCourts = sched.courtNums.length;

  const champCount = groups.reduce((n, g) => n + g.standings.filter((s) => s.rank <= N).length, 0);
  const prospCount = groups.reduce((n, g) => n + g.standings.filter((s) => s.rank > N).length, 0);

  const now = new Date().toISOString();
  const toRow = (m) => [id, genId("MT"), "PLAYOFF", "", m.bracket, m.round, m.court || "", m.idx, m.time || "", m.a || "", m.b || "", "", "", m.winner || "", m.status, now];
  const summary = [];
  const built = [];
  const emitTier = (tier, predicate) => {
    const groupsQual = groups.map((g) => g.standings.filter(predicate).sort((a, b) => a.rank - b.rank).map((s) => s.entrantId));
    const cross = crossSeedRound1(groupsQual);
    let b, method;
    if (cross) { b = bracketFromRound1(cross, tier); method = "cross"; }
    else {
      const flat = [];
      const groupOf = {};
      groups.forEach((g) => g.standings.filter(predicate).forEach((s) => { flat.push(s); groupOf[s.entrantId] = g.label; }));
      flat.sort(seedSort);
      b = buildBracket(flat.map((s) => s.entrantId), tier, groupOf);
      method = "seed";
    }
    built.push({ tier, b });
    summary.push({ tier, method, entrants: b.nQual, rounds: b.numRounds, bronze: b.bronze, matches: b.matches.length });
  };
  if (format === "SPLIT") {
    if (champCount < 2) return respond(400, { error: "Champion tier perlu minimal 2 tim." });
    emitTier("CHAMPION", (s) => s.rank <= N);
    if (prospCount >= 2) emitTier("PROSPECT", (s) => s.rank > N);
  } else {
    if (champCount < 2) return respond(400, { error: `Perlu minimal 2 tim lolos (top ${N}/grup).` });
    emitTier("MAIN", (s) => s.rank <= N);
  }

  schedulePlayoff(built, sched);
  const newRows = [];
  built.forEach(({ b }) => b.matches.forEach((m) => newRows.push(toRow(m))));

  await rewritePlayoffMatches(sheets, id, newRows);
  await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` }).then(async (r) => {
    const rows = r.data.values || [], i = rows.findIndex((x) => x[0] === id);
    if (i !== -1) { while (rows[i].length < 8) rows[i].push(""); rows[i][7] = "PLAYOFF";
      await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A${i + 2}:J${i + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [rows[i]] } }); }
  });
  return respond(200, { success: true, format, brackets: summary, schedule: sched });
}
// Assign court + planned time to playoff matches, round-by-round across tiers (shared court pool).
// BYE matches get no court/time. Each tier's bronze is scheduled at that tier's final round level.
function schedulePlayoff(built, sched) {
  const courts = (sched.courtNums && sched.courtNums.length) ? sched.courtNums : Array.from({ length: Math.max(1, sched.numCourts || 1) }, (_, i) => i + 1);
  const C = courts.length;
  const dur = sched.matchMinutes || 15;
  const maxR = Math.max(0, ...built.map((t) => t.b.numRounds));
  let wave = 0;
  for (let L = 1; L <= maxR; L++) {
    const real = [];
    for (const t of built) {
      t.b.matches.forEach((m) => { if (typeof m.round === "number" && m.round === L && m.status !== "BYE") real.push(m); });
      if (L === t.b.numRounds) t.b.matches.forEach((m) => { if (String(m.round) === "BRONZE" && m.status !== "BYE") real.push(m); });
    }
    for (let j = 0; j < real.length; j++) {
      real[j].court = courts[j % C];
      real[j].time = addMinutesToTime(sched.startTime, (wave + Math.floor(j / C)) * dur);
    }
    if (real.length) wave += Math.ceil(real.length / C);
  }
}
// Set court (and optionally planned time) on any match row.
// Relabel court numbers on EXISTING matches (no reschedule): keeps slots, times, scores, status.
// Repair duplicate Match_IDs in Tournament_Matches in place (via API).
// Only the Match_ID cell (column B) of duplicate rows is rewritten; scores and
// every other column are left untouched. The FIRST occurrence of each ID keeps it;
// later duplicates get a fresh unique ID. Optional body.tournamentId limits the scope.
async function tRepairMatchIds(body) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const onlyTid = body && body.tournamentId ? String(body.tournamentId) : "";
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const rows = r.data.values || [];
  const seen = new Set();
  const changes = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || [];
    const id = row[1];
    if (!id) continue;
    if (seen.has(id)) {
      // duplicate -> only repair if within requested scope (or no scope given)
      if (onlyTid && String(row[0]) !== onlyTid) { continue; }
      let nid;
      do { nid = genId("MT"); } while (seen.has(nid));
      seen.add(nid);
      changes.push({
        cell: `${TABS.t_matches}!B${i + 2}`, newId: nid, oldId: id,
        tournamentId: row[0], group: row[3], slot: row[7], status: row[14],
      });
    } else {
      seen.add(id);
    }
  }
  if (changes.length) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: {
        valueInputOption: "RAW",
        data: changes.map((c) => ({ range: c.cell, values: [[c.newId]] })),
      },
    });
  }
  return respond(200, { success: true, repaired: changes.length, changes });
}

async function tRemapCourts(eventId, body) {
  const sheets = getSheets();
  const b = body || {};
  const rawNums = (s) => String(s == null ? "" : s).split(/[^0-9]+/).map((x) => parseInt(x)).filter((x) => !isNaN(x) && x > 0);
  const m = {};
  if (b.map && typeof b.map === "object" && !Array.isArray(b.map)) {
    for (const k in b.map) { const a = parseInt(k), v = parseInt(b.map[k]); if (!isNaN(a) && !isNaN(v)) m[String(a)] = String(v); }
  } else {
    const from = rawNums(b.from), to = rawNums(b.to);
    if (!from.length || from.length !== to.length) return respond(400, { error: "Daftar 'dari' dan 'ke' harus sama banyak dan tidak kosong." });
    from.forEach((f, i) => { m[String(f)] = String(to[i]); });
  }
  if (!Object.keys(m).length) return respond(400, { error: "Pemetaan court kosong." });

  const trRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` });
  const tids = (trRes.data.values || []).filter((x) => x[1] === eventId).map((x) => x[0]);
  if (!tids.length) return respond(404, { error: "Event tidak punya kategori." });

  const mRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const rows = mRes.data.values || [];
  let changed = 0;
  for (const r of rows) {
    while (r.length < 16) r.push("");
    if (tids.includes(r[0]) && String(r[6]).trim() !== "") {
      const key = String(parseInt(r[6]));
      if (m[key] !== undefined && m[key] !== String(r[6])) { r[6] = m[key]; changed++; }
    }
  }
  if (changed) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P`,
      valueInputOption: "USER_ENTERED", requestBody: { values: rows },
    });
  }
  return respond(200, { success: true, changed, map: m });
}
async function tUpdateMatchMeta(body) {  const { matchId, court, time } = body || {};
  if (!matchId) return respond(400, { error: "matchId required" });
  const sheets = getSheets();
  await ensureTabs(sheets);
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const rows = r.data.values || [];
  const idx = resolveMatchIdx(rows, matchId, body.tournamentId);
  if (idx === -1) return respond(404, { error: "Match not found" });
  const row = rows[idx];
  while (row.length < 16) row.push("");
  if (court !== undefined && court !== null) row[6] = String(court);
  if (time !== undefined && time !== null) row[8] = String(time);
  row[15] = new Date().toISOString();
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A${idx + 2}:P${idx + 2}`,
    valueInputOption: "USER_ENTERED", requestBody: { values: [row] },
  });
  return respond(200, { success: true, court: row[6], time: row[8] });
}
async function tUpdatePlayoffScore(body) {
  const { matchId, scoreA, scoreB } = body;
  if (!matchId) return respond(400, { error: "matchId required" });
  const sheets = getSheets();
  await ensureTabs(sheets);
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const rows = r.data.values || [];
  const _pidx = resolveMatchIdx(rows, matchId, body.tournamentId);
  const row = _pidx === -1 ? null : rows[_pidx];
  if (!row) return respond(404, { error: "Match not found" });
  if (row[2] !== "PLAYOFF") return respond(400, { error: "Bukan match playoff" });
  while (row.length < 16) row.push("");
  const tid = row[0], tier = row[4], roundRaw = row[5], mIdx = parseInt(row[7]) || 0, a = row[9], b = row[10];
  const sa = parseInt(scoreA), sb = parseInt(scoreB), numeric = !isNaN(sa) && !isNaN(sb);
  row[11] = isNaN(sa) ? "" : sa; row[12] = isNaN(sb) ? "" : sb;
  const winner = numeric ? (sa > sb ? a : (sb > sa ? b : "")) : "";
  const loser = winner ? (winner === a ? b : a) : "";
  row[13] = winner; row[14] = numeric ? "DONE" : "SCHEDULED"; row[15] = new Date().toISOString();

  const inTier = (x) => x[0] === tid && x[2] === "PLAYOFF" && x[4] === tier;
  const numRounds = Math.max(0, ...rows.filter((x) => inTier(x) && /^\d+$/.test(String(x[5]))).map((x) => parseInt(x[5])));
  const rnum = /^\d+$/.test(String(roundRaw)) ? parseInt(roundRaw) : null;
  const resetSlot = (m, slot, val) => { m[slot] = val; m[11] = ""; m[12] = ""; m[13] = ""; m[14] = (m[9] && m[10]) ? "SCHEDULED" : m[14] === "BYE" ? "BYE" : "SCHEDULED"; m[15] = row[15]; };
  if (numeric && winner && rnum !== null) {
    if (rnum < numRounds) {
      const next = rows.find((x) => inTier(x) && /^\d+$/.test(String(x[5])) && parseInt(x[5]) === rnum + 1 && (parseInt(x[7]) || 0) === Math.floor(mIdx / 2));
      if (next) { while (next.length < 16) next.push(""); resetSlot(next, mIdx % 2 === 0 ? 9 : 10, winner); }
    }
    if (rnum === numRounds - 1) {
      const bronze = rows.find((x) => inTier(x) && String(x[5]) === "BRONZE");
      if (bronze && loser) { while (bronze.length < 16) bronze.push(""); resetSlot(bronze, mIdx === 0 ? 9 : 10, loser); }
    }
  }
  await sheets.spreadsheets.values.clear({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2`, valueInputOption: "USER_ENTERED", requestBody: { values: rows } });
  return respond(200, { success: true, status: row[14], winner });
}
// Pure view-builder: given mapped PLAYOFF matches + a name(entrantId) fn -> brackets array.
function playoffBracketsView(all, nm) {
  if (!all.length) return [];
  const tiers = [...new Set(all.map((m) => m.bracket))];
  return tiers.map((tier) => {
    const tm = all.filter((m) => m.bracket === tier);
    const numRounds = Math.max(0, ...tm.filter((m) => /^\d+$/.test(String(m.round))).map((m) => parseInt(m.round)));
    const nQual = tm.filter((m) => parseInt(m.round) === 1).reduce((n, m) => n + (m.entrantA ? 1 : 0) + (m.entrantB ? 1 : 0), 0);
    const view = (m) => ({ matchId: encMatchId(m.matchId, m._row), round: m.round, idx: m.slot, court: m.court, time: m.time, teamA: nm(m.entrantA), teamB: nm(m.entrantB), entrantA: m.entrantA, entrantB: m.entrantB, scoreA: m.scoreA, scoreB: m.scoreB, winner: m.winner, status: m.status, updatedAt: m.updatedAt || "" });
    const rounds = [];
    for (let rr = 1; rr <= numRounds; rr++) rounds.push({ round: rr, matches: tm.filter((m) => parseInt(m.round) === rr).sort((a, b) => a.slot - b.slot).map(view) });
    const bronzeM = tm.find((m) => String(m.round) === "BRONZE");
    const final = tm.find((m) => parseInt(m.round) === numRounds && m.slot === 0);
    const loserOf = (m) => (m && m.winner ? (String(m.winner) === String(m.entrantA) ? m.entrantB : m.entrantA) : "");
    let champion = "", runnerUp = "", third = "";
    if (final && final.status === "DONE" && final.winner) { champion = nm(final.winner); runnerUp = nm(loserOf(final)); }
    if (bronzeM && bronzeM.status === "DONE" && bronzeM.winner) third = nm(bronzeM.winner);
    else if (!bronzeM) {
      const sfReal = tm.filter((m) => parseInt(m.round) === numRounds - 1 && m.entrantA && m.entrantB && m.status === "DONE");
      if (sfReal.length === 1) third = nm(loserOf(sfReal[0]));
    }
    return { tier, numRounds, nQual, rounds, bronze: bronzeM ? view(bronzeM) : null, podium: { champion, runnerUp, third } };
  });
}
async function tGetPlayoff(id) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const grRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_groups}!A2:G` });
  const names = {};
  for (const x of (grRes.data.values || [])) if (x[0] === id) names[x[3]] = `${x[4]} + ${x[5]}`;
  const nm = (eid) => (eid ? (names[eid] || eid) : "");
  const mRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` });
  const all = (mRes.data.values || [])
    .map((x, i) => ({ ...mapMatchRow(x), _row: i + 2 }))
    .filter((m) => m.tournamentId === id && m.stage === "PLAYOFF");
  return respond(200, { brackets: playoffBracketsView(all, nm) });
}

// ==============================================================
// PUBLIC AGGREGATE (Phase 5: one call for mobile/TV, fixed 5 reads)
// ==============================================================
async function tPublicEvent(eventId, opts) {
  const sheets = getSheets();
  // Read-only path: skip ensureTabs (saves a metadata read; tabs already exist once an event is created).
  // One batchGet instead of 5 separate reads = 1 API request against the Sheets quota.
  const br = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: SHEET_ID,
    ranges: [
      `${TABS.t_events}!A2:H`,
      `${TABS.t_tournaments}!A2:J`,
      `${TABS.t_groups}!A2:G`,
      `${TABS.t_matches}!A2:P`,
      `${TABS.players}!A2:J`,
    ],
  });
  const vr = br.data.valueRanges || [];
  const val = (i) => (vr[i] && vr[i].values) || [];
  const evRows = val(0), trRows = val(1), allGroups = val(2), mRows = val(3), plRows = val(4);
  // Spectator board is identical for everyone: cache mobile at the CDN (slight delay OK),
  // keep TV always fresh (?live=1 -> no-store).
  const cc = (opts && opts.live)
    ? "no-store, max-age=0"
    : "public, s-maxage=20, stale-while-revalidate=40";

  const evRow = evRows.find((x) => x[0] === eventId);
  if (!evRow) return respond(404, { error: "Event not found" }, { "Cache-Control": "no-store" });
  const event = { eventId: evRow[0], name: evRow[1], venue: evRow[2], date: evRow[3], startTime: evRow[4], numCourts: parseInt(evRow[5]) || 1, matchMinutes: parseInt(evRow[6]) || 15 };

  const players = {};
  for (const r of plRows) {
    const name = r[0] || ""; if (!name) continue;
    players[normName(name)] = { name, display: r[3] || name, photo: ibbHostFix(r[6] || "") };
  }
  const allMatches = mRows.map(mapMatchRow);
  const tournaments = trRows.filter((x) => x[1] === eventId);

  const categories = tournaments.map((t) => {
    const tid = t[0];
    const grRows = allGroups.filter((x) => x[0] === tid);
    const entrants = {}, members = new Map();
    for (const x of grRows) {
      entrants[x[3]] = { player1: x[4] || "", player2: x[5] || "", seedElo: parseInt(x[6]) || 0 };
      const l = x[2]; if (!members.has(l)) members.set(l, []); members.get(l).push(x[3]);
    }
    const nm = (eid) => { const e = entrants[eid]; return e ? `${e.player1} + ${e.player2}` : (eid || ""); };
    const tMatches = allMatches.filter((m) => m.tournamentId === tid);
    const groupMatches = tMatches.filter((m) => m.stage === "GROUP");
    const groups = [...members.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([label, ids]) => ({
      label,
      standings: computeGroupStandings(groupMatches.filter((m) => m.groupLabel === label), ids)
        .map((s) => ({ rank: s.rank, entrantId: s.entrantId, team: nm(s.entrantId), played: s.played, wins: s.wins, losses: s.losses, gd: s.gd, gf: s.gf, ga: s.ga })),
    }));
    const schedule = groupMatches.slice().sort((a, b) => a.slot - b.slot || a.court - b.court).map((m) => ({
      matchId: m.matchId, court: m.court, slot: m.slot, time: m.time, groupLabel: m.groupLabel,
      entrantA: m.entrantA, entrantB: m.entrantB, teamA: nm(m.entrantA), teamB: nm(m.entrantB),
      scoreA: m.scoreA, scoreB: m.scoreB, winner: m.winner, status: m.status, updatedAt: m.updatedAt || "",
    }));
    const playoff = playoffBracketsView(tMatches.filter((m) => m.stage === "PLAYOFF"), nm);
    return {
      tournamentId: tid, category: t[2], level: t[3], format: t[4], status: t[7],
      advancersPerGroup: parseInt(t[6]) || 2, entrants, groups, schedule, playoff,
    };
  });
  // Sponsor logos. "Sponsors" tab:
  //   column A = TV reel logos (multiple, one per row)
  //   column B (first non-empty) = single static mobile banner (different image)
  // Separate read wrapped in try/catch so a missing tab never breaks the board.
  let sponsors = [], mobileBanner = "";
  try {
    const sp = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: "Sponsors!A2:B" });
    const rows = sp.data.values || [];
    sponsors = rows.map((r) => String(r[0] || "").trim()).filter((u) => /^https?:\/\//i.test(u));
    mobileBanner = rows.map((r) => String(r[1] || "").trim()).find((u) => /^https?:\/\//i.test(u)) || "";
  } catch (e) { /* no Sponsors tab */ }

  return respond(200, { event, categories, players, sponsors, mobileBanner }, { "Cache-Control": cc });
}

// ==============================================================
// TOURNAMENT HANDLERS (Phase 6: end-of-tournament ELO replay)
// ==============================================================
// ==== TREKKR ELO ENGINE — single source of truth ===========================
// Blok ini IDENTIK di trekkrgit/api/sheet.js dan turnamenpadel/api/sheet.js.
// Semua jalur yang menulis ELO_Log (PlayRank, turnamen, Ranked Event, import,
// submit satu match) menghitung lewat rmCalcElo di sini — jangan buat rumus
// lain, dan kalau mengubah blok ini ubah KEDUA repo sekaligus.
// - Rata-rata ELO tim, skala 400, bonus margin 1+min(|selisih skor|*0.04, 0.3).
// - Kalibrasi: pemain dengan < CALIB_MATCHES match karier memakai K=CALIB_K;
//   pemain mapan memakai rmKFactor(matchCount), diredam CALIB_DAMP x porsi lawan
//   yang masih kalibrasi. Kalau caller tidak mengirim p.calibrating, status
//   kalibrasi diturunkan dari p.matchCount (Σ menang+kalah dari ELO_Log).
const CALIB_MATCHES = 16;   // "calibrating" until this many career matches (= 2 sesi Liga)
const CALIB_K = 60;         // aggressive K during calibration (vs 40 normal early)
const CALIB_DAMP = 0.6;     // how much a settled player's K is dampened when the
                            // opposing team is unrated/calibrating (uncertain rating)
function rmKFactor(n) { return n < 10 ? 40 : n < 30 ? 32 : n < 60 ? 24 : 20; }
function rmIsCalibrating(p) {
  if (!p) return false;
  return p.calibrating != null ? !!p.calibrating : ((p.matchCount || 0) < CALIB_MATCHES);
}
function rmEffectiveK(p) { return rmIsCalibrating(p) ? CALIB_K : rmKFactor((p && p.matchCount) || 0); }
function rmCalcElo(p1t1, p2t1, p1t2, p2t2, s1, s2) {
  const t1a = (p1t1.elo + p2t1.elo) / 2, t2a = (p1t2.elo + p2t2.elo) / 2;
  const t1r = s1 > s2 ? 1 : s1 < s2 ? 0 : .5, t2r = 1 - t1r;
  const margin = 1 + Math.min(Math.abs(s1 - s2) * .04, .3);
  const exp1 = 1 / (1 + Math.pow(10, (t2a - t1a) / 400)), exp2 = 1 - exp1;
  // Reliability damping: a result against calibrating opponents (whose rating is
  // still uncertain) carries less information, so a SETTLED player's rating moves
  // less against them — calibrating players keep their full (fast) K so they still
  // converge quickly. oppFrac = share of the OPPOSING team that is calibrating.
  const cal = (p) => (rmIsCalibrating(p) ? 1 : 0);
  const oppFracT1 = (cal(p1t2) + cal(p2t2)) / 2; // team 1 faces team 2
  const oppFracT2 = (cal(p1t1) + cal(p2t1)) / 2; // team 2 faces team 1
  const upd = (p, r, e, oppFrac) => {
    let k = rmEffectiveK(p) * margin;
    if (!rmIsCalibrating(p)) k *= (1 - CALIB_DAMP * oppFrac);
    return { name: p.name, newElo: p.elo + Math.round(k * (r - e)), delta: Math.round(k * (r - e)), w: r === 1 ? 1 : 0, l: r === 0 ? 1 : 0 };
  };
  return [upd(p1t1, t1r, exp1, oppFracT1), upd(p2t1, t1r, exp1, oppFracT1), upd(p1t2, t2r, exp2, oppFracT2), upd(p2t2, t2r, exp2, oppFracT2)];
}
// ==== END TREKKR ELO ENGINE ================================================
// Write a tournament's completed matches into its venue match-log tab so player
// passports show match history + best-performing-partner (both derived from venue
// matches). Registers the venue + creates the tab if missing. Idempotent: rows are
// tagged by sourceTag, and a re-run replaces only this tournament's prior rows.
async function writeTournamentVenueRows(sheets, venueName, rows, sourceTag, opts = {}) {
  if (!venueName || !rows || !rows.length) return;
  const now = new Date().toISOString();
  // 1) register the venue if it isn't listed (so the passport iterates it).
  //    Skipped for fallback pseudo-venues (register:false) — the passport also
  //    reads orphan Venue_* tabs, so history still shows without polluting the
  //    public Venues directory.
  if (opts.register !== false) try {
    const vr = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A2:A` });
    const have = (vr.data.values || []).some((r) => (r[0] || "").trim().toLowerCase() === venueName.trim().toLowerCase());
    if (!have) {
      await sheets.spreadsheets.values.append({
        spreadsheetId: SHEET_ID, range: `${TABS.venues}!A:I`, valueInputOption: "USER_ENTERED",
        requestBody: { values: [[venueName, "Tournament", "", "", "", "", "", now, ""]] },
      });
    }
  } catch (e) { console.error("venue register:", e); }
  // 2) ensure the venue tab exists with the standard header
  const tab = venueTabName(venueName);
  try {
    const ss = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
    const exists = ss.data.sheets.some((s) => s.properties.title === tab);
    if (!exists) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: SHEET_ID, requestBody: { requests: [{ addSheet: { properties: { title: tab } } }] },
      });
      await sheets.spreadsheets.values.update({
        spreadsheetId: SHEET_ID, range: `${tab}!A1:M1`, valueInputOption: "USER_ENTERED",
        requestBody: { values: [VENUE_HEADER] },
      });
    }
  } catch (e) { console.error("venue tab create:", e); }
  // 3) replace only this tournament's prior rows (idempotent), keep everything else.
  //    Read/clear the full 13-col range so migrated per-player gender columns survive.
  try {
    let existing = [];
    try { const er = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${tab}!${VENUE_READ_RANGE}` }); existing = er.data.values || []; } catch (e) {}
    const kept = existing.filter((r) => venueRowSource(r) !== sourceTag);
    const final = kept.concat(rows);
    await sheets.spreadsheets.values.clear({ spreadsheetId: SHEET_ID, range: `${tab}!${VENUE_READ_RANGE}` });
    if (final.length) {
      await sheets.spreadsheets.values.update({
        spreadsheetId: SHEET_ID, range: `${tab}!A2`, valueInputOption: "USER_ENTERED", requestBody: { values: final },
      });
    }
  } catch (e) { console.error("venue rows write:", e); }
}

async function tFinalizeElo(eventId, force) {
  const sheets = getSheets();
  await ensureTabs(sheets);
  const sessionId = "SES_TRN_" + eventId;
  const [evR, trR, grR, mR, elR, seR] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_events}!A2:H` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_groups}!A2:G` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.sessions}!A2:I` }),
  ]);
  const evRow = (evR.data.values || []).find((x) => x[0] === eventId);
  if (!evRow) return respond(404, { error: "Event not found" });
  const sessionRows = seR.data.values || [];
  const already = sessionRows.some((r) => r[0] === sessionId);
  if (already && !force) return respond(409, { error: "ELO event ini sudah dihitung. Kirim force=true untuk hitung ulang dari seed.", alreadyDone: true });

  const tids = (trR.data.values || []).filter((x) => x[1] === eventId).map((x) => x[0]);
  if (!tids.length) return respond(400, { error: "Belum ada kategori." });

  // entrant -> [name1, name2]
  const entMap = {};
  for (const x of (grR.data.values || [])) if (tids.includes(x[0])) entMap[x[3]] = [x[4] || "", x[5] || ""];

  // Seed player state from ELO_Log, EXCLUDING this tournament's own session (so re-runs start from true seeds).
  const elRows = (elR.data.values || []).filter((r) => r[0] !== sessionId);
  const st = {};
  for (const r of elRows) {
    if (!r[1]) continue;
    const k = normName(r[1]);
    if (!st[k]) st[k] = { name: r[1], elo: 1350, matchCount: 0, hist: 0 };
    const elo = parseInt(r[2]) || 1350, w = parseInt(r[4]) || 0, l = parseInt(r[5]) || 0;
    if (r[0] !== "INITIAL") { st[k].elo = elo; st[k].matchCount += w + l; st[k].hist++; }
    else if (st[k].hist === 0) st[k].elo = elo;
  }
  const getP = (name) => { const k = normName(name); if (!st[k]) st[k] = { name, elo: 1350, matchCount: 0, hist: 0 }; return st[k]; };

  // Collect DONE matches; group stage chronologically, then playoff by round.
  const all = (mR.data.values || []).map(mapMatchRow).filter((m) =>
    tids.includes(m.tournamentId) && (m.stage === "GROUP" || m.stage === "PLAYOFF") &&
    m.status === "DONE" && m.entrantA && m.entrantB && m.scoreA !== "" && m.scoreB !== "");
  const grp = all.filter((m) => m.stage === "GROUP").sort((a, b) => a.slot - b.slot || a.court - b.court);
  const ply = all.filter((m) => m.stage === "PLAYOFF").sort((a, b) => ((parseInt(a.round) || 99) - (parseInt(b.round) || 99)) || a.slot - b.slot);
  const ordered = grp.concat(ply);
  if (!ordered.length) return respond(400, { error: "Belum ada match selesai untuk dihitung." });

  const now = new Date().toISOString();
  const eloRows = [];
  const changed = {};
  const mark = (p) => { const k = normName(p.name); if (!(k in changed)) changed[k] = { name: p.name, oldElo: p.elo, newElo: p.elo, delta: 0 }; };
  for (const m of ordered) {
    const A = entMap[m.entrantA], B = entMap[m.entrantB];
    if (!A || !B || !A[0] || !B[0]) continue;
    const P = [getP(A[0]), getP(A[1]), getP(B[0]), getP(B[1])];
    P.forEach(mark);
    const res = rmCalcElo(
      { name: P[0].name, elo: P[0].elo, matchCount: P[0].matchCount },
      { name: P[1].name, elo: P[1].elo, matchCount: P[1].matchCount },
      { name: P[2].name, elo: P[2].elo, matchCount: P[2].matchCount },
      { name: P[3].name, elo: P[3].elo, matchCount: P[3].matchCount },
      Number(m.scoreA), Number(m.scoreB));
    res.forEach((r, i) => {
      const p = P[i];
      p.elo = r.newElo; p.matchCount += r.w + r.l;
      eloRows.push([sessionId, p.name, r.newElo, r.delta, r.w, r.l, now]);
      const c = changed[normName(p.name)]; c.newElo = r.newElo; c.delta = c.newElo - c.oldElo;
    });
  }
  const playersUpdated = Object.keys(changed).length;
  const sessionRow = [sessionId, (evRow[1] || "Turnamen") + " (Turnamen)", "", "Tournament", "N/A", evRow[2] || "", playersUpdated, ordered.length, now];

  if (already) {
    // Re-run: drop prior rows for this session, then rewrite.
    const keepElo = (elR.data.values || []).filter((r) => r[0] !== sessionId);
    await sheets.spreadsheets.values.clear({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` });
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2`, valueInputOption: "USER_ENTERED", requestBody: { values: keepElo.concat(eloRows) } });
    const keepSes = sessionRows.filter((r) => r[0] !== sessionId);
    await sheets.spreadsheets.values.clear({ spreadsheetId: SHEET_ID, range: `${TABS.sessions}!A2:I` });
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.sessions}!A2`, valueInputOption: "USER_ENTERED", requestBody: { values: keepSes.concat([sessionRow]) } });
  } else {
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.sessions}!A:I`, valueInputOption: "USER_ENTERED", requestBody: { values: [sessionRow] } });
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED", requestBody: { values: eloRows } });
  }
  // Record tournament matches into the event's venue log (for passport history + best partner).
  try {
    // Venue is OPTIONAL on a tournament event. When it's blank, fall back to the event
    // NAME so the matches still land in a Venue_* tab — the passport reads orphan Venue_*
    // tabs too, so history shows up either way. The fallback is NOT registered in the
    // public Venues directory (register:false) to avoid polluting it. Without this, an
    // event with no venue finalised ELO but never logged any Playing History.
    const realVenue = (evRow[2] || "").trim();
    const logVenue = realVenue || (evRow[1] || "").trim() || ("Turnamen " + eventId);
    {
      const vDate = evRow[3] || now.split("T")[0];
      const vWeek = `W${getWeekNumber(new Date(vDate))}`;
      const catByTid = {};
      for (const t of (trR.data.values || [])) if (t[1] === eventId) catByTid[t[0]] = String(t[2] || "");
      // Per-player gender: Men's Doubles -> all M, Women's Doubles -> all F, Mixed ->
      // resolve each entrant's own gender from the Players tab (so both halves of a
      // mixed pair are written correctly instead of defaulting the whole row to M).
      const genderByName = {};
      try {
        const pr = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:E` });
        (pr.data.values || []).forEach((r) => { if (r[0]) genderByName[normName(r[0])] = toGender(r[4], ""); });
      } catch (e) {}
      const genderFor = (name, cat) => {
        if (cat === "WD") return "F";
        if (cat === "MD") return "M";
        return genderByName[normName(name)] || "M"; // MIXED / unknown -> profile gender
      };
      const srcTag = `Trekkr Tournament ${eventId}`;
      const venueRows = [];
      for (const m of ordered) {
        const A = entMap[m.entrantA], B = entMap[m.entrantB];
        if (!A || !B || !A[0] || !B[0]) continue;
        const cat = catCode(catByTid[m.tournamentId]);
        const genders = [genderFor(A[0], cat), genderFor(A[1], cat), genderFor(B[0], cat), genderFor(B[1], cat)];
        venueRows.push(buildVenueRow({
          week: vWeek, date: vDate, p1t1: A[0], p2t1: A[1] || "", p1t2: B[0], p2t2: B[1] || "",
          scoreT1: Number(m.scoreA), scoreT2: Number(m.scoreB), genders, source: srcTag,
        }));
      }
      await writeTournamentVenueRows(sheets, logVenue, venueRows, srcTag, { register: !!realVenue });
    }
  } catch (e) { console.error("Tournament venue log error:", e); }

  const results = Object.values(changed).sort((a, b) => b.delta - a.delta);
  return respond(200, { success: true, sessionId, matchesReplayed: ordered.length, playersUpdated, recomputed: !!already, results });
}

// ==============================================================
// REGISTRATION SYSTEM (configurable forms, Drive uploads)
// ==============================================================
function regGenId(p) { return p + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
// ── "GET LISTED" — venue / community lead capture (public form) ──
// Writes to the self-bootstrapping Venue_Leads tab so no manual setup is needed.
const VENUE_LEADS_HEADER = ["Lead_ID", "Timestamp", "PIC_Name", "Venue_Community", "Region", "WhatsApp", "Email", "Status"];
async function ensureVenueLeadsTab(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const existing = (meta.data.sheets || []).map((s) => s.properties.title);
  if (existing.includes(TABS.venue_leads)) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: TABS.venue_leads } } }] },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.venue_leads}!A1`, valueInputOption: "RAW",
    requestBody: { values: [VENUE_LEADS_HEADER] },
  });
}
async function submitVenueLead(body) {
  const picName = String((body && body.picName) || "").trim();
  const venueName = String((body && body.venueName) || "").trim();
  const region = String((body && body.region) || "").trim();
  const whatsapp = String((body && body.whatsapp) || "").trim();
  const email = String((body && body.email) || "").trim();
  if (!picName || !venueName || !region || !whatsapp || !email) {
    return respond(400, { error: "All fields are required." });
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return respond(400, { error: "Please enter a valid email address." });
  if (!/[0-9]{6,}/.test(whatsapp.replace(/[^0-9]/g, ""))) return respond(400, { error: "Please enter a valid WhatsApp number." });

  const sheets = getSheets();
  await ensureVenueLeadsTab(sheets);
  const leadId = "LEAD_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  const now = new Date().toISOString();
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.venue_leads}!A:H`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[leadId, now, picName, venueName, region, whatsapp, email, "NEW"]] },
  });
  await notifyOwner(
    `🏟️ New venue lead: ${venueName}`,
    `<h2>New venue / community wants to get listed</h2>` +
    `<p><b>Venue:</b> ${escHtml(venueName)}<br>` +
    `<b>PIC:</b> ${escHtml(picName)}<br>` +
    `<b>Region:</b> ${escHtml(region)}<br>` +
    `<b>WhatsApp:</b> ${escHtml(whatsapp)}<br>` +
    `<b>Email:</b> ${escHtml(email)}</p>` +
    `<p style="color:#888;font-size:12px">Lead ID: ${escHtml(leadId)} · ${escHtml(now)}</p>`
  );
  return respond(200, { success: true, leadId });
}

// ── TRACKED EVENTS — tournaments / leagues we track (public read list) ──
// Diisi manual via tab Tracked_Events. Kolom: Month_Year | Name | Location | Logo_URL
const TRACKED_EVENTS_HEADER = ["Month_Year", "Name", "Location", "Logo_URL", "URL"];
async function ensureTrackedEventsTab(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const existing = (meta.data.sheets || []).map((s) => s.properties.title);
  if (existing.includes(TABS.tracked_events)) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: TABS.tracked_events } } }] },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.tracked_events}!A1`, valueInputOption: "RAW",
    requestBody: { values: [TRACKED_EVENTS_HEADER] },
  });
}
async function getTrackedEvents() {
  const sheets = getSheets();
  await ensureTrackedEventsTab(sheets);
  const rows = await feedRows(sheets, `${TABS.tracked_events}!A2:E`);
  const events = rows
    .filter((r) => (r[1] || "").toString().trim())
    .map((r) => ({
      monthYear: (r[0] || "").toString().trim(),
      name: (r[1] || "").toString().trim(),
      location: (r[2] || "").toString().trim(),
      logoUrl: (r[3] || "").toString().trim(),
      url: (r[4] || "").toString().trim(),
    }));
  return respond(200, { events });
}

// ── Tracked events CRUD (superadmin) — curate the home Tourney/League section ──
async function addTrackedEvent(body) {
  const b = body || {};
  const name = String(b.name || "").trim();
  if (!name) return respond(400, { error: "name required" });
  const sheets = getSheets();
  await ensureTrackedEventsTab(sheets);
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.tracked_events}!A:E`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[b.monthYear || "", name, b.location || "", b.logoUrl || "", b.url || ""]] },
  });
  return respond(200, { success: true });
}
async function updateTrackedEvent(body) {
  const b = body || {};
  const orig = String(b.name || "").trim();
  const u = b.updates || {};
  if (!orig) return respond(400, { error: "name required" });
  const sheets = getSheets();
  await ensureTrackedEventsTab(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.tracked_events}!A2:E` }).catch(() => ({ data: { values: [] } }));
  const rows = res.data.values || [];
  const ri = rows.findIndex((r) => String(r[1] || "").trim().toLowerCase() === orig.toLowerCase());
  if (ri < 0) return respond(404, { error: "Event not found" });
  const c = rows[ri];
  const pick = (nv, ov) => (nv === undefined || nv === null ? (ov || "") : String(nv));
  const updated = [pick(u.monthYear, c[0]), pick(u.name, c[1]).trim() || c[1] || "", pick(u.location, c[2]), pick(u.logoUrl, c[3]), pick(u.url, c[4])];
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.tracked_events}!A${ri + 2}:E${ri + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [updated] } });
  return respond(200, { success: true });
}
async function deleteTrackedEvent(body) {
  if (!verifyAdminKey(body && body.adminKey, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const name = String((body && body.name) || "").trim();
  if (!name) return respond(400, { error: "name required" });
  const removed = await deleteRowsByKey(getSheets(), TABS.tracked_events, 1, new Set([name.toLowerCase()])); // col B = Name
  if (!removed) return respond(404, { error: "Event not found" });
  return respond(200, { success: true, removed });
}

// ── Settings tab single-key upsert (also used to store the Liga config JSON) ──
// Guarantee a "Settings" tab with a header at row 1, so row-2-onward key/value
// reads and writes always line up (an empty tab would otherwise put the first
// appended row at row 1, where the A2:B reader can never see it).
async function ensureSettingsTab(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: "sheets(properties(title))" });
  const has = (meta.data.sheets || []).some((s) => s.properties.title === "Settings");
  if (!has) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { requests: [{ addSheet: { properties: { title: "Settings" } } }] } }).catch(() => {});
  }
  const hr = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: "Settings!A1:B1" }).catch(() => ({ data: {} }));
  if (!(hr.data && hr.data.values && hr.data.values.length)) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: "Settings!A1:B1", valueInputOption: "RAW", requestBody: { values: [["key", "value"]] } });
  }
}
async function setSettingKey(sheets, key, value) {
  await ensureSettingsTab(sheets);
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: "Settings!A2:B" }).catch(() => ({ data: { values: [] } }));
  const rows = r.data.values || [];
  const i = rows.findIndex((x) => String(x[0] || "") === key);
  const sr = (i === -1) ? (rows.length + 2) : (i + 2); // explicit row — no append() table guessing
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `Settings!A${sr}:B${sr}`, valueInputOption: "RAW", requestBody: { values: [[key, value]] } });
}
async function readSettingKey(sheets, key) {
  try {
    const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: "Settings!A2:B" });
    const hit = (r.data.values || []).find((x) => String(x[0] || "") === key);
    return hit ? (hit[1] || "") : "";
  } catch (e) { return ""; }
}

// ── Liga config (single source of truth, mirrors /wave1/config.js defaults) ──
const LIGA_DEFAULT = {
  championship: {
    date: "2026-12-13", city: "Jakarta", prizePool: 30000000,
    prizes: [
      { tier: "T1", label: "Open", amount: 15000000, highlight: true },
      { tier: "T2", label: "Contender", amount: 10000000, highlight: false },
      { tier: "T3", label: "Rising", amount: 5000000, highlight: false },
    ],
  },
  series: {
    prizePool: 9000000, minEntered: 2,
    dates: [
      { iso: "2026-09-14", label: "14 Sep", name: "Series #1", venue: "The Field" },
      { iso: "2026-10-12", label: "12 Oct", name: "Series #2", venue: "The Field" },
      { iso: "2026-11-09", label: "9 Nov", name: "Series #3", venue: "The Field" },
    ],
  },
};
// Persisted in Supabase's public.app_settings (key='liga_config'). The Google
// Sheets path is emulated over Supabase via _supasheets, and that shim can't
// store arbitrary tabs — so config is written directly through supaRest, exactly
// like tier_boundaries / calibration_flags. When Supabase is off (pure Sheets),
// fall back to a dedicated Liga_Config tab cell.
const LIGA_TAB = "Liga_Config";
async function getLigaConfig() {
  let cfg = null;
  if (supaOn()) {
    try {
      const rows = await supaRest("GET", "app_settings?key=eq.liga_config&select=value&limit=1");
      const raw = rows && rows[0] && rows[0].value;
      if (raw) cfg = JSON.parse(raw);
    } catch (e) { console.error("[liga] read:", e.message); }
  } else {
    try {
      const r = await getSheets().spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${LIGA_TAB}!A1` });
      const raw = (r.data.values && r.data.values[0] && r.data.values[0][0]) || "";
      if (raw) cfg = JSON.parse(raw);
    } catch (e) {}
  }
  return respond(200, { config: cfg || LIGA_DEFAULT, source: cfg ? "custom" : "default" }, { "Cache-Control": "no-store" });
}
async function saveLigaConfig(body) {
  const cfg = body && body.config;
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return respond(400, { error: "config object required" });
  const json = JSON.stringify(cfg);
  if (supaOn()) {
    // Upsert on the primary key (key) — merge-duplicates makes POST an UPSERT.
    await supaRest("POST", "app_settings", [{ key: "liga_config", value: json, updated_at: new Date().toISOString() }], "resolution=merge-duplicates,return=minimal");
  } else {
    const sheets = getSheets();
    const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: "sheets(properties(title))" });
    if (!(meta.data.sheets || []).some((s) => s.properties.title === LIGA_TAB)) {
      await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { requests: [{ addSheet: { properties: { title: LIGA_TAB } } }] } });
    }
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${LIGA_TAB}!A1`, valueInputOption: "RAW", requestBody: { values: [[json]] } });
  }
  return respond(200, { success: true });
}

// ==============================================================
// PLAYRANK LIVE — shareable live standings for a ranked-match session
// ==============================================================
// Stored in Supabase public.live_sessions. `code` (short, shareable) is the read
// key exposed in the /live/<code> URL; `write_key` (long, unguessable) is returned
// only to the host on create and required for every update/finalize, so a viewer
// who knows the code cannot push fake standings. Falls back to an in-memory store
// when Supabase is off (dev only — not durable across cold starts).
const LIVE_MEM = {};
function liveGenCode() {
  // 6 chars, no ambiguous 0/o/1/l/i — easy to read off a screen.
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  let s = ""; for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}
function livePublicView(row) {
  // Never leak write_key to public readers.
  return {
    code: row.code, status: row.status || "live", venue: row.venue || "",
    data: row.data || {}, recap: row.recap || null, updatedAt: row.updated_at || row.updatedAt || null,
  };
}
async function liveRead(code) {
  if (!code) return null;
  if (supaOn()) {
    const rows = await supaRest("GET", `live_sessions?code=eq.${encodeURIComponent(code)}&limit=1`);
    return (rows && rows[0]) || null;
  }
  return LIVE_MEM[code] || null;
}
// Mark which players in a live snapshot have a claimed Trekkr profile, computed
// at READ time (not baked into the snapshot) so a claim made after the session
// ended is reflected on the shared /live page. A profile counts as claimed once
// its players row has a linked account (user_id) or a registered claim_email.
// Matched case-insensitively so a snapshot name that differs only in case from
// the stored profile still resolves.
async function liveEnrichClaims(data) {
  if (!data || !supaOn()) return data;
  // Nama yang perlu dicek: klasemen + semua nama di riwayat match (pemain yang
  // keluar di tengah sesi hanya ada di riwayat). Query hanya nama-nama ini —
  // daftar "semua profil yang sudah diklaim" sudah >1000 baris dan terpotong
  // oleh batas baris PostgREST, sehingga banyak pemain salah tampil "Claim".
  const names = new Set();
  (Array.isArray(data.players) ? data.players : []).forEach((p) => p && p.name && names.add(String(p.name).trim()));
  (Array.isArray(data.history) ? data.history : []).forEach((g) => [].concat(g.a || [], g.b || []).forEach((n) => n && names.add(String(n).trim())));
  const list = [...names].filter(Boolean).slice(0, 80);
  if (!list.length) return data;
  try {
    const inList = list.map((n) => `"${n.replace(/["\\]/g, "")}"`).join(",");
    const rows = await supaRest("GET", `players?name=in.(${encodeURIComponent(inList)})&select=name,user_id,claim_email&limit=200`) || [];
    const claimed = new Set(
      rows.filter((r) => r.user_id != null || String(r.claim_email || "").trim() !== "")
        .map((r) => String(r.name || "").trim().toLowerCase()).filter(Boolean));
    if (Array.isArray(data.players)) data.players = data.players.map((p) => ({ ...p, claimed: claimed.has(String(p.name || "").trim().toLowerCase()) }));
    data.claimedNames = [...claimed];
  } catch (e) { console.error("[live] claim enrich:", e.message); }
  return data;
}
async function liveGet(params) {
  const code = String((params && params.code) || "").trim().toLowerCase();
  if (!code) return respond(400, { error: "code required" });
  let row;
  try { row = await liveRead(code); } catch (e) { console.error("[live] read:", e.message); return respond(500, { error: "read failed" }); }
  if (!row) return respond(404, { error: "not found" });
  const view = livePublicView(row);
  view.data = await liveEnrichClaims(view.data);
  return respond(200, view, { "Cache-Control": "no-store" });
}
// Admin-only resume state (full match state minus credentials), kept beside the
// public snapshot so the host can continue the match from another device. Never
// part of livePublicView/liveVenue; only returned by the token-scoped "adopt".
function liveResumeBlob(r) {
  if (!r || typeof r !== "object" || !Array.isArray(r.rounds)) return undefined;
  const { token, liveKey, liveCode, username, ...rest } = r;
  return rest;
}
// One POST endpoint; `action` selects create / update / finalize.
async function livePost(body) {
  const b = body || {};
  const action = String(b.action || "").toLowerCase();
  const session = (b.session && typeof b.session === "object") ? b.session : {};
  const venue = String(session.venue || b.venue || "").slice(0, 120);
  const now = new Date().toISOString();

  if (action === "create") {
    let code = liveGenCode();
    const writeKey = crypto.randomBytes(18).toString("base64url");
    const row = { code, write_key: writeKey, status: "live", venue, data: session, recap: null, created_at: now, updated_at: now };
    const cres = liveResumeBlob(b.resume);
    if (cres) row.resume = cres;
    try {
      if (supaOn()) {
        // Retry once on the (astronomically unlikely) code collision.
        try { await supaRest("POST", "live_sessions", [row], "return=minimal"); }
        catch (e) { code = liveGenCode(); row.code = code; await supaRest("POST", "live_sessions", [row], "return=minimal"); }
      } else { LIVE_MEM[code] = row; }
    } catch (e) { console.error("[live] create:", e.message); return respond(500, { error: "create failed" }); }
    return respond(200, { ok: true, code, key: writeKey, url: `${appBaseUrl()}/live/${code}` }, { "Cache-Control": "no-store" });
  }

  // Admin cross-device close: authorize by login token scoped to the session's
  // venue (the write_key lives on the device that created it, not this one).
  if (action === "close") {
    const ccode = String(b.code || "").trim().toLowerCase();
    if (!ccode) return respond(400, { error: "code required" });
    let crow;
    try { crow = await liveRead(ccode); } catch (e) { return respond(500, { error: "read failed" }); }
    if (!crow) return respond(200, { ok: true });   // already gone — treat as success
    if (!adminCanVenue(decodeAdminToken(b.token), crow.venue)) return respond(403, { error: "not authorized for this venue" });
    try {
      if (supaOn()) await supaRest("DELETE", `live_sessions?code=eq.${encodeURIComponent(ccode)}`);
      else delete LIVE_MEM[ccode];
    } catch (e) { console.error("[live] close:", e.message); return respond(500, { error: "close failed" }); }
    return respond(200, { ok: true });
  }

  // Admin cross-device resume: same venue-token scope as "close". Hands the
  // stored resume state + write_key to the venue's own admin so the new device
  // can keep scoring and pushing the same live page.
  if (action === "adopt") {
    const acode = String(b.code || "").trim().toLowerCase();
    if (!acode) return respond(400, { error: "code required" });
    let arow;
    try { arow = await liveRead(acode); } catch (e) { return respond(500, { error: "read failed" }); }
    if (!arow) return respond(404, { error: "not found" });
    if (!adminCanVenue(decodeAdminToken(b.token), arow.venue)) return respond(403, { error: "not authorized for this venue" });
    if (arow.status !== "live") return respond(409, { error: "session already finished" });
    if (!arow.resume) return respond(409, { error: "no resume state" });
    return respond(200, { ok: true, code: arow.code, key: arow.write_key, resume: arow.resume }, { "Cache-Control": "no-store" });
  }

  // update / finalize both require code + matching write_key.
  const code = String(b.code || "").trim().toLowerCase();
  const key = String(b.key || "");
  if (!code || !key) return respond(400, { error: "code and key required" });
  let row;
  try { row = await liveRead(code); } catch (e) { return respond(500, { error: "read failed" }); }
  if (!row) return respond(404, { error: "not found" });
  if (row.write_key !== key) return respond(403, { error: "bad key" });

  // Quick Match co-host / pindah HP: pemegang write_key (link hand-over dari host)
  // mengambil cadangan state privat untuk melanjutkan skor di HP lain.
  if (action === "resume") {
    if (!row.resume) return respond(409, { error: row.status === "live" ? "No saved match state yet — enter a score first" : "This match has already finished" });
    return respond(200, { ok: true, code: row.code, venue: row.venue || "", status: row.status || "live", resume: row.resume }, { "Cache-Control": "no-store" });
  }

  if (action === "update") {
    const patch = { data: session, venue: venue || row.venue, status: "live", updated_at: now };
    const ures = liveResumeBlob(b.resume);
    if (ures) patch.resume = ures;
    try {
      if (supaOn()) await supaRest("PATCH", `live_sessions?code=eq.${encodeURIComponent(code)}`, patch);
      else Object.assign(LIVE_MEM[code], patch);
    } catch (e) { console.error("[live] update:", e.message); return respond(500, { error: "update failed" }); }
    return respond(200, { ok: true }, { "Cache-Control": "no-store" });
  }

  if (action === "delete") {
    try {
      if (supaOn()) await supaRest("DELETE", `live_sessions?code=eq.${encodeURIComponent(code)}`);
      else delete LIVE_MEM[code];
    } catch (e) { console.error("[live] delete:", e.message); return respond(500, { error: "delete failed" }); }
    return respond(200, { ok: true }, { "Cache-Control": "no-store" });
  }

  if (action === "finalize") {
    let recap = null;
    // AI recap is opt-in (LIVE_RECAP_AI=1) so live sessions cost zero Anthropic
    // tokens by default — the rule-based recap below is always available.
    if (process.env.LIVE_RECAP_AI === "1") {
      try { recap = await liveAiRecap(session); } catch (e) { console.error("[live] ai:", e.message); }
    }
    if (!recap) recap = liveRecapFallback(session);
    // Quick Match co-host: state akhir tetap disimpan supaya HP lain ikut melihat match selesai.
    const patch = { data: session, venue: venue || row.venue, status: "final", recap, resume: liveResumeBlob(b.resume) || null, updated_at: now };
    try {
      if (supaOn()) await supaRest("PATCH", `live_sessions?code=eq.${encodeURIComponent(code)}`, patch);
      else Object.assign(LIVE_MEM[code], patch);
    } catch (e) { console.error("[live] finalize:", e.message); return respond(500, { error: "finalize failed" }); }
    return respond(200, { ok: true, recap }, { "Cache-Control": "no-store" });
  }

  return respond(400, { error: "unknown action" });
}
// A short, playful-but-grounded one-liner for the final recap. Only ever fed
// facts already computed from the session — never invents names or numbers.
async function liveAiRecap(session) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const players = (session.players || []).slice().sort((a, b) => (b.w - a.w) || (b.pd - a.pd) || (b.elo - a.elo));
  if (!players.length) return null;
  const facts = {
    venue: session.venue || "", rounds: session.round || 0,
    players: players.map((p) => ({ name: p.short || p.name, w: p.w, l: p.l, eloChange: (p.elo - p.start), pointDiff: p.pd, streak: p.streak || 0 })),
  };
  const prompt = `You are a witty padel analyst for Trekkr. From these session FACTS, write a short recap.\nRULES: use ONLY names and numbers present in the facts — never invent players, scores, or stats. English, playful but sharp (ESPN-meets-group-chat). No hashtags.\nReply ONLY valid JSON, no other text:\n{"headline":"max 6 words, punchy","line":"1-2 sentence recap naming the winner and one storyline"}\n\nFACTS:\n${JSON.stringify(facts)}`;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-haiku-4-5-20251001", max_tokens: 400, messages: [{ role: "user", content: prompt }] }),
  });
  const j = await r.json();
  let txt = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim().replace(/```json|```/g, "").trim();
  const o = JSON.parse(txt);
  if (!o || !o.line) return null;
  return { headline: String(o.headline || "").slice(0, 60), line: String(o.line).slice(0, 280), ai: true };
}
// Rule-based session recap — punchy, but strictly from the computed facts (never
// invents names/numbers). Zero API cost; the default recap for every session.
function liveRecapFallback(session) {
  const players = (session.players || []).slice().sort((a, b) => (b.w - a.w) || (b.pd - a.pd) || (b.elo - a.elo));
  if (!players.length) return { headline: "That's a wrap", line: "Session complete.", ai: false };
  const nm = (p) => p.short || p.name;
  const top = players[0];
  const gain = (p) => (Number(p.elo) || 0) - (Number(p.start) || Number(p.elo) || 0);
  const climber = players.slice().sort((a, b) => gain(b) - gain(a))[0];
  const wall = players.slice().sort((a, b) => (Number(b.pd) || 0) - (Number(a.pd) || 0))[0];
  const streaker = players.slice().sort((a, b) => (Number(b.streak) || 0) - (Number(a.streak) || 0))[0];
  const rounds = Number(session.round || 0);

  // Headline: reflect how dominant the win was.
  let headline;
  if ((top.l || 0) === 0 && (top.w || 0) > 0) headline = `${nm(top)} runs the table`;
  else if (players.length >= 2 && (top.w === players[1].w)) headline = `${nm(top)} edges it`;
  else headline = `${nm(top)} takes the crown`;

  // Lead: the winner's record.
  let line = `${nm(top)} topped ${session.venue ? session.venue + " " : ""}at ${top.w}–${top.l}`;
  line += (gain(top) > 0) ? ` (+${gain(top)} ELO).` : ".";

  // One extra storyline — pick the most notable that isn't the winner.
  const bits = [];
  if (climber && climber !== top && gain(climber) > 0) bits.push(`${nm(climber)} climbed the most (+${gain(climber)} ELO)`);
  if (streaker && streaker !== top && (Number(streaker.streak) || 0) >= 3) bits.push(`${nm(streaker)} rode a ${streaker.streak}-win streak`);
  if (wall && wall !== top && (Number(wall.pd) || 0) > 0) bits.push(`${nm(wall)} owned the point diff (+${wall.pd})`);
  if (bits.length) line += ` ${bits[0]}.`;
  else if (rounds) line += ` ${rounds} rounds, every match counted toward ELO.`;

  return { headline, line, ai: false };
}

// Latest PlayRank Live session for a venue — powers the venue TV. `active` is true
// while it is live OR finished within the last 5 minutes (the celebration window),
// so the TV keeps the podium up before switching to the weekly/monthly rotation.
const LIVE_CELEBRATE_MS = 5 * 60 * 1000;
async function liveVenue(params) {
  const venue = String((params && params.venue) || "").trim();
  if (!venue) return respond(400, { error: "venue required" });
  let row = null;
  try {
    if (supaOn()) {
      const rows = await supaRest("GET", `live_sessions?venue=eq.${encodeURIComponent(venue)}&order=updated_at.desc&limit=1`);
      row = (rows && rows[0]) || null;
    } else {
      // in-memory fallback: newest matching venue
      const list = Object.values(LIVE_MEM).filter((r) => (r.venue || "") === venue)
        .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
      row = list[0] || null;
    }
  } catch (e) { console.error("[live] venue:", e.message); return respond(500, { error: "read failed" }); }
  if (!row) return respond(200, { active: false }, { "Cache-Control": "no-store" });
  const ageMs = Date.now() - new Date(row.updated_at || row.updatedAt || 0).getTime();
  // A "live" session that hasn't been touched for hours was abandoned (host closed
  // the browser and never came back) — don't let it haunt the TV forever.
  const STALE_MS = 3 * 60 * 60 * 1000;
  const isLive = row.status === "live" && ageMs < STALE_MS;
  const celebrating = row.status === "final" && ageMs < LIVE_CELEBRATE_MS;
  return respond(200, {
    active: isLive || celebrating,
    phase: isLive ? "live" : (celebrating ? "celebrate" : "idle"),
    status: row.status || "live",
    code: row.code,
    session: row.data || {},
    recap: row.recap || null,
    updatedAt: row.updated_at || row.updatedAt || null,
  }, { "Cache-Control": "no-store" });
}

// Decode the lightweight login token base64(username:role:venue:ts). Not signed
// (see CLAUDE.md) — used only to scope an admin action to their own venue.
function decodeAdminToken(t) {
  try {
    const parts = Buffer.from(String(t || ""), "base64").toString("utf8").split(":");
    if (parts.length < 2 || !parts[0]) return null;
    return { username: parts[0], role: parts[1] || "venue_admin", venue: parts[2] || "" };
  } catch (e) { return null; }
}
function adminCanVenue(tok, venue) {
  if (!tok) return false;
  if (tok.role === "superadmin") return true;
  return String(tok.venue || "").trim().toLowerCase() === String(venue || "").trim().toLowerCase();
}
// Admin cross-device: every running (live) session for a venue, so a host on
// another device can end a match they can't resume there. Token-scoped; never
// returns write_key. Includes just-finished sessions within the celebrate window.
async function liveVenueList(params) {
  const venue = String((params && params.venue) || "").trim();
  const tok = decodeAdminToken(params && params.token);
  if (!venue) return respond(400, { error: "venue required" });
  if (!adminCanVenue(tok, venue)) return respond(403, { error: "not authorized for this venue" });
  let rows = [];
  try {
    if (supaOn()) rows = await supaRest("GET", `live_sessions?venue=eq.${encodeURIComponent(venue)}&order=updated_at.desc&limit=20`) || [];
    else rows = Object.values(LIVE_MEM).filter((r) => (r.venue || "") === venue);
  } catch (e) { console.error("[live] list:", e.message); return respond(500, { error: "read failed" }); }
  const STALE_MS = 3 * 60 * 60 * 1000, now = Date.now();
  const sessions = rows.map((r) => {
    const ageMs = now - new Date(r.updated_at || r.updatedAt || 0).getTime();
    const d = r.data || {};
    return {
      code: r.code, status: r.status || "live", venue: r.venue || venue,
      players: (d.players || []).length, round: d.round || 0, courts: d.courts || 0,
      gender: d.gender || "", updatedAt: r.updated_at || r.updatedAt || null,
      stale: r.status === "live" && ageMs >= STALE_MS,
      resumable: r.status === "live" && !!r.resume,
    };
  }).filter((s) => s.status === "live" || (s.status === "final" && (now - new Date(s.updatedAt || 0).getTime()) < LIVE_CELEBRATE_MS));
  return respond(200, { venue, sessions }, { "Cache-Control": "no-store" });
}

// Standard tournament category → ELO cap (max eligible rating), aligned to Trekkr
// tiers. `null` = an open category with no cap; a category not listed here has no
// default (falls back to body.cap_elo). Organizers always override per player via
// cap_elo. Grace buffer keeps borderline-over-cap players as "review" not "reject".
const CATEGORY_ELO_CAP = {
  beginner: 1350, pemula: 1350,
  amateur: 1550, am: 1550, "am-d": 1550, d: 1550, rekreasional: 1550,
  intermediate: 1800, menengah: 1800, "am-c": 1800, c: 1800,
  advanced: 2100, mahir: 2100, "am-b": 2100, b: 2100,
  open: null, pro: null, elite: null, elit: null, "am-a": null, a: null,
};
const ELIG_CAP_BUFFER = 100;
function capForCategory(cat) {
  if (cat == null || String(cat).trim() === "") return undefined;
  const k = String(cat).toLowerCase().trim().replace(/[_/]+/g, "-").replace(/\s+/g, " ").replace(/\s*-\s*/g, "-");
  return (k in CATEGORY_ELO_CAP) ? CATEGORY_ELO_CAP[k] : undefined;
}

// ── ELIGIBILITY / ANTI-RINGER CHECK ─────────────────────────────────────────
// POST /api/eligibility
//   body: { players: [{name, category?, cap_elo?, ig?}], cap_elo? }  (or { names: [...] })
//   cap resolution per player: cap_elo (explicit) > category default > body.cap_elo
// Cross-references each entrant against Trekkr ratings (elo_log), tournament
// history & winner flags (players), and calibration flags, via the fuzzy-match
// RPC `eligibility_match`. Returns a per-player risk verdict for the organizer to
// review. It surfaces evidence and a traffic-light status — it never bans anyone.
// Read-only; no schema or ELO changes.
async function eligibilityCheck(body) {
  // Optional shared-secret gate: when ELIGIBILITY_API_KEY is set, callers (e.g.
  // turnamenpadel.com, server-to-server) must pass it as body.key. If the env var
  // is unset the endpoint stays open so it works out of the box in preview.
  const apiKey = process.env.ELIGIBILITY_API_KEY || "";
  if (apiKey && String((body && body.key) || "") !== apiKey) return respond(401, { error: "invalid or missing key" });
  const rawPlayers = Array.isArray(body && body.players) ? body.players
    : Array.isArray(body && body.names) ? body.names.map((n) => ({ name: n }))
    : [];
  const items = rawPlayers
    .map((p) => (typeof p === "string" ? { name: p } : (p || {})))
    .filter((p) => p && String(p.name || "").trim());
  if (!items.length) return respond(400, { error: "players[] or names[] required" });
  if (items.length > 400) return respond(400, { error: "max 400 players per request" });
  const defaultCap = Number(body && body.cap_elo) > 0 ? Number(body.cap_elo) : null;

  const names = [...new Set(items.map((p) => String(p.name).trim()))];
  let rows = [];
  try { rows = await supaRest("POST", "rpc/eligibility_match", { p_names: names }) || []; }
  catch (e) { console.error("[eligibility]", e.message); return respond(500, { error: "match failed" }); }

  const byInput = {};
  rows.forEach((r) => { byInput[normName(r.input)] = r; });

  const CONF = 0.85, MAYBE = 0.62, WEAK = 0.48;   // trigram thresholds
  const results = items.map((pin) => {
    const name = String(pin.name).trim();
    // cap precedence: explicit cap_elo → category default → body-level cap_elo.
    const catCap = capForCategory(pin.category);   // number | null(open) | undefined(unknown)
    const openCategory = catCap === null;           // explicit open → high ELO is expected
    let cap;
    if (Number(pin.cap_elo) > 0) cap = Number(pin.cap_elo);
    else cap = catCap === undefined ? defaultCap : catCap;
    const m = byInput[normName(name)];
    const reasons = [];
    let status = "green", score = 0, match = null;

    const sim = m ? Number(m.sim) || 0 : 0;
    const elo = m && m.elo != null ? Number(m.elo) : null;
    const winner = m && m.winner_at && m.winner_at !== "N/A" ? m.winner_at : null;
    const calib = m ? m.calibration || null : null;
    const tourneys = m ? m.tournaments || null : null;
    // A weak-similarity match is still worth surfacing when it carries a strong
    // ringer signal (very high rating, a real placement, or a calibration flag).
    const strongSignal = (elo != null && elo >= 1700) || !!winner || !!calib;

    if (m && m.trekkr_name && (sim >= MAYBE || (sim >= WEAK && strongSignal))) {
      const tier = elo != null ? getTierName(elo) : null;
      match = { trekkr_name: m.trekkr_name, similarity: Math.round(sim * 100) / 100,
        elo, tier, wins: m.wins, losses: m.losses, sessions: m.sessions,
        winner_at: winner, tournaments: tourneys, calibration: calib };

      const provisional = m.sessions != null && Number(m.sessions) < 5;
      if (sim >= CONF) {
        if (cap && elo != null && elo > cap) {
          if (provisional) { score += 30; reasons.push(`ELO ${elo} (${tier}) di atas batas ${cap}, tapi masih provisional (<5 sesi) — tinjau manual`); }
          else if (elo > cap + ELIG_CAP_BUFFER) { score += 60; reasons.push(`ELO ${elo} (${tier}) melebihi batas kategori ${cap} (${getTierName(cap)})`); }
          else { score += 30; reasons.push(`ELO ${elo} (${tier}) borderline di atas batas ${cap} — tinjau manual`); }
        }
        if (calib) { score += 30; reasons.push(`Flag kalibrasi: ${calib}`); }
        if (winner) { score += 25; reasons.push(`Riwayat juara/peringkat: ${winner}`); }
        if (!cap && !openCategory && elo != null && elo >= 1800) { score += 35; reasons.push(`ELO tinggi (${elo}, ${tier})`); }
        else if (!cap && !openCategory && elo != null && elo >= 1500) { score += 15; reasons.push(`ELO di atas rata-rata (${elo}, ${tier})`); }
        if (tourneys) { score += 10; reasons.push(`Pernah bermain turnamen: ${tourneys}`); }
        if (!reasons.length) reasons.push(`Terdaftar di Trekkr (${tier || "—"}) — tidak ada tanda bahaya`);
      } else if (sim >= MAYBE) {
        score = Math.max(score, 30);
        reasons.push(`Mungkin sama dengan "${m.trekkr_name}"${tier ? ` (${tier}${elo ? ", ELO " + elo : ""})` : ""}${winner ? ` — ${winner}` : ""} — verifikasi manual`);
      } else {
        // weak name match but a strong ringer signal → flag for manual verify
        score = Math.max(score, 35);
        reasons.push(`Kemungkinan cocok (keyakinan rendah) dengan "${m.trekkr_name}"${tier ? ` (${tier}${elo ? ", ELO " + elo : ""})` : ""}${winner ? ` — ${winner}` : ""} — level tinggi, WAJIB verifikasi manual`);
      }
    } else {
      reasons.push("Tidak ada rekam di Trekkr (tidak dapat dinilai otomatis)");
    }

    status = score >= 55 ? "red" : score > 0 ? "amber" : "green";
    return { name, category: pin.category || null, cap_applied: cap != null ? cap : null, ig: pin.ig || null, status, risk_score: score, reasons, match };
  });

  const summary = {
    total: results.length,
    red: results.filter((r) => r.status === "red").length,
    amber: results.filter((r) => r.status === "amber").length,
    green: results.filter((r) => r.status === "green").length,
    checked_against: "Trekkr ratings + tournament history + calibration flags",
  };
  return respond(200, { summary, results }, { "Cache-Control": "no-store" });
}

// Monthly awards for a venue TV: "Most Wins of the Month" and "Most Loyal Player
// of the Month" (loyalty = distinct days played this month). Split by gender so a
// Men's and Women's champion both get the spotlight. Aggregated from venue_matches.
const VENUE_MONTH_TZ = 7 * 60; // WIB (UTC+7): the month boundary players think in.
function monthKeyOf(dateStr) {
  const s = String(dateStr || "").trim();
  let m = s.match(/^(\d{4})-(\d{2})/);            // ISO 2026-09-01...
  if (m) return `${m[1]}-${m[2]}`;
  m = s.match(/^(\d{1,2})[/](\d{1,2})[/](\d{4})/); // id-ID d/m/yyyy
  if (m) return `${m[3]}-${String(m[2]).padStart(2, "0")}`;
  const d = new Date(s);
  if (!isNaN(d)) return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return "";
}
function currentMonthKey() {
  const d = new Date(Date.now() + VENUE_MONTH_TZ * 60000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function monthLabel(key) {
  const [y, mo] = String(key).split("-");
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${names[(parseInt(mo, 10) || 1) - 1]} ${y}`;
}
async function getVenueMonthly(venueName, params) {
  const monthKey = String((params && params.month) || "") || currentMonthKey();
  // Normalized rows: [week,date,p1t1,p2t1,p1t2,p2t2,s1,s2,g1,g2,g3,g4,source]
  let rows = [];
  if (supaOn()) {
    const sel = "week,date,p1_team1,p2_team1,p1_team2,p2_team2,score_t1,score_t2,p1_team1_gender,p2_team1_gender,p1_team2_gender,p2_team2_gender,source_url";
    // Newest first + capped: the current/recent months are always included even for
    // very active venues (PostgREST caps a page at 1000 rows).
    const data = await supaRest("GET", `venue_matches?venue=eq.${encodeURIComponent(venueName)}&select=${sel}&order=id.desc&limit=1000`).catch(() => []);
    rows = (data || []).map((r) => [r.week, r.date, r.p1_team1, r.p2_team1, r.p1_team2, r.p2_team2, r.score_t1, r.score_t2, r.p1_team1_gender, r.p2_team1_gender, r.p1_team2_gender, r.p2_team2_gender, r.source_url]);
  } else {
    const tab = venueTabName(venueName);
    const res = await getSheets().spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${tab}!${VENUE_READ_RANGE}` }).catch(() => ({ data: { values: [] } }));
    rows = res.data.values || [];
  }

  // Aggregate per month in one pass, then pick the target month. When the current
  // month has no matches yet (e.g. early in a new month) and no month was asked for,
  // fall back to the most recent month that has data so the TV never shows an empty award.
  const perMonth = {}; // monthKey -> { name -> {w,played,days:Set,gender} }
  const monthsSeen = new Set();
  rows.forEach((r) => {
    const mk = monthKeyOf(r[1]);
    if (!mk) return;
    const s1 = parseInt(r[6], 10), s2 = parseInt(r[7], 10);
    if (isNaN(s1) || isNaN(s2)) return;                 // skip non-score/junk rows
    const t1 = [r[2], r[3]].filter(Boolean), t2 = [r[4], r[5]].filter(Boolean);
    if (!t1.length || !t2.length) return;
    monthsSeen.add(mk);
    const bucket = perMonth[mk] || (perMonth[mk] = {});
    const [g1, g2, g3, g4] = venueRowGenders(r);
    const slotGender = { [r[2]]: g1, [r[3]]: g2, [r[4]]: g3, [r[5]]: g4 };
    const day = String(r[1]).slice(0, 10);
    [...t1, ...t2].forEach((p) => {
      if (!bucket[p]) bucket[p] = { w: 0, played: 0, days: new Set(), gender: "" };
      if (!bucket[p].gender) bucket[p].gender = toGender(slotGender[p], "");
      bucket[p].played++; bucket[p].days.add(day);
    });
    if (s1 > s2) t1.forEach((p) => bucket[p].w++);
    else if (s2 > s1) t2.forEach((p) => bucket[p].w++);
  });
  let targetMonth = monthKey;
  if (!(params && params.month) && !perMonth[targetMonth]) {
    const latest = [...monthsSeen].sort().reverse()[0];
    if (latest) targetMonth = latest;
  }
  const stats = perMonth[targetMonth] || {};

  // Join the Players tab for photos / display names / gender fallback.
  const info = {};
  if (supaOn()) {
    const pl = await supaRest("GET", "players?select=name,display_name,gender,photo_url,verified,region").catch(() => []);
    (pl || []).forEach((p) => { if (p.name) info[normName(p.name)] = { displayName: p.display_name || p.name, gender: toGender(p.gender, ""), photoUrl: ibbHostFix(p.photo_url || ""), verified: p.verified === true || p.verified === "TRUE", region: p.region || "" }; });
  } else {
    const pRes = await getSheets().spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` }).catch(() => ({ data: { values: [] } }));
    (pRes.data.values || []).forEach((r) => { if (r[0]) info[normName(r[0])] = { displayName: r[3] || r[0], gender: toGender(r[4], ""), photoUrl: ibbHostFix(r[6] || ""), verified: r[2] === "TRUE", region: r[5] || "" }; });
  }

  const all = Object.keys(stats).map((name) => {
    const gi = info[normName(name)] || {};
    return {
      name, displayName: gi.displayName || name,
      gender: stats[name].gender || gi.gender || "M",
      wins: stats[name].w, played: stats[name].played, days: stats[name].days.size,
      photoUrl: gi.photoUrl || "", verified: !!gi.verified, region: gi.region || "",
    };
  });
  const byGender = (g) => all.filter((p) => p.gender === g);
  const topWins = (arr) => arr.slice().sort((a, b) => b.wins - a.wins || b.days - a.days || b.played - a.played).slice(0, 5);
  const topLoyal = (arr) => arr.slice().sort((a, b) => b.days - a.days || b.played - a.played || b.wins - a.wins).slice(0, 5);

  return respond(200, {
    venue: venueName, month: targetMonth, monthLabel: monthLabel(targetMonth),
    wins: { M: topWins(byGender("M")), F: topWins(byGender("F")) },
    loyal: { M: topLoyal(byGender("M")), F: topLoyal(byGender("F")) },
  }, { "Cache-Control": "no-store" });
}

// ── Schedule admin: list-all / upsert / delete ──
async function getScheduleAll() {
  const sheets = getSheets();
  await ensureScheduleTab(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.schedule}!A2:W` }).catch(() => ({ data: { values: [] } }));
  const schedule = (res.data.values || []).filter((r) => (r[0] || "").trim()).map((r) => {
    const o = {}; SCHEDULE_HEADER.forEach((h, i) => { o[h] = r[i] || ""; }); return o;
  });
  return respond(200, { schedule }, { "Cache-Control": "no-store" });
}
async function saveScheduleRow(body) {
  const b = body || {};
  // Token-scoped: a venue admin may only write sessions for their own venue;
  // superadmin may write any. (Schedule writes used to be unauthenticated.)
  const tok = decodeAdminToken(b.token);
  if (!tok) return respond(401, { error: "Login required" });
  const sheets = getSheets();
  await ensureScheduleTab(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.schedule}!A2:W` }).catch(() => ({ data: { values: [] } }));
  const rows = res.data.values || [];
  const id = String(b.id || "").trim();
  const existingRi = id ? rows.findIndex((r) => String(r[0] || "").trim() === id) : -1;
  const existing = existingRi >= 0 ? rows[existingRi] : null;

  // Resolve the target venue with scoping.
  let venue;
  if (existing) {
    const exVenue = existing[2] || "";
    if (!adminCanVenue(tok, exVenue)) return respond(403, { error: "Not authorized for this venue" });
    venue = (tok.role === "superadmin" && b.venue) ? b.venue : exVenue;
  } else {
    venue = (tok.role === "superadmin") ? String(b.venue || "").trim() : String(tok.venue || "").trim();
    if (!venue) return respond(400, { error: "venue required" });
    if (!adminCanVenue(tok, venue)) return respond(403, { error: "Not authorized for this venue" });
  }
  // Preserve level/gender (cols O/P) on edit when the caller doesn't send them,
  // so an editor that predates these fields (superadmin) can't wipe them.
  const level = b.level != null ? b.level : (existing ? (existing[14] || "") : "");
  const gender = b.gender != null ? b.gender : (existing ? (existing[15] || "") : "");

  const rowVals = [
    id || ("SCH_" + Date.now()), String(b.type || "RANKPLAY").toUpperCase(), venue, b.area || "", b.date || "",
    b.startTime || "", b.endTime || "", b.courts || "", b.capacity || "", b.booked || "", b.pricePerPlayer || "",
    (b.status || "OPEN").toUpperCase(), b.whatsappUrl || "", b.note || "",
    level, gender,
    b.prizePool != null ? b.prizePool : (existing ? (existing[16] || "") : ""),
    b.freebies != null ? b.freebies : (existing ? (existing[17] || "") : ""),
    b.gameName != null ? b.gameName : (existing ? (existing[18] || "") : ""),
    b.courtName != null ? b.courtName : (existing ? (existing[19] || "") : ""),
    b.mapsUrl != null ? b.mapsUrl : (existing ? (existing[20] || "") : ""),
    b.address != null ? b.address : (existing ? (existing[21] || "") : ""),
    b.division != null ? String(b.division).toUpperCase() : (existing ? (existing[22] || "") : ""),
  ];
  if (existing) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.schedule}!A${existingRi + 2}:W${existingRi + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [rowVals] } });
    return respond(200, { success: true, id });
  }
  await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.schedule}!A:W`, valueInputOption: "USER_ENTERED", requestBody: { values: [rowVals] } });
  return respond(200, { success: true, id: rowVals[0] });
}
async function deleteScheduleRow(body) {
  const b = body || {};
  // Hapus wajib kunci admin bertanda tangan; venue diambil dari kunci itu.
  const tok = verifyAdminKey(b.adminKey);
  if (!tok) return respond(401, ADMIN_KEY_DENIED);
  const id = String(b.id || "").trim();
  if (!id) return respond(400, { error: "id required" });
  // Verify the row belongs to a venue this admin controls before deleting.
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.schedule}!A2:U` }).catch(() => ({ data: { values: [] } }));
  const row = (res.data.values || []).find((r) => String(r[0] || "").trim() === id);
  if (!row) return respond(404, { error: "Schedule row not found" });
  if (!adminCanVenue(tok, row[2] || "")) return respond(403, { error: "Not authorized for this venue" });
  const removed = await deleteRowsByKey(sheets, TABS.schedule, 0, new Set([id.toLowerCase()]));
  if (!removed) return respond(404, { error: "Schedule row not found" });
  return respond(200, { success: true, removed });
}

// ── Venue display flags (featured / order / hidden) for the /venues directory ──
async function setVenueDisplay(body) {
  const b = body || {};
  const name = String(b.name || "").trim();
  if (!name) return respond(400, { error: "name required" });
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!A2:L` });
  const rows = res.data.values || [];
  const ri = rows.findIndex((r) => String(r[0] || "").toLowerCase() === name.toLowerCase());
  if (ri < 0) return respond(404, { error: "Venue not found" });
  const c = rows[ri], sr = ri + 2;
  const featured = b.featured != null ? (b.featured ? "TRUE" : "FALSE") : (c[9] || "");
  const order = b.sortOrder != null ? String(b.sortOrder) : (c[10] || "");
  const hidden = b.hidden != null ? (b.hidden ? "TRUE" : "FALSE") : (c[11] || "");
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.venues}!J${sr}:L${sr}`, valueInputOption: "RAW", requestBody: { values: [[featured, order, hidden]] } });
  return respond(200, { success: true });
}

// ── "TOURNEY & LEAGUE" GET LISTED — organizer lead capture (public form) ──
// Menulis ke tab Tournament_Leads yang bootstrap sendiri (mirip Venue_Leads).
const TOURNAMENT_LEADS_HEADER = ["Lead_ID", "Timestamp", "Tournament_Name", "Location", "PIC_Name", "Phone", "Email", "Message", "Status"];
async function ensureTournamentLeadsTab(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const existing = (meta.data.sheets || []).map((s) => s.properties.title);
  if (existing.includes(TABS.tournament_leads)) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: TABS.tournament_leads } } }] },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.tournament_leads}!A1`, valueInputOption: "RAW",
    requestBody: { values: [TOURNAMENT_LEADS_HEADER] },
  });
}
async function submitTournamentLead(body) {
  const name = String((body && body.name) || "").trim();
  const location = String((body && body.location) || "").trim();
  const picName = String((body && body.picName) || "").trim();
  const phone = String((body && body.phone) || "").trim();
  const email = String((body && body.email) || "").trim();
  const message = String((body && body.message) || "").trim();
  if (!name || !location || !picName || !phone || !email) {
    return respond(400, { error: "Please fill in all required fields." });
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return respond(400, { error: "Please enter a valid email address." });
  if (!/[0-9]{6,}/.test(phone.replace(/[^0-9]/g, ""))) return respond(400, { error: "Please enter a valid phone number." });

  const sheets = getSheets();
  await ensureTournamentLeadsTab(sheets);
  const leadId = "TLEAD_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  const now = new Date().toISOString();
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${TABS.tournament_leads}!A:I`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[leadId, now, name, location, picName, phone, email, message, "NEW"]] },
  });
  return respond(200, { success: true, leadId });
}

// ── Superadmin: leads inbox readers (newest first) ──
async function listVenueLeads() {
  const sheets = getSheets();
  await ensureVenueLeadsTab(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.venue_leads}!A2:H` }).catch(() => ({ data: { values: [] } }));
  const leads = (res.data.values || [])
    .filter((r) => String(r[0] || "").trim())
    .map((r) => ({ id: r[0] || "", timestamp: r[1] || "", picName: r[2] || "", venue: r[3] || "", region: r[4] || "", whatsapp: r[5] || "", email: r[6] || "", status: r[7] || "NEW" }))
    .reverse();
  return respond(200, { leads }, { "Cache-Control": "no-store" });
}

// ==============================================================
// VENUE ONBOARDING FLOW (lead → approve → set info + password → login)
// Stored directly in Supabase (venue_leads / venues / admins) via supaRest.
// ==============================================================
const VENUE_ONBOARD_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days
const VENUE_RESET_TTL = 60 * 60 * 1000;            // 60 minutes
async function adminByUsername(u) {
  const rows = await supaRest("GET", `admins?username=ilike.${encodeURIComponent(String(u).trim())}&limit=1`);
  return (rows && rows[0]) || null;
}
// Password reset: find the account by its login email OR its email column, so
// accounts whose username isn't an email (e.g. "Superadmin") can reset too.
async function adminByEmail(email) {
  const e = String(email || "").trim();
  if (!e || /[,()]/.test(e)) return null;
  const q = encodeURIComponent(e);
  const rows = await supaRest("GET", `admins?or=(username.ilike.${q},email.ilike.${q})&limit=1`);
  return (rows && rows[0]) || null;
}
// Approve a venue lead: create/prime the venue + a pending venue-admin account,
// then email a one-time onboarding link (set info + password).
async function approveVenueLead(body) {
  if (!supaOn()) return respond(501, { error: "Onboarding requires Supabase backend" });
  const leadId = String((body && body.leadId) || "").trim();
  if (!leadId) return respond(400, { error: "leadId required" });
  const leads = await supaRest("GET", `venue_leads?lead_id=eq.${encodeURIComponent(leadId)}&limit=1`);
  const lead = leads && leads[0];
  if (!lead) return respond(404, { error: "Lead not found" });
  const email = normEmail(lead.email);
  const venue = String(lead.venue_community || "").trim();
  const region = String(lead.region || "").trim();
  const pic = String(lead.pic_name || "").trim();
  if (!validEmail(email)) return respond(400, { error: "Lead has no valid email" });
  if (!venue) return respond(400, { error: "Lead has no venue name" });

  // 1) Ensure the venue exists so the onboarding form has a row to fill.
  try {
    const ex = await supaRest("GET", `venues?name=eq.${encodeURIComponent(venue)}&select=name&limit=1`);
    if (!ex || !ex.length) await supaRest("POST", "venues", [{ name: venue, region, created_at: new Date().toISOString() }], "return=minimal");
  } catch (e) { console.error("[venue] ensure:", e.message); }

  // 2) Create/prime the pending admin with a one-time onboarding token.
  const token = makeToken();
  const patch = {
    username: email, email, venue, role: "venue_admin", status: "pending", pic_name: pic,
    token_hash: hashToken(token), token_exp: Date.now() + VENUE_ONBOARD_TTL, token_kind: "onboard",
  };
  try {
    const existing = await adminByUsername(email);
    if (existing) await supaRest("PATCH", `admins?username=ilike.${encodeURIComponent(email)}`, patch);
    else await supaRest("POST", "admins", [Object.assign({ password: "", created_at: new Date().toISOString() }, patch)], "return=minimal");
  } catch (e) { console.error("[venue] admin upsert:", e.message); return respond(500, { error: "Could not create admin" }); }

  // 3) Mark the lead approved.
  try { await supaRest("PATCH", `venue_leads?lead_id=eq.${encodeURIComponent(leadId)}`, { status: "approved" }); } catch (e) {}

  // 4) Email the onboarding link (best-effort — approval still succeeds if email fails).
  const link = `${appBaseUrl()}/venue-onboard?token=${token}&e=${encodeURIComponent(email)}`;
  let emailSent = false;
  try { await sendBrevoEmail(email, `Set up ${venue} on Trekkr 🎾`, tplVenueOnboard(venue, pic, link)); emailSent = true; }
  catch (e) { console.error("[venue] onboard email:", e.message); }
  // Always return the link + WhatsApp so the host can share it manually if email fails.
  return respond(200, { success: true, email, venue, emailSent, onboardUrl: link, whatsapp: String(lead.whatsapp || "") });
}
async function rejectVenueLead(body) {
  if (!supaOn()) return respond(501, { error: "Requires Supabase backend" });
  const leadId = String((body && body.leadId) || "").trim();
  if (!leadId) return respond(400, { error: "leadId required" });
  try { await supaRest("PATCH", `venue_leads?lead_id=eq.${encodeURIComponent(leadId)}`, { status: "rejected" }); }
  catch (e) { return respond(500, { error: "Could not update lead" }); }
  return respond(200, { success: true });
}
// Verify a token of a given kind against an admin row; returns the admin or null.
async function verifyAdminToken(email, token, kind) {
  const a = await adminByEmail(email);
  if (!a || a.token_kind !== kind || !a.token_hash) return null;
  if (a.token_hash !== hashToken(token)) return null;
  if (!a.token_exp || Date.now() > Number(a.token_exp)) return null;
  return a;
}
async function venueOnboardVerify(params) {
  if (!supaOn()) return respond(501, { error: "Requires Supabase backend" });
  const email = normEmail(params && (params.e || params.email));
  const token = String((params && params.token) || "");
  const a = await verifyAdminToken(email, token, "onboard").catch(() => null);
  if (!a) return respond(400, { error: "This link is invalid or has expired. Ask the Trekkr team to resend it." });
  let info = {};
  try {
    const vs = await supaRest("GET", `venues?name=eq.${encodeURIComponent(a.venue)}&limit=1`);
    const v = (vs && vs[0]) || {};
    info = { name: a.venue, region: v.region || "", location: v.location || "", schedule: v.schedule || "", prizePool: v.prize_pool || "", reclubUrl: v.contact || "", logoUrl: v.logo_url || "" };
  } catch (e) {}
  return respond(200, { ok: true, email, venue: a.venue, pic: a.pic_name || "", info }, { "Cache-Control": "no-store" });
}
async function venueOnboardSubmit(body) {
  if (!supaOn()) return respond(501, { error: "Requires Supabase backend" });
  const b = body || {};
  const email = normEmail(b.email);
  const token = String(b.token || "");
  const password = String(b.password || "");
  if (password.length < 6) return respond(400, { error: "Password minimal 6 karakter" });
  const a = await verifyAdminToken(email, token, "onboard").catch(() => null);
  if (!a) return respond(400, { error: "This link is invalid or has expired." });
  const info = (b.info && typeof b.info === "object") ? b.info : {};
  // Save venue info (only fields the form owns).
  const vpatch = {};
  if (info.schedule != null) vpatch.schedule = String(info.schedule).slice(0, 500);
  if (info.location != null) vpatch.location = String(info.location).slice(0, 200);
  if (info.region != null) vpatch.region = String(info.region).slice(0, 120);
  if (info.prizePool != null) vpatch.prize_pool = String(info.prizePool).slice(0, 120);
  if (info.reclubUrl != null) vpatch.contact = String(info.reclubUrl).slice(0, 400);
  if (info.logoUrl != null && String(info.logoUrl).trim()) vpatch.logo_url = String(info.logoUrl).slice(0, 600);
  try { if (Object.keys(vpatch).length) await supaRest("PATCH", `venues?name=eq.${encodeURIComponent(a.venue)}`, vpatch); }
  catch (e) { console.error("[venue] info save:", e.message); }
  // Activate the account with the chosen password; clear the token.
  try {
    await supaRest("PATCH", `admins?username=ilike.${encodeURIComponent(email)}`,
      { password: pwStore(password), status: "active", token_hash: null, token_exp: null, token_kind: null });
  } catch (e) { console.error("[venue] activate:", e.message); return respond(500, { error: "Could not set password" }); }
  const loginUrl = "https://admin.trekkr.online";
  try { await sendBrevoEmail(email, `🎉 ${a.venue} is live on Trekkr`, tplVenueCongrats(a.venue, loginUrl)); } catch (e) { console.error("[venue] congrats email:", e.message); }
  return respond(200, { success: true, venue: a.venue, loginUrl });
}
async function venueForgot(body) {
  if (!supaOn()) return respond(200, { success: true }); // never leak; no-op off-Supabase
  const email = normEmail(body && body.email);
  if (!validEmail(email)) return respond(200, { success: true });
  try {
    const a = await adminByEmail(email);
    if (a && String(a.status) !== "pending") {
      const token = makeToken();
      await supaRest("PATCH", `admins?id=eq.${encodeURIComponent(a.id)}`,
        { token_hash: hashToken(token), token_exp: Date.now() + VENUE_RESET_TTL, token_kind: "reset" });
      const link = `${appBaseUrl()}/venue-reset?token=${token}&e=${encodeURIComponent(email)}`;
      const who = a.role === "superadmin" ? `Superadmin (${a.username})` : a.venue;
      try { await sendBrevoEmail(email, `Reset your Trekkr admin password`, tplVenueReset(who, link)); } catch (e) { console.error("[venue] reset email:", e.message); }
    }
  } catch (e) { console.error("[venue] forgot:", e.message); }
  return respond(200, { success: true }); // always ok — don't reveal whether the email exists
}
async function venueResetVerify(params) {
  if (!supaOn()) return respond(501, { error: "Requires Supabase backend" });
  const email = normEmail(params && (params.e || params.email));
  const a = await verifyAdminToken(email, String((params && params.token) || ""), "reset").catch(() => null);
  if (!a) return respond(400, { error: "This reset link is invalid or has expired." });
  return respond(200, { ok: true, email, venue: a.venue }, { "Cache-Control": "no-store" });
}
async function venueResetSubmit(body) {
  if (!supaOn()) return respond(501, { error: "Requires Supabase backend" });
  const b = body || {};
  const email = normEmail(b.email), password = String(b.password || "");
  if (password.length < 6) return respond(400, { error: "Password minimal 6 karakter" });
  const a = await verifyAdminToken(email, String(b.token || ""), "reset").catch(() => null);
  if (!a) return respond(400, { error: "This reset link is invalid or has expired." });
  try {
    await supaRest("PATCH", `admins?id=eq.${encodeURIComponent(a.id)}`,
      { password: pwStore(password), status: "active", token_hash: null, token_exp: null, token_kind: null });
  } catch (e) { return respond(500, { error: "Could not reset password" }); }
  return respond(200, { success: true });
}
async function venueChangePassword(body) {
  if (!supaOn()) return respond(501, { error: "Requires Supabase backend" });
  const b = body || {};
  const tok = decodeAdminToken(b.token);
  if (!tok || !tok.username) return respond(401, { error: "Not signed in" });
  const newPassword = String(b.newPassword || "");
  if (newPassword.length < 6) return respond(400, { error: "Password baru minimal 6 karakter" });
  const a = await adminByUsername(tok.username);
  if (!a) return respond(404, { error: "Account not found" });
  if (!pwVerify(String(b.currentPassword || ""), a.password)) return respond(403, { error: "Password saat ini salah" });
  try { await supaRest("PATCH", `admins?username=ilike.${encodeURIComponent(tok.username)}`, { password: pwStore(newPassword) }); }
  catch (e) { return respond(500, { error: "Could not change password" }); }
  return respond(200, { success: true });
}

async function listTournamentLeads() {
  const sheets = getSheets();
  await ensureTournamentLeadsTab(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.tournament_leads}!A2:I` }).catch(() => ({ data: { values: [] } }));
  const leads = (res.data.values || [])
    .filter((r) => String(r[0] || "").trim())
    .map((r) => ({ id: r[0] || "", timestamp: r[1] || "", name: r[2] || "", location: r[3] || "", picName: r[4] || "", phone: r[5] || "", email: r[6] || "", message: r[7] || "", status: r[8] || "NEW" }))
    .reverse();
  return respond(200, { leads }, { "Cache-Control": "no-store" });
}

// ── Superadmin: delete rows (players / venues / admins) ──
// Delete whole sheet rows whose key column value is in keysLower. Returns count.
async function deleteRowsByKey(sheets, tabTitle, keyCol, keysLower) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: "sheets(properties(sheetId,title))" });
  const sh = (meta.data.sheets || []).find((s) => s.properties.title === tabTitle);
  if (!sh) return 0;
  const sheetId = sh.properties.sheetId;
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${tabTitle}!A2:Z` }).catch(() => ({ data: { values: [] } }));
  const rows = res.data.values || [];
  const del = [];
  rows.forEach((r, i) => { if (keysLower.has(String(r[keyCol] || "").trim().toLowerCase())) del.push(i + 1); }); // api row index = i+1 (row 2 == index 1)
  if (!del.length) return 0;
  del.sort((a, b) => b - a);
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: del.map((idx) => ({ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: idx, endIndex: idx + 1 } } })) },
  });
  return del.length;
}
// Remove a player entirely: their Players row + their ELO_Log rows (col B = name).
// Use MERGE (dedup) instead when the goal is to fold a duplicate into a real player.
async function deletePlayer(body) {
  if (!verifyAdminKey(body && body.adminKey, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const name = String((body && body.name) || "").trim();
  if (!name) return respond(400, { error: "name required" });
  const sheets = getSheets();
  const key = new Set([name.toLowerCase()]);
  const playersRemoved = await deleteRowsByKey(sheets, TABS.players, 0, key);
  if (!playersRemoved) return respond(404, { error: "Player not found" });
  let eloRemoved = 0;
  try { eloRemoved = await deleteRowsByKey(sheets, TABS.elo_log, 1, key); } catch (e) { console.error("deletePlayer elo:", e.message); }
  return respond(200, { success: true, playersRemoved, eloRemoved });
}
async function deleteVenue(body) {
  if (!verifyAdminKey(body && body.adminKey, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const name = String((body && body.name) || "").trim();
  if (!name) return respond(400, { error: "name required" });
  const removed = await deleteRowsByKey(getSheets(), TABS.venues, 0, new Set([name.toLowerCase()]));
  if (!removed) return respond(404, { error: "Venue not found" });
  return respond(200, { success: true, removed });
}
async function deleteAdmin(body) {
  if (!verifyAdminKey(body && body.adminKey, ["superadmin"])) return respond(401, ADMIN_KEY_DENIED);
  const username = String((body && body.username) || "").trim();
  if (!username) return respond(400, { error: "username required" });
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.admins}!A2:E` }).catch(() => ({ data: { values: [] } }));
  const rows = res.data.values || [];
  const target = rows.find((r) => String(r[0] || "").trim().toLowerCase() === username.toLowerCase());
  if (!target) return respond(404, { error: "Admin not found" });
  // Guard: never delete the last remaining superadmin (lock-out protection).
  if (String(target[2] || "").toLowerCase() === "superadmin") {
    const supers = rows.filter((r) => String(r[2] || "").toLowerCase() === "superadmin");
    if (supers.length <= 1) return respond(400, { error: "Cannot delete the last superadmin." });
  }
  const removed = await deleteRowsByKey(sheets, TABS.admins, 0, new Set([username.toLowerCase()]));
  return respond(200, { success: true, removed });
}

// ── COMPETITIONS registry (standalone Tournament / League result pages) ──
// Maps a friendly slug -> engine Event_ID. Self-bootstrapping tab.
// Columns: Slug | Type | Event_ID | Name | Location | Logo_URL | Status
const COMPETITIONS_HEADER = ["Slug", "Type", "Source_Venue", "Name", "Location", "Logo_URL", "Status", "Date"];
async function ensureCompetitionsTab(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const existing = (meta.data.sheets || []).map((s) => s.properties.title);
  if (existing.includes(TABS.competitions)) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: TABS.competitions } } }] },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${TABS.competitions}!A1`, valueInputOption: "RAW",
    requestBody: { values: [COMPETITIONS_HEADER] },
  });
}
async function resolveCompetition(sheets, slug) {
  await ensureCompetitionsTab(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.competitions}!A2:G` });
  const rows = res.data.values || [];
  const s = String(slug || "").trim().toLowerCase();
  const r = rows.find((x) => String(x[0] || "").trim().toLowerCase() === s);
  if (!r) return null;
  const name = r[3] || "";
  const colC = (r[2] || "").toString().trim();
  // Column C holds EITHER an engine Event_ID (bracket-aware, when it looks like
  // "EV..."/"EVT...") OR a venue-tab source name. Event wins when present.
  // Several events can share one page (e.g. a series split into one event per
  // category): list their IDs comma-separated in column C.
  const eventIds = colC.split(/[\s,]+/).filter((x) => /^EVT?_/i.test(x));
  const eventId = eventIds[0] || "";
  return {
    slug: r[0] || "", type: (r[1] || "tournament").toString().trim().toLowerCase(),
    eventId, eventIds, source: eventId ? name : (colC || name),
    name, location: r[4] || "",
    logoUrl: (r[5] || "").toString().trim(), status: (r[6] || "").toString().trim().toLowerCase(),
  };
}

// Tournament & League results read from the competition's own VENUE tab
// (Venue_<name>): once ELO is finalised, engine matches are migrated there.
function compSlug(name) { return String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, ""); }
async function loadVenueForCompetition(sheets, sourceName) {
  const tab = venueTabName(sourceName);
  const [vRes, eRes, pRes] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${tab}!${VENUE_READ_RANGE}` }).catch(() => ({ data: { values: [] } })),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` }).catch(() => ({ data: { values: [] } })),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` }).catch(() => ({ data: { values: [] } })),
  ]);
  const rows = (vRes.data.values || []).filter((r) => r && r.some((c) => String(c == null ? "" : c).trim() !== ""));
  const latestElo = {};
  (eRes.data.values || []).forEach((r) => { if (r[1]) latestElo[normName(r[1])] = parseInt(r[2]) || 1350; });
  // Resolve any recorded name — the canonical Name (col A) OR the Display_Name
  // alias (col D) — back to the canonical Name. trekkr.online always shows the
  // Name column; Display_Name is only used on turnamenpadel.com.
  const info = {};
  (pRes.data.values || []).forEach((r) => {
    if (!r[0]) return;
    const rec = { name: r[0], photo: ibbHostFix(r[6] || "") };
    info[normName(r[0])] = rec;
    const alias = normName(r[3]);
    if (alias && !info[alias]) info[alias] = rec; // never let an alias overwrite a real Name
  });
  const pinfo = (nm) => {
    const gi = info[normName(nm)];
    const canonical = (gi && gi.name) || nm;
    return { name: canonical, display: canonical, slug: compSlug(canonical), photo: (gi && gi.photo) || "", elo: latestElo[normName(canonical)] || latestElo[normName(nm)] || 1350 };
  };
  return { rows, pinfo };
}
function validScore(v) { return v !== "" && v !== null && v !== undefined && !isNaN(Number(v)); }
function playerStatsFromRows(rows) {
  const st = {};
  const ensure = (p) => { if (!st[p]) st[p] = { name: p, w: 0, l: 0, pd: 0, played: 0 }; return st[p]; };
  rows.forEach((r) => {
    const t1 = [r[2], r[3]].filter(Boolean), t2 = [r[4], r[5]].filter(Boolean);
    if (!t1.length || !t2.length || !validScore(r[6]) || !validScore(r[7])) return;
    const s1 = Number(r[6]), s2 = Number(r[7]);
    [...t1, ...t2].forEach(ensure);
    t1.forEach((p) => { st[p].pd += (s1 - s2); st[p].played++; });
    t2.forEach((p) => { st[p].pd += (s2 - s1); st[p].played++; });
    if (s1 > s2) { t1.forEach((p) => st[p].w++); t2.forEach((p) => st[p].l++); }
    else if (s2 > s1) { t2.forEach((p) => st[p].w++); t1.forEach((p) => st[p].l++); }
  });
  return st;
}
function pairStatsFromRows(rows) {
  const pairs = {};
  rows.forEach((r) => {
    const t1 = [r[2], r[3]].filter(Boolean), t2 = [r[4], r[5]].filter(Boolean);
    if (!t1.length || !t2.length || !validScore(r[6]) || !validScore(r[7])) return;
    const s1 = Number(r[6]), s2 = Number(r[7]);
    [[t1, s1, s2], [t2, s2, s1]].forEach((tuple) => {
      const team = tuple[0], sf = tuple[1], sa = tuple[2];
      const k = team.slice().sort().join(" + ");
      if (!pairs[k]) pairs[k] = { players: team.slice(), w: 0, l: 0, pd: 0, played: 0 };
      pairs[k].pd += (sf - sa); pairs[k].played++;
      if (sf > sa) pairs[k].w++; else if (sa > sf) pairs[k].l++;
    });
  });
  return pairs;
}

async function listCompetitions() {
  const sheets = getSheets();
  await ensureCompetitionsTab(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.competitions}!A2:H` }).catch(() => ({ data: { values: [] } }));
  // Event date (col H, YYYY-MM-DD). Blank -> fall back to the creation time
  // embedded in an engine Event_ID in col C ("EV_<ms>_...") so it still sorts.
  const compDate = (r) => {
    const d = (r[7] || "").toString().trim();
    if (d) return d.slice(0, 10);
    const m = (r[2] || "").toString().match(/EVT?_(\d{12,14})/i);
    return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : "";
  };
  const competitions = (res.data.values || [])
    .filter((r) => (r[0] || "").toString().trim() && (r[3] || "").toString().trim())
    .map((r) => ({
      slug: r[0].toString().trim(), type: (r[1] || "tournament").toString().trim().toLowerCase(),
      name: r[3] || "", location: r[4] || "", logoUrl: (r[5] || "").toString().trim(), status: (r[6] || "").toString().trim().toLowerCase(),
      date: compDate(r),
    }));
  return respond(200, { competitions });
}
async function getCompetition(slug) {
  const sheets = getSheets();
  const comp = await resolveCompetition(sheets, slug);
  if (!comp) return respond(404, { error: "Competition not found" });
  if (comp.type === "league") return await getLeagueCompetition(sheets, comp);
  return await getTournamentCompetition(sheets, comp);
}

// Tournament page: split by category (Men's Doubles / Women's Doubles / Fixed
// Mixed, derived from the per-player genders in each venue row). Each category
// has pair standings (both players + photos, ranked by wins) and a per-individual
// "player performance" list ranked by highest ELO.
// Pair standings ranked by wins -> head-to-head (among pairs tied on wins) ->
// point difference -> points for.
function buildPairs(rows, pinfo) {
  const keyOf = (team) => team.slice().sort().join(" ");
  const pairs = {};
  const played = [];
  rows.forEach((r) => {
    const t1 = [r[2], r[3]].filter(Boolean), t2 = [r[4], r[5]].filter(Boolean);
    if (!t1.length || !t2.length || !validScore(r[6]) || !validScore(r[7])) return;
    const s1 = Number(r[6]), s2 = Number(r[7]);
    const k1 = keyOf(t1), k2 = keyOf(t2);
    if (!pairs[k1]) pairs[k1] = { key: k1, players: t1.slice(), w: 0, l: 0, gf: 0, ga: 0 };
    if (!pairs[k2]) pairs[k2] = { key: k2, players: t2.slice(), w: 0, l: 0, gf: 0, ga: 0 };
    pairs[k1].gf += s1; pairs[k1].ga += s2; pairs[k2].gf += s2; pairs[k2].ga += s1;
    if (s1 > s2) { pairs[k1].w++; pairs[k2].l++; } else if (s2 > s1) { pairs[k2].w++; pairs[k1].l++; }
    played.push({ a: k1, b: k2, sa: s1, sb: s2 });
  });
  const h2hWins = (key, subset) => {
    let w = 0;
    for (const m of played) {
      if (m.a === key && subset.has(m.b)) { if (m.sa > m.sb) w++; }
      else if (m.b === key && subset.has(m.a)) { if (m.sb > m.sa) w++; }
    }
    return w;
  };
  const arr = Object.values(pairs).map((p) => ({ ...p, pd: p.gf - p.ga }));
  arr.sort((x, y) => {
    if (y.w !== x.w) return y.w - x.w;
    const subset = new Set(arr.filter((s) => s.w === x.w).map((s) => s.key));
    const hx = h2hWins(x.key, subset), hy = h2hWins(y.key, subset);
    if (hy !== hx) return hy - hx;
    if (y.pd !== x.pd) return y.pd - x.pd;
    return y.gf - x.gf;
  });
  return arr.map((p, i) => ({
    rank: i + 1,
    players: p.players.map((n) => { const x = pinfo(n); return { name: x.display, slug: x.slug, photo: x.photo }; }),
    wins: p.w, losses: p.l, gd: p.pd,
  }));
}
function buildPlayers(rows, pinfo) {
  return Object.values(playerStatsFromRows(rows))
    .map((s) => { const x = pinfo(s.name); return { name: x.display, slug: x.slug, photo: x.photo, elo: x.elo, wins: s.w, losses: s.l, gd: s.pd }; })
    .sort((a, b) => (b.elo - a.elo) || (b.wins - a.wins))
    .map((p, i) => ({ rank: i + 1, ...p }));
}
// Bracket-aware final standings for one engine tournament (category): placement
// follows the playoff (champion -> runner-up -> 3rd -> 4th -> earlier-out), then
// group-only entrants by wins. This respects the bracket instead of raw win counts.
function buildEngineCategory(tid, catStr, groupRows, allMatches, pinfo, enById, setsOf, scoreModeFor) {
  const entrants = {};
  for (const g of groupRows) if (g[0] === tid) entrants[g[3]] = { players: [g[4] || "", g[5] || ""], seedElo: parseInt(g[6]) || 0 };
  // Direct-knockout ("gugur langsung") has NO group rows, so seed entrants from this
  // tournament's own matches too — otherwise the category has no pairs/players and gets
  // dropped, leaving the competition page blank. Names are resolved from enById below.
  for (const m of allMatches) {
    if (m.tournamentId !== tid) continue;
    for (const id of [m.entrantA, m.entrantB]) { if (id && !entrants[id]) entrants[id] = { players: ["", ""], seedElo: 0 }; }
  }
  // Prefer the LIVE entrant record's player names over the frozen group-draw
  // snapshot, so names edited after the draw (a swap or correction) show
  // correctly. The group snapshot stays the fallback. Mirrors the live board.
  if (enById) for (const id of Object.keys(entrants)) { const ep = enById[id]; if (ep && (ep[0] || ep[1])) entrants[id].players = [ep[0] || "", ep[1] || ""]; }
  const ids = Object.keys(entrants);
  const has = (v) => v !== "" && v !== null && v !== undefined && !isNaN(Number(v));
  const done = allMatches.filter((m) => m.tournamentId === tid && has(m.scoreA) && has(m.scoreB) && m.entrantA && m.entrantB);

  const st = {};
  const ensure = (id) => { if (!st[id]) st[id] = { w: 0, l: 0, gf: 0, ga: 0 }; return st[id]; };
  ids.forEach(ensure);
  for (const m of done) {
    const a = ensure(m.entrantA), b = ensure(m.entrantB), sa = Number(m.scoreA), sb = Number(m.scoreB);
    a.gf += sa; a.ga += sb; b.gf += sb; b.ga += sa;
    if (sa > sb) { a.w++; b.l++; } else if (sb > sa) { b.w++; a.l++; }
  }

  const placement = {};
  let pos = 1;
  const playoff = done.filter((m) => m.stage === "PLAYOFF");
  const loserOf = (m) => (String(m.winner) === String(m.entrantA) ? m.entrantB : m.entrantA);
  if (playoff.length) {
    const tiers = [...new Set(playoff.map((m) => m.bracket))];
    let mainTier = null, mainRounds = -1;
    for (const tier of tiers) {
      const tm = playoff.filter((m) => m.bracket === tier);
      const mr = Math.max(0, ...tm.filter((m) => /^\d+$/.test(String(m.round))).map((m) => parseInt(m.round)));
      if (mr > mainRounds) { mainRounds = mr; mainTier = tier; }
    }
    const tm = playoff.filter((m) => m.bracket === mainTier);
    const finalM = tm.find((m) => parseInt(m.round) === mainRounds && m.slot === 0 && m.status === "DONE" && m.winner);
    const bronzeM = tm.find((m) => String(m.round) === "BRONZE" && m.status === "DONE" && m.winner);
    if (finalM) { placement[finalM.winner] = pos++; placement[loserOf(finalM)] = pos++; }
    if (bronzeM) { placement[bronzeM.winner] = pos++; placement[loserOf(bronzeM)] = pos++; }
    const inPlayoff = new Set();
    playoff.forEach((m) => { if (m.entrantA) inPlayoff.add(m.entrantA); if (m.entrantB) inPlayoff.add(m.entrantB); });
    const lastRound = (id) => Math.max(0, ...playoff.filter((m) => (m.entrantA === id || m.entrantB === id) && /^\d+$/.test(String(m.round))).map((m) => parseInt(m.round)));
    [...inPlayoff].filter((id) => !(id in placement)).sort((x, y) => (lastRound(y) - lastRound(x)) || (st[y].w - st[x].w)).forEach((id) => { placement[id] = pos++; });
  }
  ids.filter((id) => !(id in placement))
    .sort((x, y) => (st[y].w - st[x].w) || ((st[y].gf - st[y].ga) - (st[x].gf - st[x].ga)))
    .forEach((id) => { placement[id] = pos++; });

  const pairs = ids.slice().sort((x, y) => placement[x] - placement[y]).map((id, i) => {
    const e = entrants[id], s = st[id];
    return {
      rank: i + 1,
      players: e.players.filter(Boolean).map((n) => { const x = pinfo(n); return { name: x.name, slug: x.slug, photo: x.photo }; }),
      wins: s.w, losses: s.l, gd: s.gf - s.ga,
    };
  });

  const ps = {};
  const pen = (n) => { if (!ps[n]) ps[n] = { w: 0, l: 0, gf: 0, ga: 0 }; return ps[n]; };
  for (const m of done) {
    const A = entrants[m.entrantA], B = entrants[m.entrantB]; if (!A || !B) continue;
    const sa = Number(m.scoreA), sb = Number(m.scoreB);
    A.players.filter(Boolean).forEach((n) => { const p = pen(n); p.gf += sa; p.ga += sb; if (sa > sb) p.w++; else if (sb > sa) p.l++; });
    B.players.filter(Boolean).forEach((n) => { const p = pen(n); p.gf += sb; p.ga += sa; if (sb > sa) p.w++; else if (sa > sb) p.l++; });
  }
  const players = Object.keys(ps).map((n) => { const x = pinfo(n); return { name: x.name, slug: x.slug, photo: x.photo, elo: x.elo, wins: ps[n].w, losses: ps[n].l, gd: ps[n].gf - ps[n].ga }; })
    .sort((a, b) => (b.elo - a.elo) || (b.wins - a.wins))
    .map((p, i) => ({ rank: i + 1, ...p }));

  const code = catCode(catStr);
  const LABEL = { MD: "Men's Doubles", WD: "Women's Doubles", MIXED: "Fixed Mixed" };
  const scoreMode = scoreModeFor ? scoreModeFor(tid) : "single";
  const format = buildEngineFormat(tid, groupRows, allMatches, entrants, pinfo, setsOf);
  return { key: code, label: LABEL[code] || catStr || "Results", pairs, players, format, scoreMode };
}
// Tournament format for the public page (additive): group stage tables + results,
// and the knockout bracket by round (Round of 16 / Quarterfinals / Semifinals /
// Final, plus the 3rd-place match). Names are resolved like the standings.
function buildEngineFormat(tid, groupRows, allMatches, entrants, pinfo, setsOf) {
  const has = (v) => v !== "" && v !== null && v !== undefined && !isNaN(Number(v));
  const side = (id) => {
    const e = entrants[id];
    if (!e) return null;
    return { players: e.players.filter(Boolean).map((n) => { const x = pinfo(n); return { name: x.name, slug: x.slug, photo: x.photo }; }) };
  };
  const mine = allMatches.filter((m) => m.tournamentId === tid);
  const matchOut = (m) => {
    const done = has(m.scoreA) && has(m.scoreB) && m.entrantA && m.entrantB;
    let win = null;
    if (done) {
      if (m.winner && String(m.winner) === String(m.entrantA)) win = "a";
      else if (m.winner && String(m.winner) === String(m.entrantB)) win = "b";
      else if (Number(m.scoreA) > Number(m.scoreB)) win = "a";
      else if (Number(m.scoreB) > Number(m.scoreA)) win = "b";
    }
    return { a: side(m.entrantA), b: side(m.entrantB), sa: done ? Number(m.scoreA) : null, sb: done ? Number(m.scoreB) : null, winner: win, played: !!done, time: m.time || "", sets: setsOf ? setsOf(m.matchId) : "" };
  };

  // ---- Group stage ----
  const labels = [];
  const members = {};
  for (const g of groupRows) {
    if (g[0] !== tid) continue;
    const l = String(g[2] || "").trim() || "A";
    if (!members[l]) { members[l] = []; labels.push(l); }
    members[l].push(g[3]);
  }
  labels.sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  const groups = labels.map((l) => {
    const gm = mine.filter((m) => m.stage === "GROUP" && String(m.groupLabel || "").trim() === l)
      .sort((x, y) => (x.slot - y.slot) || (x.court - y.court));
    const st = {};
    members[l].forEach((id) => { st[id] = { id, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 }; });
    for (const m of gm) {
      if (!(has(m.scoreA) && has(m.scoreB)) || !st[m.entrantA] || !st[m.entrantB]) continue;
      const a = st[m.entrantA], b = st[m.entrantB], sa = Number(m.scoreA), sb = Number(m.scoreB);
      a.p++; b.p++; a.gf += sa; a.ga += sb; b.gf += sb; b.ga += sa;
      if (sa > sb) { a.w++; b.l++; } else if (sb > sa) { b.w++; a.l++; } else { a.d++; b.d++; }
    }
    const table = Object.values(st)
      .sort((x, y) => (y.w - x.w) || (y.d - x.d) || ((y.gf - y.ga) - (x.gf - x.ga)) || (y.gf - x.gf))
      .map((r, i) => ({ rank: i + 1, ...side(r.id), played: r.p, wins: r.w, draws: r.d, losses: r.l, gd: r.gf - r.ga }));
    return { label: "Group " + l, table, matches: gm.map(matchOut) };
  });

  // ---- Knockout ----
  const po = mine.filter((m) => m.stage === "PLAYOFF");
  const tiers = [...new Set(po.map((m) => m.bracket || ""))];
  const numR = (m) => (/^\d+$/.test(String(m.round)) ? parseInt(m.round) : null);
  const brackets = tiers.map((tier) => {
    const tm = po.filter((m) => (m.bracket || "") === tier);
    const maxR = Math.max(0, ...tm.map(numR).filter((x) => x != null));
    const rounds = [];
    for (let r = 1; r <= maxR; r++) {
      const ms = tm.filter((m) => numR(m) === r).sort((x, y) => x.slot - y.slot);
      if (!ms.length) continue;
      const off = maxR - r;
      const name = off === 0 ? "Final" : off === 1 ? "Semifinals" : off === 2 ? "Quarterfinals" : ("Round of " + Math.pow(2, off + 1));
      rounds.push({ name, matches: ms.map(matchOut) });
    }
    const bronze = tm.filter((m) => String(m.round).toUpperCase() === "BRONZE").map(matchOut)
      .filter((m) => m.played)[0] || null;
    return { name: tier, rounds, thirdPlace: bronze };
  }).filter((b) => b.rounds.length)
    .sort((x, y) => y.rounds.length - x.rounds.length);   // main draw first

  return { groups, brackets };
}
// When an event is archived, the engine's operational rows (Tournaments,
// Tournament_Groups, Tournament_Matches) are moved out of the live tabs into
// the Tournament_Archive backup tab as JSON. Read them back so a competition
// page keeps showing its podium/standings after archiving. Returns arrays in
// the same shape as the live tabs, filtered to this event.
async function loadArchivedTournamentRows(sheets, eventId, preloaded) {
  const res = preloaded || await sheets.spreadsheets.values
    .get({ spreadsheetId: SHEET_ID, range: `Tournament_Archive!A2:D` })
    .catch(() => ({ data: { values: [] } }));
  const out = { [TABS.t_tournaments]: [], [TABS.t_groups]: [], [TABS.t_matches]: [], [TABS.t_entrants]: [] };
  let eventName = "";
  for (const r of (res.data.values || [])) {
    if (r[1] !== eventId) continue;            // col B = Event_ID
    const tab = r[2];                           // col C = Source_Tab (tab name)
    if (tab === TABS.t_events) { try { eventName = String(JSON.parse(r[3])[1] || ""); } catch (e) {} continue; }
    if (!(tab in out)) continue;
    try { const row = JSON.parse(r[3]); if (Array.isArray(row)) out[tab].push(row); } catch (e) { /* skip bad row */ }
  }
  return { tournaments: out[TABS.t_tournaments], groups: out[TABS.t_groups], matches: out[TABS.t_matches], entrants: out[TABS.t_entrants], eventName };
}

async function tournamentFromEngine(sheets, comp, base) {
  const br = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: SHEET_ID,
    ranges: [`${TABS.t_tournaments}!A2:J`, `${TABS.t_groups}!A2:G`, `${TABS.t_matches}!A2:P`, `${TABS.players}!A2:K`, `${TABS.elo_log}!A2:G`, `${TABS.t_events}!A2:B`, `${TABS.t_entrants}!A2:F`, `Settings!A2:B`],
  });
  const vr = br.data.valueRanges || [];
  const val = (i) => (vr[i] && vr[i].values) || [];
  let trRows = val(0), grRows = val(1), mRows = val(2), enRows = val(6);
  // Per-tournament score mode + per-match set detail (shared Settings KV table,
  // written by the tournament engine). Lets BO3 matches show per-set games.
  const settingsMap = {};
  val(7).forEach((r) => { if (r && r[0]) settingsMap[r[0]] = r[1] || ""; });
  const setsOf = (mid) => settingsMap["sets_" + mid] || "";
  const scoreModeFor = (tid) => settingsMap["scoreMode_" + tid] || "single";
  const plRows = val(3), elRows = val(4);
  const evIds = (comp.eventIds && comp.eventIds.length) ? comp.eventIds : [comp.eventId];
  const evName = {};
  val(5).forEach((r) => { if (r[0]) evName[r[0]] = r[1] || ""; });
  // Fallback: an event with no live tournament rows (archived) is rebuilt from
  // the Tournament_Archive backup. Players/ELO stay live (unaffected by archive).
  let archRes = null;   // read the archive once, even for multi-event pages
  for (const ev of evIds) {
    if (trRows.some((t) => t[1] === ev)) continue;
    if (!archRes) archRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `Tournament_Archive!A2:D` }).catch(() => ({ data: { values: [] } }));
    const arch = await loadArchivedTournamentRows(sheets, ev, archRes);
    if (arch.tournaments.length) { trRows = trRows.concat(arch.tournaments); grRows = grRows.concat(arch.groups); mRows = mRows.concat(arch.matches); enRows = enRows.concat(arch.entrants || []); }
    if (arch.eventName && !evName[ev]) evName[ev] = arch.eventName;
  }
  const info = {};
  for (const r of plRows) { if (!r[0]) continue; const rec = { name: r[0], photo: ibbHostFix(r[6] || "") }; info[normName(r[0])] = rec; const a = normName(r[3]); if (a && !info[a]) info[a] = rec; }
  const latestElo = {};
  for (const r of elRows) { if (!r[1]) continue; const e = parseInt(r[2]); if (!isNaN(e) && r[0] !== "INITIAL") latestElo[normName(r[1])] = e; }
  const pinfo = (nm) => { const gi = info[normName(nm)]; const c = (gi && gi.name) || nm; return { name: c, slug: compSlug(c), photo: (gi && gi.photo) || "", elo: latestElo[normName(c)] || latestElo[normName(nm)] || 1350 }; };
  const allMatches = mRows.map(mapMatchRow);
  const tournaments = trRows.filter((t) => evIds.includes(t[1]));
  // Multi-event page: tell same-named categories apart by their event name
  // ("Padel On Tourney Vol 2 - Men UB" -> "Men UB").
  const suffix = (ev) => { const n = String(evName[ev] || ""); const i = n.lastIndexOf(" - "); return i >= 0 ? n.slice(i + 3).trim() : n.trim(); };
  // entrant_id -> [player1, player2] from the live/archived entrant record, used
  // to override stale group-draw names (see buildEngineCategory).
  const enById = {};
  for (const r of enRows) { if (r && r[1]) enById[r[1]] = [r[2] || "", r[4] || ""]; }
  const categories = tournaments
    .map((t) => {
      const c = buildEngineCategory(t[0], t[2] || "", grRows, allMatches, pinfo, enById, setsOf, scoreModeFor);
      if (evIds.length > 1 && suffix(t[1])) c.label = suffix(t[1]);
      return c;
    })
    .filter((c) => (c.pairs && c.pairs.length) || (c.players && c.players.length));
  return categories;
}
// Venue-tab fallback (engine rows lost, e.g. events finished before the
// archive kept groups/matches): rebuild the format from the flat match log.
// The group stage is the longest prefix of the log in which every connected
// set of pairs is a (near-)complete round robin; everything after it is the
// knockout. Knockout rounds follow the winners: both sides fresh -> round 1,
// both won round r -> round r+1, both lost the same round -> 3rd-place match.
// Returns null when no group stage can be recognised.
function reconstructVenueFormat(rows, pinfo) {
  const keyOf = (t) => t.slice().sort().join(" | ");
  const ms = [], teams = {};
  rows.forEach((r) => {
    const t1 = [r[2], r[3]].filter(Boolean), t2 = [r[4], r[5]].filter(Boolean);
    if (!t1.length || !t2.length || !validScore(r[6]) || !validScore(r[7])) return;
    const a = keyOf(t1), b = keyOf(t2);
    if (a === b) return;
    teams[a] = t1; teams[b] = t2;
    ms.push({ a, b, sa: Number(r[6]), sb: Number(r[7]) });
  });
  if (ms.length < 6) return null;
  // Prefix scan: components (union-find) with node + unique-edge counts.
  const par = {}, nodes = {}, edges = {};
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const add = (x) => { if (par[x] === undefined) { par[x] = x; nodes[x] = 1; edges[x] = 0; } };
  const seen = new Set();
  const dense = () => Object.keys(par).every((x) => {
    if (find(x) !== x || nodes[x] < 2) return true;
    return edges[x] >= 0.8 * nodes[x] * (nodes[x] - 1) / 2;
  });
  let cut = 0;
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i], ek = [m.a, m.b].sort().join(" ## ");
    if (seen.has(ek)) break;                       // a rematch is knockout
    seen.add(ek); add(m.a); add(m.b);
    let ra = find(m.a), rb = find(m.b);
    if (ra !== rb) { par[rb] = ra; nodes[ra] += nodes[rb]; edges[ra] += edges[rb]; }
    edges[ra]++;
    if (dense()) cut = i + 1;
  }
  // Rebuild the components of the group-stage prefix.
  const gp = {}; const gfind = (x) => (gp[x] === x ? x : (gp[x] = gfind(gp[x])));
  ms.slice(0, cut).forEach((m) => { [m.a, m.b].forEach((t) => { if (gp[t] === undefined) gp[t] = t; }); gp[gfind(m.b)] = gfind(m.a); });
  const comp = {}, order = [];
  ms.slice(0, cut).forEach((m) => [m.a, m.b].forEach((t) => { const r = gfind(t); if (!comp[r]) { comp[r] = []; order.push(r); } if (!comp[r].includes(t)) comp[r].push(t); }));
  const gsets = order.map((r) => comp[r]).filter((g) => g.length >= 3);
  if (!gsets.length || cut < ms.length * 0.4) return null;
  const gOf = {}; gsets.forEach((g, i) => g.forEach((t) => { gOf[t] = i; }));
  const side = (k) => ({ players: teams[k].map((n) => { const x = pinfo(n); return { name: x.display || x.name, slug: x.slug, photo: x.photo }; }) });
  const out = (m) => ({ a: side(m.a), b: side(m.b), sa: m.sa, sb: m.sb, winner: m.sa > m.sb ? "a" : m.sb > m.sa ? "b" : null, played: true, time: "" });
  const L = "ABCDEFGHIJKLMNOP";
  const groups = gsets.map((g, i) => {
    const gm = ms.slice(0, cut).filter((m) => gOf[m.a] === i && gOf[m.b] === i);
    const st = {}; g.forEach((t) => { st[t] = { t, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 }; });
    gm.forEach((m) => {
      const a = st[m.a], b = st[m.b];
      a.p++; b.p++; a.gf += m.sa; a.ga += m.sb; b.gf += m.sb; b.ga += m.sa;
      if (m.sa > m.sb) { a.w++; b.l++; } else if (m.sb > m.sa) { b.w++; a.l++; } else { a.d++; b.d++; }
    });
    const table = Object.values(st)
      .sort((x, y) => (y.w - x.w) || (y.d - x.d) || ((y.gf - y.ga) - (x.gf - x.ga)) || (y.gf - x.gf))
      .map((r, j) => ({ rank: j + 1, ...side(r.t), played: r.p, wins: r.w, draws: r.d, losses: r.l, gd: r.gf - r.ga }));
    return { label: "Group " + (L[i] || i + 1), table, matches: gm.map(out) };
  });
  // Knockout
  const last = {}, byRound = []; let third = null, ok = true;
  ms.slice(cut).forEach((m) => {
    if (m.sa === m.sb) { ok = false; return; }
    const pa = last[m.a], pb = last[m.b];
    let r = 0;
    if (pa && pb && !pa.won && !pb.won && pa.r === pb.r && !third) third = m;
    else {
      if (pa || pb) {
        if ((pa && !pa.won) || (pb && !pb.won) || (pa && pb && pa.r !== pb.r)) ok = false;
        r = Math.max(pa ? pa.r + 1 : 0, pb ? pb.r + 1 : 0);
      }
      (byRound[r] = byRound[r] || []).push(m);
    }
    last[m.a] = { r, won: m.sa > m.sb }; last[m.b] = { r, won: m.sb > m.sa };
  });
  const rs = byRound.filter(Boolean), n = rs.length;
  if (!n || rs[n - 1].length !== 1 || rs.some((x, i) => i && x.length > rs[i - 1].length)) ok = false;
  let brackets = [], podium = [];
  if (ok) {
    const rounds = rs.map((list, i) => {
      const off = n - 1 - i;
      return { name: off === 0 ? "Final" : off === 1 ? "Semifinals" : off === 2 ? "Quarterfinals" : ("Round of " + Math.pow(2, off + 1)), matches: list.map(out) };
    });
    brackets = [{ name: "", rounds, thirdPlace: third ? out(third) : null }];
    const f = rs[n - 1][0], w = (m) => (m.sa > m.sb ? [m.a, m.b] : [m.b, m.a]);
    podium = w(f); if (third) podium = podium.concat(w(third));
  }
  return { format: { groups, brackets }, podium: podium.map((k) => teams[k]) };
}
// Temporary per-competition category hide. Keyed by competition slug; any
// category whose label contains one of these substrings (case-insensitive) is
// withheld from the public tournament page. This is a Trekkr-display filter
// only — the underlying engine/results data is untouched, so deleting an entry
// here brings the category straight back.
const HIDDEN_COMPETITION_CATEGORIES = { "moruspadeltournamentvol7": ["mixed"] };
function filterHiddenCategories(comp, cats) {
  const hide = HIDDEN_COMPETITION_CATEGORIES[String((comp && comp.slug) || "").trim().toLowerCase()] || [];
  if (!hide.length) return cats || [];
  return (cats || []).filter((c) => {
    const l = String((c && c.label) || "").toLowerCase();
    return !hide.some((h) => l.indexOf(h) >= 0);
  });
}
async function getTournamentCompetition(sheets, comp) {
  const base = { slug: comp.slug, type: "tournament", name: comp.name, location: comp.location, logoUrl: comp.logoUrl, status: comp.status };
  if (comp.eventId) {
    const cats = await tournamentFromEngine(sheets, comp, base);
    if (cats.length) return respond(200, { ...base, categories: filterHiddenCategories(comp, cats) });
    // Engine rows gone (neither live nor archived): fall back to the matches the
    // event logged into its venue tab so the page still shows standings.
  }
  const load = await loadVenueForCompetition(sheets, comp.source);
  const rows = load.rows, pinfo = load.pinfo;
  if (!rows.length) return respond(200, { ...base, categories: [] });

  const buckets = {};
  for (const r of rows) {
    const cat = matchCategory(venueRowGenders(r)); // "M" | "F" | "MIXED"
    (buckets[cat] = buckets[cat] || []).push(r);
  }
  const LABEL = { M: "Men's Doubles", F: "Women's Doubles", MIXED: "Fixed Mixed" };
  const categories = ["M", "F", "MIXED"]
    .filter((k) => buckets[k] && buckets[k].length)
    .map((k) => {
      const c = { key: k, label: LABEL[k] || k, pairs: buildPairs(buckets[k], pinfo), players: buildPlayers(buckets[k], pinfo) };
      const rec = reconstructVenueFormat(buckets[k], pinfo);
      if (rec) {
        c.format = rec.format;
        // Bracket-aware standings: podium first, then the rest by wins.
        if (rec.podium.length) {
          const pk = (pl) => pl.map((x) => x.slug).sort().join("|");
          const want = rec.podium.map((t) => t.map((n) => pinfo(n).slug).sort().join("|"));
          const top = want.map((w) => c.pairs.find((p) => pk(p.players) === w)).filter(Boolean);
          c.pairs = top.concat(c.pairs.filter((p) => !top.includes(p))).map((p, i) => ({ ...p, rank: i + 1 }));
        }
      }
      return c;
    });

  return respond(200, { ...base, categories: filterHiddenCategories(comp, categories) });
}

// League page: Men / Women rankings by W/L. Each Week in the venue tab is a
// series; views = per-series + a season total. Gender comes from the match
// category in the venue rows (Men's Doubles -> M, Women's Doubles -> F).
function leagueOrdinal(n) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
function leagueBoard(rows, pinfo) {
  return Object.values(playerStatsFromRows(rows))
    .map((s) => { const x = pinfo(s.name); return { name: x.display, slug: x.slug, photo: x.photo, wins: s.w, losses: s.l, gd: s.pd }; })
    .sort((a, b) => (b.wins - a.wins) || (b.gd - a.gd) || (a.losses - b.losses))
    .map((p, i) => ({ rank: i + 1, ...p }));
}
function leagueBoards(rows, pinfo) {
  const men = rows.filter((r) => matchCategory(venueRowGenders(r)) === "M");
  const women = rows.filter((r) => matchCategory(venueRowGenders(r)) === "F");
  return { men: leagueBoard(men, pinfo), women: leagueBoard(women, pinfo) };
}
// Season ELO ranking: players who appeared in the league, ranked by their
// current ELO rating (highest first). Same Men/Women split as the W/L boards,
// but each board exposes every player's live ELO.
function leagueEloBoard(rows, pinfo) {
  return Object.values(playerStatsFromRows(rows))
    .map((s) => { const x = pinfo(s.name); return { name: x.display, slug: x.slug, photo: x.photo, elo: x.elo, wins: s.w, losses: s.l, gd: s.pd }; })
    .sort((a, b) => (b.elo - a.elo) || (b.wins - a.wins) || (b.gd - a.gd))
    .map((p, i) => ({ rank: i + 1, ...p }));
}
function leagueEloBoards(rows, pinfo) {
  const men = rows.filter((r) => matchCategory(venueRowGenders(r)) === "M");
  const women = rows.filter((r) => matchCategory(venueRowGenders(r)) === "F");
  return { men: leagueEloBoard(men, pinfo), women: leagueEloBoard(women, pinfo) };
}
async function getLeagueCompetition(sheets, comp) {
  const base = { slug: comp.slug, type: "league", name: comp.name, location: comp.location, logoUrl: comp.logoUrl, status: comp.status };
  const load = await loadVenueForCompetition(sheets, comp.source);
  const rows = load.rows, pinfo = load.pinfo;
  if (!rows.length) return respond(200, { ...base, views: [] });

  const wkNum = (w) => parseInt(String(w || "").replace(/\D/g, ""), 10) || 0;
  const weeks = [...new Set(rows.map((r) => r[0]).filter(Boolean))].sort((a, b) => wkNum(a) - wkNum(b));

  const views = [];
  if (weeks.length > 1) {
    weeks.forEach((w, i) => {
      const b = leagueBoards(rows.filter((r) => r[0] === w), pinfo);
      views.push({ key: "S" + i, label: leagueOrdinal(i + 1) + " Series", men: b.men, women: b.women });
    });
    const tot = leagueBoards(rows, pinfo);
    views.push({ key: "TOTAL", label: "Total Season 1", men: tot.men, women: tot.women });
  } else {
    const tot = leagueBoards(rows, pinfo);
    views.push({ key: "TOTAL", label: "Season 1", men: tot.men, women: tot.women });
  }
  // Extra tab: whole-season ranking by highest ELO (Men/Women split like the
  // W/L boards), listing every player's rating.
  const eloTot = leagueEloBoards(rows, pinfo);
  views.push({ key: "ELO", kind: "elo", label: "Season ELO Ranking", men: eloTot.men, women: eloTot.women });
  return respond(200, { ...base, views });
}

async function ensureRegTabs(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const titles = (meta.data.sheets || []).map((s) => s.properties.title);
  const need = [
    [TABS.reg_forms, ["formId", "name", "status", "linkedTournament", "configJSON", "createdAt", "updatedAt"]],
    [TABS.registrations, ["regId", "formId", "timestamp", "name", "gender", "phone", "photoUrl", "paymentProofUrl", "dataJSON", "linkedTournament", "status"]],
  ];
  for (const [title, hdr] of need) {
    if (!titles.includes(title)) {
      await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { requests: [{ addSheet: { properties: { title } } }] } });
      await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${title}!A1`, valueInputOption: "RAW", requestBody: { values: [hdr] } });
    }
  }
}
async function regListForms() {
  const sheets = getSheets(); await ensureRegTabs(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.reg_forms}!A2:G` });
  const rows = res.data.values || [];
  const forms = rows.filter((r) => r[0]).map((r) => {
    let cfg = {}; try { cfg = JSON.parse(r[4] || "{}"); } catch (e) {}
    return { formId: r[0], name: r[1], status: r[2] || "active", linkedTournament: r[3] || "", title: cfg.title || r[1], fieldCount: (cfg.fields || []).length, createdAt: r[5], updatedAt: r[6] };
  });
  return respond(200, { forms });
}
async function regGetForm(id) {
  const sheets = getSheets(); await ensureRegTabs(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.reg_forms}!A2:G` });
  const r = (res.data.values || []).find((x) => x[0] === id);
  if (!r) return respond(404, { error: "Form not found" });
  let config = {}; try { config = JSON.parse(r[4] || "{}"); } catch (e) {}
  return respond(200, { formId: r[0], name: r[1], status: r[2] || "active", linkedTournament: r[3] || "", config });
}
async function regSaveForm(body) {
  const { formId, name, status, linkedTournament, config } = body;
  if (!name) return respond(400, { error: "name required" });
  const sheets = getSheets(); await ensureRegTabs(sheets);
  const now = new Date().toISOString();
  const cfgStr = JSON.stringify(config || {});
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.reg_forms}!A2:G` });
  const rows = res.data.values || [];
  if (formId) {
    const ri = rows.findIndex((x) => x[0] === formId);
    if (ri >= 0) {
      const sr = ri + 2, c = rows[ri];
      await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.reg_forms}!A${sr}:G${sr}`, valueInputOption: "USER_ENTERED",
        requestBody: { values: [[formId, name, status || c[2] || "active", linkedTournament || "", cfgStr, c[5] || now, now]] } });
      return respond(200, { success: true, formId });
    }
  }
  const id = formId || regGenId("form");
  await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.reg_forms}!A:G`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[id, name, status || "active", linkedTournament || "", cfgStr, now, now]] } });
  return respond(200, { success: true, formId: id });
}
async function regDeleteForm(id) {
  const sheets = getSheets(); await ensureRegTabs(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.reg_forms}!A2:G` });
  const rows = res.data.values || [];
  const ri = rows.findIndex((x) => x[0] === id);
  if (ri < 0) return respond(404, { error: "Form not found" });
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.reg_forms}!C${ri + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [["archived"]] } });
  return respond(200, { success: true });
}
async function regUpsertPlayer(sheets, name, gender, photoUrl) {
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` });
  const rows = res.data.values || [];
  const ri = rows.findIndex((r) => (r[0] || "").toLowerCase() === name.toLowerCase());
  const now = new Date().toISOString();
  if (ri < 0) {
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED",
      requestBody: { values: [[name, "", "FALSE", name, gender, "", ibbHostFix(photoUrl || ""), "", now]] } });
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED",
      requestBody: { values: [["INITIAL", name, 1350, 0, 0, 0, now]] } });
  } else if (photoUrl && !((rows[ri][6] || "").trim())) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.players}!G${ri + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [[photoUrl]] } });
  }
}
async function regSubmit(formId, body) {
  const sheets = getSheets(); await ensureRegTabs(sheets);
  const fres = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.reg_forms}!A2:G` });
  const frow = (fres.data.values || []).find((x) => x[0] === formId);
  if (!frow) return respond(404, { error: "Form not found" });
  if ((frow[2] || "active") !== "active") return respond(403, { error: "Pendaftaran sudah ditutup" });
  let config = {}; try { config = JSON.parse(frow[4] || "{}"); } catch (e) {}
  const linked = frow[3] || "";
  const values = body.values || {};
  const name = String(values.name || body.name || "").trim();
  if (!name) return respond(400, { error: "Nama wajib diisi" });
  const gender = String(values.gender || body.gender || "M").toUpperCase().startsWith("F") ? "F" : "M";
  const phone = values.phone || body.phone || "";
  const folderId = config.driveFolderId || process.env.REG_DRIVE_FOLDER_ID || "";
  const safe = name.replace(/[^a-zA-Z0-9 ]/g, "").replace(/\s+/g, "_").slice(0, 40) || "player";
  const ts = Date.now();
  let photoUrl = "", payUrl = "";
  try { if (body.photo) photoUrl = await uploadImage(body.photo, `photo_${safe}_${ts}.jpg`, folderId); } catch (e) { console.error("photo upload:", e.message); }
  try { if (body.paymentProof) payUrl = await uploadImage(body.paymentProof, `pay_${safe}_${ts}.jpg`, folderId); } catch (e) { console.error("pay upload:", e.message); }
  const regId = regGenId("reg");
  const now = new Date().toISOString();
  await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.registrations}!A:K`, valueInputOption: "USER_ENTERED",
    requestBody: { values: [[regId, formId, now, name, gender, phone, photoUrl, payUrl, JSON.stringify(values), linked, "received"]] } });
  try { await regUpsertPlayer(sheets, name, gender, photoUrl); } catch (e) { console.error("upsert player:", e.message); }
  return respond(200, { success: true, regId, photoUrl, paymentProofUrl: payUrl });
}
async function regListRegistrations(formId) {
  const sheets = getSheets(); await ensureRegTabs(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.registrations}!A2:K` });
  const rows = res.data.values || [];
  const list = rows.filter((r) => r[1] === formId).map((r) => {
    let data = {}; try { data = JSON.parse(r[8] || "{}"); } catch (e) {}
    return { regId: r[0], timestamp: r[2], name: r[3], gender: r[4], phone: r[5], photoUrl: ibbHostFix(r[6]), paymentProofUrl: ibbHostFix(r[7]), data, status: r[10] || "received" };
  });
  return respond(200, { registrations: list, count: list.length });
}

// ==============================================================
// DEDUP + SEED AGENT  (fuzzy match di kode, AI hanya untuk judgment)
// ==============================================================
function ddNorm(s) {
  return String(s || "").toLowerCase()
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[()]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ").trim();
}
function ddTokens(s) { return ddNorm(s).split(" ").filter(Boolean); }
function ddLev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
    }
    prev = cur;
  }
  return prev[n];
}
function ddSim(a, b) {
  const na = ddNorm(a), nb = ddNorm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = ddTokens(a), tb = ddTokens(b);
  const sa = new Set(ta), sb = new Set(tb);
  let inter = 0; sa.forEach((t) => { if (sb.has(t)) inter++; });
  const uni = new Set([...ta, ...tb]).size || 1;
  const jacc = inter / uni;
  const cont = inter / (Math.min(sa.size, sb.size) || 1);
  const L = Math.max(na.length, nb.length) || 1;
  const levR = 1 - ddLev(na, nb) / L;
  let score = Math.max(jacc, 0.55 * cont + 0.45 * levR, levR);
  if (Math.min(sa.size, sb.size) === 1) score = Math.min(score, 0.72); // nama 1 kata = ambigu
  return Math.round(score * 100) / 100;
}
function ddBand(s) { return s >= 0.92 ? "match" : s >= 0.75 ? "review" : "new"; }
function ddEloMap(eloRows) {
  const m = {};
  (eloRows || []).forEach((r) => {
    const nm = (r[1] || "").trim(); if (!nm) return;
    const key = nm.toLowerCase();
    const e = parseInt(r[2]), w = parseInt(r[4]) || 0, l = parseInt(r[5]) || 0, ts = r[6] || "";
    if (!m[key]) m[key] = { name: nm, elo: 1350, matches: 0, lastSeen: "" };
    if (!isNaN(e)) m[key].elo = e;        // baris terakhir = ELO terkini
    m[key].matches += w + l;
    if (ts > m[key].lastSeen) m[key].lastSeen = ts;
  });
  return m;
}
async function ddAiAdjudicate(pairs) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || !pairs.length) return null;
  const list = pairs.map((p, i) => `${i}. "${p.a}"  vs  "${p.b}"`).join("\n");
  const prompt = `Kamu memverifikasi duplikat nama pemain padel Indonesia. Untuk tiap pasang, tentukan apakah MERUJUK ORANG YANG SAMA. Pertimbangkan: nama panggilan/julukan, inisial, variasi ejaan, urutan kata, tambahan kata dalam kurung. Hati-hati: nama depan umum yang sama (mis. "Andi") belum tentu orang sama.\nBalas HANYA JSON array, tanpa teks lain: [{"i":0,"same":true,"confidence":0.0,"reason":"singkat"}]\n\n${list}`;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-haiku-4-5-20251001", max_tokens: 1024, messages: [{ role: "user", content: prompt }] }),
    });
    const j = await r.json();
    let txt = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
    txt = txt.replace(/```json|```/g, "").trim();
    const arr = JSON.parse(txt);
    const out = {}; arr.forEach((o) => { out[o.i] = o; });
    return out;
  } catch (e) { console.error("ddAi:", e.message); return null; }
}
async function ddPlayersScan() {
  const sheets = getSheets();
  const [pRes, eRes] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` }),
  ]);
  const eMap = ddEloMap(eRes.data.values || []);
  const players = (pRes.data.values || []).map((r) => {
    const em = eMap[(r[0] || "").toLowerCase()] || {};
    return { name: r[0] || "", ig: r[1] || "", verified: r[2] === "TRUE", gender: (r[4] || "M").toUpperCase(),
      region: r[5] || "", photoUrl: ibbHostFix(r[6] || ""), elo: em.elo == null ? 1350 : em.elo, matches: em.matches || 0, lastSeen: em.lastSeen || "" };
  }).filter((p) => p.name);
  const parent = players.map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let i = 0; i < players.length; i++)
    for (let j = i + 1; j < players.length; j++)
      if (ddSim(players[i].name, players[j].name) >= 0.85) parent[find(i)] = find(j);
  const groups = {};
  players.forEach((p, i) => { const g = find(i); (groups[g] = groups[g] || []).push(p); });
  let clusters = Object.values(groups).filter((g) => g.length > 1).map((g) => {
    g.sort((a, b) => (b.matches - a.matches) || (b.verified - a.verified) || (b.elo - a.elo));
    return { canonical: g[0].name, members: g, maxScore: Math.max(...g.slice(1).map((m) => ddSim(g[0].name, m.name))) };
  });
  clusters.sort((a, b) => b.members.length - a.members.length || b.maxScore - a.maxScore);
  return respond(200, { clusters, totalPlayers: players.length, dupGroups: clusters.length });
}
async function ddMatch(body) {
  const sheets = getSheets();
  let inputs = [];
  if (body.formId) {
    await ensureRegTabs(sheets);
    const rres = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.registrations}!A2:K` });
    (rres.data.values || []).filter((r) => r[1] === body.formId).forEach((r) => inputs.push({ name: r[3] || "", regId: r[0], gender: r[4] || "", status: r[10] || "received" }));
  } else if (Array.isArray(body.names)) {
    inputs = body.names.map((n) => ({ name: String(n || "") }));
  }
  inputs = inputs.filter((x) => x.name.trim());
  if (!inputs.length) return respond(400, { error: "names atau formId wajib" });
  const defaultSeed = parseInt(body.defaultSeed) || 1350;
  const [pRes, eRes] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:K` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` }),
  ]);
  const eMap = ddEloMap(eRes.data.values || []);
  const players = (pRes.data.values || []).map((r) => ({ name: r[0] || "", gender: (r[4] || "M").toUpperCase(), region: r[5] || "" })).filter((p) => p.name);
  const results = inputs.map((inp) => {
    const cands = players.map((p) => {
      const em = eMap[p.name.toLowerCase()] || {};
      return { name: p.name, score: ddSim(inp.name, p.name), elo: em.elo == null ? 1350 : em.elo, matches: em.matches || 0, gender: p.gender, region: p.region };
    }).filter((c) => c.score >= 0.6).sort((a, b) => b.score - a.score).slice(0, 3);
    const best = cands[0];
    const band = best ? ddBand(best.score) : "new";
    return { input: inp.name, regId: inp.regId || null, regStatus: inp.status || null, status: band,
      suggestedSeed: band === "match" && best ? best.elo : defaultSeed, candidates: cands };
  });
  const reviewPairs = [], idxMap = [];
  results.forEach((res, ri) => { if (res.status === "review" && res.candidates[0]) { idxMap.push(ri); reviewPairs.push({ a: res.input, b: res.candidates[0].name }); } });
  const ai = await ddAiAdjudicate(reviewPairs);
  if (ai) {
    idxMap.forEach((ri, k) => {
      const v = ai[k]; if (!v) return;
      const res = results[ri];
      res.ai = { verdict: v.same ? "same" : "different", confidence: v.confidence, reason: v.reason };
      if (v.same && v.confidence >= 0.6) { res.status = "match"; res.suggestedSeed = res.candidates[0].elo; }
      else if (!v.same && v.confidence >= 0.6) { res.status = "new"; res.suggestedSeed = defaultSeed; }
    });
  }
  return respond(200, { results, aiUsed: !!ai, count: results.length });
}
async function ddApply(body) {
  const { regId, resolvedName, seed, action } = body; // action: "link" | "new"
  if (!regId) return respond(400, { error: "regId wajib" });
  const sheets = getSheets(); await ensureRegTabs(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.registrations}!A2:K` });
  const rows = res.data.values || [];
  const ri = rows.findIndex((r) => r[0] === regId);
  if (ri < 0) return respond(404, { error: "Registrasi tidak ditemukan" });
  const sr = ri + 2, row = rows[ri];
  const finalName = (resolvedName || row[3] || "").trim();
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.registrations}!D${sr}`, valueInputOption: "USER_ENTERED", requestBody: { values: [[finalName]] } });
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.registrations}!K${sr}`, valueInputOption: "USER_ENTERED", requestBody: { values: [[action === "link" ? "linked" : "seeded"]] } });
  if (action !== "link") {
    const pRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:A` });
    const exists = (pRes.data.values || []).some((r) => (r[0] || "").toLowerCase() === finalName.toLowerCase());
    if (!exists) {
      const now = new Date().toISOString();
      const gender = (row[4] || "M").toUpperCase().startsWith("F") ? "F" : "M";
      await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED",
        requestBody: { values: [[finalName, "", "FALSE", finalName, gender, "", row[6] || "", "", now]] } });
      await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED",
        requestBody: { values: [["INITIAL", finalName, parseInt(seed) || 1350, 0, 0, 0, now]] } });
    }
  }
  return respond(200, { success: true, name: finalName });
}
// Rebind every place a player's history is keyed by name — ELO_Log (col B),
// Registrations (col D) and ALL Venue_ tabs (the 4 player-name columns C..F) —
// from any name in `aliasSetLower` (lowercased) to `canonical`. Renaming or
// merging a player without rebinding the venue tabs leaves their Playing History
// orphaned under the old name (the passport then shows an empty history).
async function rebindPlayerNames(sheets, aliasSetLower, canonical) {
  const hit = (v) => aliasSetLower.has(String(v || "").trim().toLowerCase());
  let elo = 0, regs = 0, venues = 0;
  const t0 = Date.now(); const ms = () => (Date.now() - t0) + "ms";
  // ELO_Log col B (ratings history / chart). Write ONLY the changed cells
  // (batchUpdate with per-row ranges) instead of the entire column — a
  // full-column rewrite of a large ELO_Log was timing the merge out (504).
  try {
    const eRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:B` });
    const eRows = eRes.data.values || [];
    const data = [];
    eRows.forEach((r, i) => { if (hit(r[1])) { elo++; data.push({ range: `${TABS.elo_log}!B${i + 2}`, values: [[canonical]] }); } });
    if (data.length) await sheets.spreadsheets.values.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { valueInputOption: "RAW", data } });
  } catch (e) { console.error("rebind elo:", e.message); }
  // Registrations col D — same targeted approach.
  try {
    const rRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.registrations}!A2:D` });
    const rRows = rRes.data.values || [];
    const data = [];
    rRows.forEach((r, i) => { if (hit(r[3])) { regs++; data.push({ range: `${TABS.registrations}!D${i + 2}`, values: [[canonical]] }); } });
    if (data.length) await sheets.spreadsheets.values.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { valueInputOption: "RAW", data } });
  } catch (e) { console.error("rebind reg:", e.message); }
  // Every Venue_ tab: player-name columns are C,D,E,F (indices 2..5). This is the
  // Playing History source that the merge/rename previously left behind.
  // Batched: ONE values.batchGet for all venue tabs and ONE values.batchUpdate
  // for the changed ranges — the old per-tab get+update loop timed out (504)
  // once there were many venue tabs.
  try {
    const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: "sheets(properties(title))" });
    const venueTabs = (meta.data.sheets || []).map((s) => s.properties.title).filter((t) => t.startsWith("Venue_"));
    if (venueTabs.length) {
      const bg = await sheets.spreadsheets.values.batchGet({ spreadsheetId: SHEET_ID, ranges: venueTabs.map((t) => `${t}!C2:F`) });
      const valueRanges = (bg.data && bg.data.valueRanges) || [];
      // Only the individual cells that change (targeted ranges), not whole columns.
      const data = [];
      valueRanges.forEach((vr, idx) => {
        const tab = venueTabs[idx];
        const rows = vr.values || [];
        rows.forEach((r, ri) => {
          for (let k = 0; k < 4; k++) {
            if (hit(r[k])) { venues++; const col = String.fromCharCode(67 + k); data.push({ range: `${tab}!${col}${ri + 2}`, values: [[canonical]] }); }
          }
        });
      });
      if (data.length) await sheets.spreadsheets.values.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { valueInputOption: "RAW", data } });
    }
  } catch (e) { console.error("rebind venues:", e.message); }
  return { elo, regs, venues };
}

async function ddMerge(body) {
  const canonical = String((body && body.canonical) || "").trim();
  const aliasesIn = Array.isArray(body && body.aliases) ? body.aliases : [];
  if (!canonical || !aliasesIn.length) return respond(400, { error: "canonical & aliases wajib" });
  // Distinct trimmed alias strings that are not byte-for-byte the canonical.
  // (A case/space-only variant like "andi" vs "Andi" IS a valid alias — the old
  // lowercase filter wrongly dropped those, which blocked the merge.)
  const canonLower = canonical.toLowerCase();
  const aliasExact = [...new Set(aliasesIn.map((a) => String(a || "").trim()).filter((a) => a && a !== canonical))];
  // Match set for rebind + dedupe: every casing of the aliases AND the canonical
  // itself, so all spellings collapse to the canonical spelling.
  const unionLower = new Set([canonLower, ...aliasExact.map((a) => a.toLowerCase())]);
  const sheets = getSheets();
  const tStart = Date.now();
  // 1+2) rebind ELO_Log (ratings), Registrations AND every Venue_ tab (Playing
  // History) from any matched spelling -> the canonical spelling.
  const { elo: rebind } = await rebindPlayerNames(sheets, unionLower, canonical);
  // 3) In Players, keep exactly ONE row (the canonical) among all matched rows and
  // delete the rest — this removes alias rows, case-variants, and exact dupes,
  // never the canonical. (Delete from the bottom; needs the numeric sheetId.)
  let removed = 0;
  try {
    const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: "sheets(properties(sheetId,title))" });
    const sh = (meta.data.sheets || []).find((s) => s.properties.title === TABS.players);
    const sheetId = sh ? sh.properties.sheetId : null;
    const pRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:A` });
    const names = (pRes.data.values || []).map((r) => r[0] || "");
    const matching = [];
    names.forEach((nm, i) => { if (unionLower.has(String(nm || "").trim().toLowerCase())) matching.push(i); });
    // Row to keep: an exact-canonical match if present, else the first matched row.
    let keep = matching.find((i) => String(names[i] || "").trim() === canonical);
    if (keep === undefined) keep = matching.length ? matching[0] : undefined;
    const delRows = matching.filter((i) => i !== keep).map((i) => i + 1); // i=0 -> sheet row 2 -> api index 1
    if (sheetId != null && delRows.length) {
      delRows.sort((a, b) => b - a);
      const requests = delRows.map((idx) => ({ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: idx, endIndex: idx + 1 } } }));
      await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { requests } });
      removed = delRows.length;
    }
    // Normalize the kept row's Name to the canonical spelling if it differs.
    if (keep !== undefined && String(names[keep] || "").trim() !== canonical) {
      // Its api index shifts after deletions of earlier rows; recompute against deletes below it.
      const belowDeleted = delRows.filter((r) => r < keep + 1).length;
      const keepSheetRow = (keep + 2) - belowDeleted;
      await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A${keepSheetRow}`, valueInputOption: "USER_ENTERED", requestBody: { values: [[canonical]] } }).catch((e) => console.error("merge normalize:", e.message));
    }
  } catch (e) { console.error("merge players:", e.message); }
  return respond(200, { success: true, canonical, merged: aliasExact, eloRebind: rebind, playersRemoved: removed });
}

// ==============================================================
// RECAP TURNAMEN OTOMATIS  (fakta dihitung di kode, AI menulis caption)
// ==============================================================
function rcTeam(ent, id) { return (ent[id] && ent[id].team) || id || "?"; }
function rcAggregate(ms, has) {
  const agg = {};
  ms.filter((m) => has(m.scoreA) && has(m.scoreB)).forEach((m) => {
    const a = m.entrantA, b = m.entrantB, sa = Number(m.scoreA), sb = Number(m.scoreB);
    [a, b].forEach((e) => { if (!agg[e]) agg[e] = { id: e, w: 0, l: 0, gf: 0, ga: 0 }; });
    agg[a].gf += sa; agg[a].ga += sb; agg[b].gf += sb; agg[b].ga += sa;
    if (sa > sb) { agg[a].w++; agg[b].l++; } else if (sb > sa) { agg[b].w++; agg[a].l++; }
  });
  Object.values(agg).forEach((x) => { x.pd = x.gf - x.ga; });
  return agg;
}
async function tRecapData(sheets, id) {
  const [trRes, evRes, enRes, mRes] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_events}!A2:H` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_entrants}!A2:J` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` }),
  ]);
  const trow = (trRes.data.values || []).find((x) => x[0] === id);
  if (!trow) return null;
  const ev = (evRes.data.values || []).find((x) => x[0] === trow[1]) || [];
  const catName = { WD: "Women's Doubles", MD: "Men's Doubles", XD: "Mixed Doubles" }[trow[2]] || trow[2] || "";
  const event = { name: ev[1] || "", venue: ev[2] || "", date: ev[3] || "", courts: parseInt(ev[5]) || 0 };
  const tournament = { category: catName, level: trow[3] || "", status: trow[7] || "" };
  const ent = {};
  (enRes.data.values || []).filter((x) => x[0] === id).forEach((x) => {
    ent[x[1]] = { id: x[1], team: `${x[2] || ""}${x[4] ? " & " + x[4] : ""}`, p1: x[2] || "", p2: x[4] || "", seed: parseInt(x[6]) || 0 };
  });
  const ms = (mRes.data.values || []).map(mapMatchRow).filter((m) => m.tournamentId === id);
  const has = (v) => v !== "" && v !== null && v !== undefined && !isNaN(Number(v));
  const done = ms.filter((m) => has(m.scoreA) && has(m.scoreB));
  if (!done.length) return { ready: false, tournament, event, totals: { entrants: Object.keys(ent).length, matchesDone: 0, matchesTotal: ms.length } };

  let points = 0; done.forEach((m) => { points += Number(m.scoreA) + Number(m.scoreB); });
  const agg = rcAggregate(done, has);
  const aggArr = Object.values(agg).sort((x, y) => y.pd - x.pd || y.w - x.w);
  const dominant = aggArr[0] ? { team: rcTeam(ent, aggArr[0].id), w: aggArr[0].w, l: aggArr[0].l, pd: aggArr[0].pd } : null;

  // Champion / runner-up: playoff bracket utama (round numerik tertinggi). Juara 3: round "BRONZE".
  const playoff = done.filter((m) => m.stage === "PLAYOFF");
  const mainPo = playoff.filter((m) => !/bronze/i.test(String(m.round)) && !isNaN(Number(m.round)));
  let champion = null, runnerUp = null, finalScore = "";
  if (mainPo.length) {
    const maxR = Math.max(...mainPo.map((m) => Number(m.round)));
    const fin = mainPo.filter((m) => Number(m.round) === maxR).slice(-1)[0];
    if (fin && fin.winner) {
      const loser = fin.entrantA === fin.winner ? fin.entrantB : fin.entrantA;
      champion = { team: rcTeam(ent, fin.winner), seed: (ent[fin.winner] || {}).seed || 0 };
      runnerUp = { team: rcTeam(ent, loser), seed: (ent[loser] || {}).seed || 0 };
      const wsA = fin.entrantA === fin.winner;
      finalScore = wsA ? `${fin.scoreA}-${fin.scoreB}` : `${fin.scoreB}-${fin.scoreA}`;
    }
  }
  const bronzeM = playoff.find((m) => /bronze/i.test(String(m.round)) && m.winner);
  const bronze = bronzeM ? { team: rcTeam(ent, bronzeM.winner) } : null;

  // Upset terbesar (seed pemenang < seed lawan, gap terbesar)
  let biggestUpset = null;
  done.forEach((m) => {
    if (!m.winner) return;
    const loser = m.entrantA === m.winner ? m.entrantB : m.entrantA;
    const ws = (ent[m.winner] || {}).seed || 0, ls = (ent[loser] || {}).seed || 0;
    if (ws && ls && ws < ls) {
      const gap = ls - ws;
      if (!biggestUpset || gap > biggestUpset.gap) {
        const wsA = m.entrantA === m.winner;
        biggestUpset = { winner: rcTeam(ent, m.winner), winnerSeed: ws, loser: rcTeam(ent, loser), loserSeed: ls, gap,
          score: wsA ? `${m.scoreA}-${m.scoreB}` : `${m.scoreB}-${m.scoreA}`, stage: m.stage === "PLAYOFF" ? "playoff" : "grup" };
      }
    }
  });

  // Blowout terbesar & playoff terketat
  let blowout = null, closest = null;
  done.forEach((m) => {
    const diff = Math.abs(Number(m.scoreA) - Number(m.scoreB));
    if (!blowout || diff > blowout.margin) blowout = { winner: rcTeam(ent, m.winner), score: `${m.scoreA}-${m.scoreB}`, margin: diff };
    if (m.stage === "PLAYOFF" && (!closest || diff < closest.margin)) closest = { a: rcTeam(ent, m.entrantA), b: rcTeam(ent, m.entrantB), score: `${m.scoreA}-${m.scoreB}`, margin: diff };
  });

  // Cinderella: seed terendah yang menembus playoff
  const poEntrants = new Set(); playoff.forEach((m) => { poEntrants.add(m.entrantA); poEntrants.add(m.entrantB); });
  let cinderella = null;
  poEntrants.forEach((eid) => {
    const s = (ent[eid] || {}).seed || 0; if (!s) return;
    if (!cinderella || s < cinderella.seed) cinderella = { team: rcTeam(ent, eid), seed: s };
  });

  // Juara grup
  const groups = {};
  done.filter((m) => m.stage === "GROUP").forEach((m) => { (groups[m.groupLabel] = groups[m.groupLabel] || []).push(m); });
  const groupWinners = Object.keys(groups).sort().map((g) => {
    const a = rcAggregate(groups[g], has);
    const top = Object.values(a).sort((x, y) => y.w - x.w || y.pd - x.pd)[0];
    return top ? { group: g, team: rcTeam(ent, top.id), w: top.w, pd: top.pd } : null;
  }).filter(Boolean);

  return { ready: true, tournament, event,
    totals: { entrants: Object.keys(ent).length, matchesDone: done.length, matchesTotal: ms.length, points },
    champion, runnerUp, finalScore, bronze, dominant, biggestUpset, blowout, closest, cinderella, groupWinners };
}
function rcFallback(f) {
  const L = [];
  L.push(`🏆 ${f.event.name || f.tournament.category} — Recap`);
  if (f.champion) L.push(`Juara: ${f.champion.team}${f.finalScore ? ` (final ${f.finalScore}${f.runnerUp ? " vs " + f.runnerUp.team : ""})` : ""}`);
  if (f.bronze) L.push(`Juara 3: ${f.bronze.team}`);
  if (f.biggestUpset) L.push(`Kejutan terbesar: ${f.biggestUpset.winner} menumbangkan ${f.biggestUpset.loser} (${f.biggestUpset.score})`);
  if (f.dominant) L.push(`Tim paling dominan: ${f.dominant.team} (${f.dominant.w}-${f.dominant.l}, selisih +${f.dominant.pd})`);
  if (f.cinderella && (!f.champion || f.cinderella.team !== f.champion.team)) L.push(`Cinderella: ${f.cinderella.team} tembus playoff dari seed terendah`);
  L.push(`${f.totals.matchesDone} match dimainkan, ${f.totals.points || 0} poin tercipta.`);
  const ig = L.join("\n") + "\n\n#padel #trekkr #turnamenpadel";
  return { ig, story: L.join("\n"), highlights: L.slice(1, 6), fallback: true };
}
async function rcAiWrite(facts, tone) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const prompt = `Kamu copywriter media sosial untuk platform padel Trekkr. Tulis recap turnamen dari FAKTA berikut.\nWAJIB: hanya gunakan nama, tim, skor, dan angka yang ADA di fakta. JANGAN mengarang nama/skor/statistik apa pun.\nBahasa Indonesia, gaya ${tone || "energik"}. Sebut juara, runner-up, juara 3, kejutan/upset, dan tim dominan bila ada.\nBalas HANYA JSON valid tanpa teks lain:\n{"ig":"caption Instagram maks 90 kata, ada emoji secukupnya dan 4-6 hashtag relevan diakhir","story":"recap naratif 2-3 paragraf untuk caption panjang / broadcast WhatsApp","highlights":["3-5 highlight singkat satu baris"]}\n\nFAKTA:\n${JSON.stringify(facts)}`;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: process.env.ANTHROPIC_RECAP_MODEL || "claude-sonnet-4-6", max_tokens: 1400, messages: [{ role: "user", content: prompt }] }),
    });
    const j = await r.json();
    let txt = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
    txt = txt.replace(/```json|```/g, "").trim();
    const o = JSON.parse(txt);
    if (!o.ig) return null;
    return { ig: o.ig, story: o.story || o.ig, highlights: Array.isArray(o.highlights) ? o.highlights : [], fallback: false };
  } catch (e) { console.error("rcAi:", e.message); return null; }
}
async function tRecap(body) {
  const id = body.tournamentId;
  if (!id) return respond(400, { error: "tournamentId wajib" });
  const sheets = getSheets(); await ensureTabs(sheets);
  const facts = await tRecapData(sheets, id);
  if (!facts) return respond(404, { error: "Turnamen tidak ditemukan" });
  if (!facts.ready) return respond(200, { ready: false, facts, message: "Belum ada match selesai untuk turnamen ini." });
  let recap = await rcAiWrite(facts, body.tone);
  const aiUsed = !!recap;
  if (!recap) recap = rcFallback(facts);
  return respond(200, { ready: true, facts, recap, aiUsed });
}

// ==============================================================
// RECAP TURNAMEN OTOMATIS  (template sekarang, AI headline opsional)
// ==============================================================
function recapCatName(c) {
  const map = { WD: "Women's Doubles", MD: "Men's Doubles", XD: "Mixed Doubles", WS: "Women's", MS: "Men's" };
  return map[String(c || "").toUpperCase()] || c || "";
}
async function recapList() {
  const sheets = getSheets();
  const [tRes, eRes] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_events}!A2:H` }),
  ]);
  const evMap = {};
  (eRes.data.values || []).forEach((r) => { evMap[r[0]] = { name: r[1] || "", venue: r[2] || "", date: r[3] || "" }; });
  const list = (tRes.data.values || []).map((x) => {
    const ev = evMap[x[1]] || {};
    return { tournamentId: x[0], eventId: x[1], category: x[2] || "", categoryName: recapCatName(x[2]),
      level: x[3] || "", status: x[7] || "", eventName: ev.name, venue: ev.venue, date: ev.date, createdAt: x[9] || "" };
  }).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  return respond(200, { tournaments: list });
}
async function recapAiHeadline(facts) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const prompt = `Kamu copywriter media sosial untuk platform padel "Trekkr". Dari fakta turnamen ini, buat 1 headline pendek (maksimal 6 kata, penuh energi) + 1 caption Instagram 2-3 baris (bahasa Indonesia santai, boleh emoji). Akhiri caption dengan "Rate. Compete. Rise. · trekkr.online".\nBalas HANYA JSON: {"headline":"...","caption":"..."}\n\nFAKTA:\n${JSON.stringify(facts)}`;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-haiku-4-5-20251001", max_tokens: 700, messages: [{ role: "user", content: prompt }] }),
    });
    const j = await r.json();
    let txt = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim().replace(/```json|```/g, "").trim();
    return JSON.parse(txt);
  } catch (e) { console.error("recapAi:", e.message); return null; }
}
async function recapBuild(tournamentId) {
  const sheets = getSheets();
  const [tRes, eRes, enRes, mRes, elRes] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_tournaments}!A2:J` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_events}!A2:H` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_entrants}!A2:J` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.t_matches}!A2:P` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A2:G` }),
  ]);
  const trow = (tRes.data.values || []).find((x) => x[0] === tournamentId);
  if (!trow) return respond(404, { error: "Tournament not found" });
  const eventId = trow[1], category = trow[2] || "", level = trow[3] || "";
  const ev = (eRes.data.values || []).find((x) => x[0] === eventId) || [];
  const event = { name: ev[1] || "Turnamen", venue: ev[2] || "", date: ev[3] || "", category, categoryName: recapCatName(category), level };

  // entrant map
  const emap = {};
  (enRes.data.values || []).filter((r) => r[0] === tournamentId).forEach((r) => {
    const p1 = r[2] || "", p2 = r[4] || "";
    emap[r[1]] = { label: p2 ? `${p1} / ${p2}` : p1, players: [p1, p2].filter(Boolean), seed: parseInt(r[6]) || 0 };
  });
  const lbl = (id) => (emap[id] ? emap[id].label : id || "—");

  const matches = (mRes.data.values || []).filter((r) => r[0] === tournamentId);
  const done = matches.filter((r) => r[14] === "DONE" && r[13]);

  // champion via playoff final (MAIN, round tertinggi)
  let champion = null, runnerUp = null, finalScore = null;
  const main = matches.filter((r) => r[2] === "PLAYOFF" && (r[4] || "") === "MAIN" && r[14] === "DONE" && r[13]);
  if (main.length) {
    const maxRound = Math.max(...main.map((r) => parseInt(r[5]) || 0));
    const fin = main.find((r) => (parseInt(r[5]) || 0) === maxRound);
    if (fin) { champion = fin[13]; runnerUp = fin[13] === fin[9] ? fin[10] : fin[9]; finalScore = fin[13] === fin[9] ? `${fin[11]}-${fin[12]}` : `${fin[12]}-${fin[11]}`; }
  }
  const bronzeM = matches.find((r) => r[2] === "PLAYOFF" && (r[4] || "") === "BRONZE" && r[14] === "DONE" && r[13]);
  const bronze = bronzeM ? bronzeM[13] : null;

  // MVP: kenaikan ELO terbesar di sesi event
  const sessionId = "SES_TRN_" + eventId;
  const gain = {};
  (elRes.data.values || []).forEach((r) => {
    if (r[0] === sessionId && r[1]) { gain[r[1]] = (gain[r[1]] || 0) + (parseInt(r[3]) || 0); }
  });
  let mvp = null;
  Object.keys(gain).forEach((nm) => { if (!mvp || gain[nm] > mvp.gain) mvp = { name: nm, gain: gain[nm] }; });

  // Upset terbesar: pemenang seed lebih rendah, gap terbesar
  let upset = null;
  done.forEach((r) => {
    const w = r[13], a = r[9], b = r[10], loser = w === a ? b : a;
    const sw = (emap[w] || {}).seed || 0, sl = (emap[loser] || {}).seed || 0;
    if (sw && sl && sw < sl) {
      const gapv = sl - sw, margin = Math.abs((parseInt(r[11]) || 0) - (parseInt(r[12]) || 0));
      if (!upset || gapv > upset.gap || (gapv === upset.gap && margin > upset.margin))
        upset = { winner: lbl(w), loser: lbl(loser), score: `${r[11]}-${r[12]}`, gap: gapv, margin };
    }
  });

  const teams = Object.keys(emap).length;
  const stats = {
    matches: done.length, teams,
    players: (enRes.data.values || []).filter((r) => r[0] === tournamentId).reduce((s, r) => s + [r[2], r[4]].filter(Boolean).length, 0),
    games: done.reduce((s, r) => s + (parseInt(r[11]) || 0) + (parseInt(r[12]) || 0), 0),
  };

  const recap = {
    event, finished: !!champion,
    champion: champion ? lbl(champion) : null, finalScore,
    runnerUp: runnerUp ? lbl(runnerUp) : null,
    bronze: bronze ? lbl(bronze) : null,
    mvp, upset: upset ? { winner: upset.winner, loser: upset.loser, score: upset.score } : null, stats,
  };

  // caption template baku
  const champLine = recap.champion ? `🏆 ${recap.champion} — JUARA ${event.categoryName || ""} ${event.name}!`.trim() : `📋 Recap ${event.name}`;
  let cap = champLine + "\n";
  if (recap.runnerUp) cap += `🥈 ${recap.runnerUp}\n`;
  if (recap.bronze) cap += `🥉 ${recap.bronze}\n`;
  cap += "\n";
  if (mvp) cap += `🔥 MVP: ${mvp.name} (${mvp.gain >= 0 ? "+" : ""}${mvp.gain} ELO)\n`;
  if (recap.upset) cap += `⚡ Upset: ${recap.upset.winner} kalahkan ${recap.upset.loser} ${recap.upset.score}\n`;
  cap += `\n${stats.teams} tim · ${stats.matches} match${event.venue ? " · " + event.venue : ""}\n\nRate. Compete. Rise. · trekkr.online`;
  recap.headline = recap.champion ? `${recap.champion} Juara!` : event.name;
  recap.caption = cap;

  // lapisan AI opsional
  const ai = await recapAiHeadline({ event: event.name, venue: event.venue, category: event.categoryName, champion: recap.champion, runnerUp: recap.runnerUp, bronze: recap.bronze, mvp, upset: recap.upset, stats });
  if (ai && ai.headline) recap.headline = ai.headline;
  if (ai && ai.caption) recap.caption = ai.caption;
  recap.aiUsed = !!ai;

  return respond(200, { recap });
}

// ==============================================================
// RANKED EVENT — 36-player two-phase tiered Mexicano (fixed-time)
// Ranking utama = selisih poin kumulatif; ELO global = tiebreak.
// Fase 1: 1 pool seeding. Fase 2: 3 tier (Emas/Perak/Perunggu) paralel
// di 6 court (2+2+2). Skeleton (main/istirahat + jam) dibuat di awal;
// court+partner+lawan diisi dinamis per gelombang dari klasemen.
// ==============================================================
const RE = { events: "RE_Events", players: "RE_Players", waves: "RE_Waves", matches: "RE_Matches" };
const RE_HEADERS = {
  RE_Events: ["Event_ID", "Name", "Venue", "Date", "Start_Time", "Status", "Phase", "Courts", "Match_Minutes", "P1_Waves", "P2_Waves", "Current_Wave", "Created_At", "Category"],
  RE_Players: ["Event_ID", "Player_ID", "Name", "Canonical", "Start_Elo", "Tier", "Claimed_At", "Status", "Level", "Gender"],
  RE_Waves: ["Event_ID", "Wave", "Phase", "Start_Time", "Status", "Rest_IDs"],
  RE_Matches: ["Event_ID", "Match_ID", "Wave", "Phase", "Tier", "Court", "A1", "A2", "B1", "B2", "Score_A", "Score_B", "Status", "Scorer", "Updated_At"],
};
let RE_READY = false;
let RE_QU = "";
async function reEnsureTabs(sheets) {
  if (RE_READY) return;
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const existing = (meta.data.sheets || []).map((s) => s.properties.title);
  const toCreate = Object.keys(RE_HEADERS).filter((t) => !existing.includes(t));
  if (!toCreate.length) { RE_READY = true; return; }
  await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { requests: toCreate.map((title) => ({ addSheet: { properties: { title } } })) } });
  for (const title of toCreate) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${title}!A1`, valueInputOption: "RAW", requestBody: { values: [RE_HEADERS[title]] } });
  }
  RE_READY = true;
}
async function reGet(sheets, tab, range, qu) {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${tab}!${range}`, quotaUser: (qu || RE_QU) || undefined }).catch(() => ({ data: { values: [] } }));
  return r.data.values || [];
}
// One API read for many ranges + a 5s TTL cache: collapses per-request reads
// (5 tabs -> 1 call) and lets concurrent pollers within a 5s window share it.
// Quota: "read requests/min/user" counts the single service account, so this is
// the main lever against sheets.googleapis.com rate-limit errors.
let __reCache = {};
function reCacheClear() { __reCache = {}; }
async function reBatchGet(sheets, ranges, qu, fresh) {
  const key = ranges.join("|"), now = Date.now(), hit = __reCache[key];
  if (!fresh && hit && (now - hit.t) < 5000) return hit.data.map((a) => a.map((r) => (Array.isArray(r) ? r.slice() : r)));
  const res = await sheets.spreadsheets.values.batchGet({ spreadsheetId: SHEET_ID, ranges, quotaUser: (qu || RE_QU) || undefined }).catch(() => ({ data: { valueRanges: [] } }));
  const out = ranges.map((_, i) => ((res.data.valueRanges && res.data.valueRanges[i] && res.data.valueRanges[i].values) || []));
  __reCache[key] = { t: now, data: out };
  return out.map((a) => a.map((r) => (Array.isArray(r) ? r.slice() : r)));
}
function reEventObj(row) {
  return { id: row[0], name: row[1], venue: row[2], date: row[3], startTime: row[4], status: row[5] || "phase1", phase: parseInt(row[6]) || 1, courts: parseInt(row[7]) || 6, matchMinutes: parseInt(row[8]) || 15, p1Waves: parseInt(row[9]) || 5, p2Waves: parseInt(row[10]) || 6, currentWave: parseInt(row[11]) || 0, createdAt: row[12] || "", category: row[13] || "open" };
}
function rePlayerObj(row) {
  return { eventId: row[0], id: row[1], name: row[2], canonical: row[3] || row[2], startElo: parseInt(row[4]) || 1350, tier: row[5] || "", claimedAt: row[6] || "", status: row[7] || "active", level: row[8] || "", gender: (row[9] || "M").toUpperCase() };
}
function reMatchObj(row) {
  const sa = (row[10] === "" || row[10] == null) ? null : Number(row[10]);
  const sb = (row[11] === "" || row[11] == null) ? null : Number(row[11]);
  return { eventId: row[0], matchId: row[1], wave: parseInt(row[2]) || 0, phase: parseInt(row[3]) || 1, tier: row[4] || "", court: parseInt(row[5]) || 0, a: [row[6], row[7]], b: [row[8], row[9]], scoreA: sa, scoreB: sb, status: row[12] || "pending", scorer: row[13] || "", updatedAt: row[14] || "" };
}
function reWaveObj(row) {
  return { eventId: row[0], wave: parseInt(row[1]) || 0, phase: parseInt(row[2]) || 1, startTime: row[3] || "", status: row[4] || "pending", rest: String(row[5] || "").split(",").filter(Boolean) };
}
function reMatchView(m, nameById) {
  return { matchId: m.matchId, wave: m.wave, phase: m.phase, tier: m.tier, court: m.court, status: m.status, teamA: [nameById[m.a[0]] || "?", nameById[m.a[1]] || "?"], teamB: [nameById[m.b[0]] || "?", nameById[m.b[1]] || "?"], aIds: [m.a[0], m.a[1]], bIds: [m.b[0], m.b[1]], scoreA: m.scoreA, scoreB: m.scoreB };
}
// ELO state (global) from ELO_Log rows: latest elo + cumulative matchCount per name.
function reEloStateFromRows(rows) {
  const st = {};
  for (const r of rows) {
    if (!r[1]) continue;
    const k = normName(r[1]);
    if (!st[k]) st[k] = { name: r[1], elo: 1350, matchCount: 0, hist: 0 };
    const elo = parseInt(r[2]) || 1350, w = parseInt(r[4]) || 0, l = parseInt(r[5]) || 0;
    if (r[0] !== "INITIAL") { st[k].elo = elo; st[k].matchCount += w + l; st[k].hist++; }
    else if (st[k].hist === 0) st[k].elo = elo;
  }
  return st;
}
// Even rest spread: pick `restPerWave` resters each wave, fewest-rests-first,
// avoid back-to-back rest, random tiebreak.
function reBuildRest(ids, waves, restPerWave) {
  const cnt = {}; ids.forEach((id) => (cnt[id] = 0));
  let last = new Set(); const out = [];
  for (let w = 0; w < waves; w++) {
    if (restPerWave <= 0) { out.push([]); continue; }
    const pool = ids.slice().sort((x, y) => {
      if (cnt[x] !== cnt[y]) return cnt[x] - cnt[y];
      const lx = last.has(x) ? 1 : 0, ly = last.has(y) ? 1 : 0;
      if (lx !== ly) return lx - ly;
      return Math.random() - 0.5;
    });
    const rest = pool.slice(0, restPerWave);
    rest.forEach((id) => cnt[id]++);
    last = new Set(rest); out.push(rest);
  }
  return out;
}
// Pick `need` resters from active ids: fewest rests so far rest now, avoid
// resting the same players two waves running, random tiebreak. Makes wave
// generation robust to late arrivals / no-shows / dropouts.
function reChooseRest(ids, need, restCount, lastSet) {
  if (need <= 0) return [];
  const pool = ids.slice().sort((x, y) => {
    const rx = restCount[x] || 0, ry = restCount[y] || 0;
    if (rx !== ry) return rx - ry;
    const lx = lastSet && lastSet.has(x) ? 1 : 0, ly = lastSet && lastSet.has(y) ? 1 : 0;
    if (lx !== ly) return lx - ly;
    return Math.random() - 0.5;
  });
  return pool.slice(0, need);
}
// Canonical Mexicano pairing per court: top4 -> 1+4 vs 2+3, etc.
function rePairCourts(sortedIds, courtNums) {
  const pairs = [];
  for (let c = 0; c < courtNums.length; c++) {
    const g = sortedIds.slice(c * 4, c * 4 + 4);
    if (g.length < 4) break;
    pairs.push({ court: courtNums[c], a: [g[0], g[3]], b: [g[1], g[2]] });
  }
  return pairs;
}
// Standings by cumulative point-differential (primary), optional secondary diff
// (tieMatches, e.g. phase-1 for phase-2 ordering), then global ELO.
function reStandings(matches, playerIds, eloById, phaseFilter, tieMatches) {
  const diff = {}, played = {};
  playerIds.forEach((id) => { diff[id] = 0; played[id] = 0; });
  for (const m of matches) {
    if (m.status !== "done" || m.scoreA == null || m.scoreB == null) continue;
    if (phaseFilter && m.phase !== phaseFilter) continue;
    m.a.forEach((x) => { if (diff[x] != null) { diff[x] += (m.scoreA - m.scoreB); played[x]++; } });
    m.b.forEach((x) => { if (diff[x] != null) { diff[x] += (m.scoreB - m.scoreA); played[x]++; } });
  }
  const tdiff = {};
  if (tieMatches) {
    playerIds.forEach((id) => (tdiff[id] = 0));
    for (const m of tieMatches) {
      if (m.status !== "done" || m.scoreA == null) continue;
      m.a.forEach((x) => { if (tdiff[x] != null) tdiff[x] += (m.scoreA - m.scoreB); });
      m.b.forEach((x) => { if (tdiff[x] != null) tdiff[x] += (m.scoreB - m.scoreA); });
    }
  }
  const elo = (id) => (eloById[id] != null ? eloById[id] : 1350);
  const ordered = playerIds.slice().sort((x, y) => {
    if (diff[y] !== diff[x]) return diff[y] - diff[x];
    if (tieMatches && tdiff[y] !== tdiff[x]) return tdiff[y] - tdiff[x];
    return elo(y) - elo(x);
  });
  return { ordered, diff, played };
}
function reEloByIdMap(players, eloState) {
  const m = {};
  players.forEach((p) => { const s = eloState[normName(p.canonical || p.name)]; m[p.id] = s ? s.elo : p.startElo; });
  return m;
}

async function reListEvents() {
  const sheets = getSheets(); await reEnsureTabs(sheets);
  const [evRows] = await reBatchGet(sheets, [`${RE.events}!A2:N`]);
  return respond(200, { events: evRows.map(reEventObj) }, { "Cache-Control": "no-store" });
}

async function reCreateEvent(body) {
  const sheets = getSheets(); await reEnsureTabs(sheets); reCacheClear();
  const defaultLevel = String(body.defaultLevel || "lower_bronze");
  const category = String(body.category || "open").toLowerCase(); // open|men|women|mixed
  const catGender = category === "men" ? "M" : (category === "women" ? "F" : "");
  const normGender = (g) => {
    const u = String(g || "").trim().toUpperCase();
    if (!u) return "";
    if (u === "F" || u[0] === "W" || u.startsWith("PUTRI") || u.startsWith("PEREMPUAN") || u.startsWith("CEW")) return "F";
    if (u === "M" || u[0] === "L" || u[0] === "M" || u.startsWith("PUTRA") || u.startsWith("PRIA") || u.startsWith("COW")) return "M";
    return "";
  };
  const roster = (body.players || []).map((p) => {
    if (p && typeof p === "object") return { name: String(p.name || "").trim(), level: String(p.level || "").trim(), gender: normGender(p.gender) };
    const parts = String(p || "").split("|");
    return { name: String(parts[0] || "").trim(), level: String(parts[1] || "").trim(), gender: normGender(parts[2]) };
  }).filter((x) => x.name);
  const N = roster.length;
  if (N < 4) return respond(400, { error: `Minimal 4 pemain untuk mengisi 1 court (sekarang ${N}).` });
  const courts = parseInt(body.courts) || 6;
  const matchMinutes = parseInt(body.matchMinutes) || 15;
  const p1Waves = parseInt(body.p1Waves) || 5;
  const p2Waves = parseInt(body.p2Waves) || 6;
  const startTime = normClock(body.startTime) || "13:00";
  const interval = matchMinutes + 3;
  const eventId = genId("RE");
  const now = new Date().toISOString();
  const eloRows = await reGet(sheets, TABS.elo_log, "A2:G");
  const eloState = reEloStateFromRows(eloRows);
  const playerRows = roster.map((p) => {
    const k = normName(p.name);
    const lvl = p.level || defaultLevel;
    const elo = eloState[k] ? eloState[k].elo : levelToElo(lvl);
    const g = p.gender || catGender || "M";
    return [eventId, genId("REP"), p.name, p.name, elo, "", "", "active", lvl, g];
  });
  await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${RE.events}!A:N`, valueInputOption: "USER_ENTERED", requestBody: { values: [[eventId, body.name || "Ranked Event", body.venue || "", body.date || "", startTime, "phase1", 1, courts, matchMinutes, p1Waves, p2Waves, 0, now, category]] } });
  await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${RE.players}!A:J`, valueInputOption: "USER_ENTERED", requestBody: { values: playerRows } });
  // Seed an INITIAL ELO_Log row for anyone new to the global system, so their
  // first match is rated from their level floor (not the 1350 default).
  const seen = new Set();
  const initRows = [];
  playerRows.forEach((r) => {
    const k = normName(r[2]);
    if (eloState[k] || seen.has(k)) return;
    seen.add(k);
    initRows.push(["INITIAL", r[2], r[4], 0, 0, 0, now]);
  });
  if (initRows.length) await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED", requestBody: { values: initRows } });
  await reRegisterGlobals(sheets, playerRows.map((r) => ({ name: r[2], gender: r[9] }))).catch((e) => console.error("re globals:", e));
  const waveRows = [];
  for (let w = 0; w < p1Waves; w++) waveRows.push([eventId, w + 1, 1, addMinutesToTime(startTime, w * interval), "pending", ""]);
  await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${RE.waves}!A:F`, valueInputOption: "USER_ENTERED", requestBody: { values: waveRows } });
  return respond(200, { eventId, name: body.name || "Ranked Event", category, courts, matchMinutes, p1Waves, p2Waves, totalWaves: p1Waves + p2Waves, players: playerRows.map(rePlayerObj) });
}

// Register event participants into the global Players tab if they're not there
// yet, so their results show a real profile (gender) on trekkr.online.
async function reRegisterGlobals(sheets, people) {
  if (!people || !people.length) return;
  const pRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A2:A` }).catch(() => ({ data: { values: [] } }));
  const have = new Set((pRes.data.values || []).map((r) => normName(r[0])));
  const now = new Date().toISOString();
  const seen = new Set();
  const rows = [];
  for (const p of people) {
    const k = normName(p.name);
    if (!k || have.has(k) || seen.has(k)) continue;
    seen.add(k);
    rows.push([p.name, "", "FALSE", p.name, (p.gender || "M").toUpperCase(), "", "", "", now]);
  }
  if (rows.length) await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.players}!A:I`, valueInputOption: "USER_ENTERED", requestBody: { values: rows } });
}

async function reGenerateWave(eventId, body) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:gen:" + eventId;
  const [evRows, allPRows, wRowsAll, mRowsAll, eloRows] = await reBatchGet(sheets,
    [`${RE.events}!A2:N`, `${RE.players}!A2:J`, `${RE.waves}!A2:F`, `${RE.matches}!A2:O`, `${TABS.elo_log}!A2:G`], null, true);
  const ei = evRows.findIndex((r) => r[0] === eventId);
  if (ei < 0) return respond(404, { error: "Event not found" });
  const ev = reEventObj(evRows[ei]);
  if (ev.status === "done") return respond(400, { error: "Event sudah selesai." });
  const players = allPRows.filter((r) => r[0] === eventId).map(rePlayerObj);
  const matches = mRowsAll.filter((r) => r[0] === eventId).map(reMatchObj);
  let waves = wRowsAll.filter((r) => r[0] === eventId).map(reWaveObj);
  const eloState = reEloStateFromRows(eloRows);
  const eloById = reEloByIdMap(players, eloState);
  const active = players.filter((p) => p.status !== "withdrawn");

  if (ev.currentWave > 0) {
    const cur = matches.filter((m) => m.wave === ev.currentWave);
    if (cur.length && cur.some((m) => m.status !== "done")) return respond(409, { error: `Gelombang ${ev.currentWave} belum lengkap skornya.` });
  }
  const totalWaves = ev.p1Waves + ev.p2Waves;
  if (ev.currentWave >= totalWaves) return respond(400, { error: "Semua gelombang sudah dibuat." });
  if (active.length < 4) return respond(400, { error: `Pemain aktif hanya ${active.length}. Minimal 4 untuk membuat gelombang.` });

  // rest balance: how many waves each player has sat out so far (active only),
  // plus who sat out the previous wave (to avoid back-to-back rest).
  const playedCount = {}; players.forEach((p) => (playedCount[p.id] = 0));
  matches.forEach((m) => [...m.a, ...m.b].forEach((id) => { if (playedCount[id] != null) playedCount[id]++; }));
  const restCount = {}; players.forEach((p) => (restCount[p.id] = Math.max(0, ev.currentWave - (playedCount[p.id] || 0))));
  const prevPlayed = new Set(); matches.filter((m) => m.wave === ev.currentWave).forEach((m) => [...m.a, ...m.b].forEach((id) => prevPlayed.add(id)));
  const lastResters = new Set(active.filter((p) => !prevPlayed.has(p.id)).map((p) => p.id));

  let phase = ev.phase, cutJustHappened = false;
  const tierOf = {}; players.forEach((p) => { if (p.tier) tierOf[p.id] = p.tier; });

  // CUT to phase 2 after the last phase-1 wave: tier only ACTIVE players.
  if (phase === 1 && ev.currentWave >= ev.p1Waves) {
    const act = active.slice();
    // Promotion/relegation by WINS in the seeding phase: most seeding-phase
    // wins climbs to the top tier, fewest drops to the bottom. Cumulative
    // point-differential then global ELO break ties.
    const win = {}, dif = {}; act.forEach((p) => { win[p.id] = 0; dif[p.id] = 0; });
    matches.forEach((m) => {
      if (m.phase !== 1 || m.status !== "done" || m.scoreA == null || m.scoreB == null) return;
      const aw = m.scoreA > m.scoreB, bw = m.scoreB > m.scoreA;
      m.a.forEach((x) => { if (win[x] != null) { dif[x] += m.scoreA - m.scoreB; if (aw) win[x]++; } });
      m.b.forEach((x) => { if (win[x] != null) { dif[x] += m.scoreB - m.scoreA; if (bw) win[x]++; } });
    });
    const eloAt = (id) => (eloById[id] != null ? eloById[id] : 1350);
    const orderedCut = act.map((p) => p.id).sort((x, y) => (win[y] - win[x]) || (dif[y] - dif[x]) || (eloAt(y) - eloAt(x)));
    // Adaptive tier count (5 players per court): 3 tiers once there are enough
    // players & courts, 2 for a 10-player/2-court event, and a single pool
    // (no tier badge) for the smallest 5-player/1-court event. Bounded by both
    // the player count and the available courts so no tier is left empty.
    const nTiers = Math.max(1, Math.min(3, Math.floor(act.length / 5), ev.courts));
    const tierCodes = nTiers >= 3 ? ["Emas", "Perak", "Perunggu"] : (nTiers === 2 ? ["Emas", "Perunggu"] : [""]);
    const per = Math.floor(act.length / nTiers) || 1;
    orderedCut.forEach((id, i) => { tierOf[id] = tierCodes[Math.min(nTiers - 1, Math.floor(i / per))]; });
    const outP = allPRows.map((r) => { const c = r.slice(); while (c.length < 10) c.push(""); if (r[0] === eventId && tierOf[r[1]]) c[5] = tierOf[r[1]]; return c.slice(0, 10); });
    if (outP.length) await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${RE.players}!A2:J${outP.length + 1}`, valueInputOption: "USER_ENTERED", requestBody: { values: outP } });
    const interval = ev.matchMinutes + 3;
    const lastP1Wave = waves.find((w) => w.wave === ev.p1Waves);
    const baseTime = lastP1Wave ? addMinutesToTime(lastP1Wave.startTime, interval) : addMinutesToTime(ev.startTime, ev.p1Waves * interval);
    const newWaveRows = [];
    for (let w = 0; w < ev.p2Waves; w++) newWaveRows.push([eventId, ev.p1Waves + w + 1, 2, addMinutesToTime(baseTime, w * interval), "pending", ""]);
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${RE.waves}!A:F`, valueInputOption: "USER_ENTERED", requestBody: { values: newWaveRows } });
    waves = waves.concat(newWaveRows.map(reWaveObj));
    phase = 2; cutJustHappened = true;
  }

  const nextWaveNum = ev.currentWave + 1;
  const wave = waves.find((w) => w.wave === nextWaveNum);
  if (!wave) return respond(400, { error: `Slot gelombang ${nextWaveNum} tidak ditemukan.` });
  phase = wave.phase;
  const matchRows = []; const nowGen = new Date().toISOString();
  if (phase === 1) {
    const ids = active.map((p) => p.id);
    const courtsRun = Math.min(ev.courts, Math.floor(ids.length / 4));
    const need = ids.length - courtsRun * 4;
    const restS = new Set(reChooseRest(ids, need, restCount, lastResters));
    const playing = ids.filter((id) => !restS.has(id));
    const st = reStandings(matches, playing, eloById, 1);
    const courtNums = Array.from({ length: courtsRun }, (_, i) => i + 1);
    rePairCourts(st.ordered, courtNums).forEach((pr) => matchRows.push([eventId, genId("REM"), nextWaveNum, 1, "", pr.court, pr.a[0], pr.a[1], pr.b[0], pr.b[1], "", "", "pending", "", nowGen]));
  } else {
    const tieMatches = matches.filter((m) => m.phase === 1);
    // Tiers actually present among active players (top -> bottom). If none were
    // assigned (smallest single-court event) run one pool with no tier badge.
    let tiers = ["Emas", "Perak", "Perunggu"].filter((t) => active.some((p) => tierOf[p.id] === t));
    const single = tiers.length === 0;
    if (single) tiers = [""];
    const cpt = Math.max(1, Math.floor(ev.courts / tiers.length));
    let courtBase = 0;
    tiers.forEach((t) => {
      const ids = active.filter((p) => (single ? true : tierOf[p.id] === t)).map((p) => p.id);
      const courtsRun = Math.min(cpt, Math.floor(ids.length / 4));
      if (courtsRun < 1) return;
      const need = ids.length - courtsRun * 4;
      const restS = new Set(reChooseRest(ids, need, restCount, lastResters));
      const playing = ids.filter((id) => !restS.has(id));
      const st = reStandings(matches, playing, eloById, 2, tieMatches);
      const courtsForTier = Array.from({ length: courtsRun }, (_, i) => courtBase + i + 1);
      courtBase += courtsRun;
      rePairCourts(st.ordered, courtsForTier).forEach((pr) => matchRows.push([eventId, genId("REM"), nextWaveNum, 2, t, pr.court, pr.a[0], pr.a[1], pr.b[0], pr.b[1], "", "", "pending", "", nowGen]));
    });
  }
  if (!matchRows.length) return respond(400, { error: "Tidak ada pemain aktif yang cukup untuk membentuk court di gelombang ini." });
  await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${RE.matches}!A:O`, valueInputOption: "USER_ENTERED", requestBody: { values: matchRows } });
  const erow = evRows[ei].slice(); while (erow.length < 14) erow.push("");
  erow[5] = phase === 2 ? "phase2" : "phase1"; erow[6] = phase; erow[11] = nextWaveNum;
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${RE.events}!A${ei + 2}:N${ei + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [erow.slice(0, 14)] } });
  const nameById = {}; players.forEach((p) => (nameById[p.id] = p.name));
  reCacheClear();
  return respond(200, { wave: nextWaveNum, phase, cut: cutJustHappened, startTime: wave.startTime, matches: matchRows.map((r) => reMatchView(reMatchObj(r), nameById)) });
}

async function reRoster(eventId, body) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:roster:" + eventId;
  const action = String(body.action || "");
  const pRows = await reGet(sheets, RE.players, "A2:J");
  if (action === "add") {
    const name = String(body.name || "").trim();
    if (!name) return respond(400, { error: "Nama wajib." });
    const evRows = await reGet(sheets, RE.events, "A2:N");
    const evRow = evRows.find((r) => r[0] === eventId);
    if (!evRow) return respond(404, { error: "Event not found" });
    const ev = reEventObj(evRow);
    const eloRows = await reGet(sheets, TABS.elo_log, "A2:G");
    const eloState = reEloStateFromRows(eloRows);
    const level = String(body.level || "lower_bronze");
    const elo = eloState[normName(name)] ? eloState[normName(name)].elo : levelToElo(level);
    const gender = (String(body.gender || (ev.category === "men" ? "M" : ev.category === "women" ? "F" : "M")).toUpperCase()[0] === "F") ? "F" : "M";
    let tier = "";
    if (ev.phase >= 2) tier = body.tier || "Perunggu"; // late arrival in phase 2 joins a tier
    const row = [eventId, genId("REP"), name, name, elo, tier, "", "active", level, gender];
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${RE.players}!A:J`, valueInputOption: "USER_ENTERED", requestBody: { values: [row] } });
    if (!eloState[normName(name)]) await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED", requestBody: { values: [["INITIAL", name, elo, 0, 0, 0, new Date().toISOString()]] } });
    await reRegisterGlobals(sheets, [{ name, gender }]).catch((e) => console.error("re globals:", e));
    reCacheClear();
    return respond(200, { ok: true, player: rePlayerObj(row) });
  }
  const abs = pRows.findIndex((r) => r[0] === eventId && r[1] === body.playerId);
  if (abs < 0) return respond(404, { error: "Pemain tidak ditemukan" });
  const row = pRows[abs].slice(); while (row.length < 10) row.push("");
  if (action === "withdraw") row[7] = "withdrawn";
  else if (action === "reactivate") row[7] = "active";
  else if (action === "setlevel") { row[8] = String(body.level || row[8]); row[4] = levelToElo(row[8]); }
  else if (action === "setgender") { row[9] = (String(body.gender || "").toUpperCase()[0] === "F") ? "F" : "M"; }
  else return respond(400, { error: "action tidak dikenal (add/withdraw/reactivate/setlevel/setgender)" });
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${RE.players}!A${abs + 2}:J${abs + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [row.slice(0, 10)] } });
  reCacheClear();
  return respond(200, { ok: true, player: rePlayerObj(row) });
}

async function reSwapPlayer(eventId, body) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:swap:" + eventId;
  const { matchId, outPlayerId, inPlayerId } = body;
  if (!matchId || !outPlayerId || !inPlayerId) return respond(400, { error: "matchId, outPlayerId, inPlayerId wajib." });
  if (outPlayerId === inPlayerId) return respond(400, { error: "Pemain keluar & masuk sama." });
  const [mRows, pRows] = await reBatchGet(sheets, [`${RE.matches}!A2:O`, `${RE.players}!A2:J`], null, true);
  const idx = mRows.findIndex((r) => r[0] === eventId && r[1] === matchId);
  if (idx < 0) return respond(404, { error: "Match tidak ditemukan." });
  const m = reMatchObj(mRows[idx]);
  if (m.status === "done") return respond(409, { error: "Match sudah ada skornya, tidak bisa diganti." });
  const players = pRows.filter((r) => r[0] === eventId).map(rePlayerObj);
  const inP = players.find((p) => p.id === inPlayerId);
  if (!inP) return respond(404, { error: "Pemain pengganti tidak ditemukan." });
  if (inP.status === "withdrawn") return respond(400, { error: "Pengganti berstatus withdrawn. Aktifkan dulu." });
  const sameWave = mRows.filter((r) => r[0] === eventId && parseInt(r[2]) === m.wave).map(reMatchObj);
  const clash = sameWave.find((x) => x.matchId !== matchId && [...x.a, ...x.b].includes(inPlayerId));
  if (clash) return respond(409, { error: `Pengganti sudah main di court ${clash.court} gelombang ini.` });
  const row = mRows[idx].slice(); while (row.length < 15) row.push("");
  let pos = -1;[6, 7, 8, 9].forEach((c) => { if (row[c] === outPlayerId) pos = c; });
  if (pos < 0) return respond(400, { error: "Pemain yang diganti tidak ada di match ini." });
  row[pos] = inPlayerId;
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${RE.matches}!A${idx + 2}:O${idx + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [row.slice(0, 15)] } });
  reCacheClear();
  const nameById = {}; players.forEach((p) => (nameById[p.id] = p.name));
  return respond(200, { ok: true, match: reMatchView(reMatchObj(row), nameById) });
}

// Delete data rows (row 2+) whose column `colIdx` equals `matchVal`, bottom-up
// via deleteDimension (safe, no full-sheet rewrite). Returns count deleted.
async function reDeleteMatching(sheets, sheetId, tabTitle, range, colIdx, matchVal) {
  const rows = await reGet(sheets, tabTitle, range);
  const dels = [];
  rows.forEach((r, i) => { if ((r[colIdx] || "") === matchVal) dels.push(i + 1); }); // i+1: header is sheet row 1 (index 0)
  if (!dels.length) return 0;
  dels.sort((a, b) => b - a);
  const requests = dels.map((rowIndex) => ({ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: rowIndex, endIndex: rowIndex + 1 } } }));
  await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { requests } });
  return dels.length;
}

// Cleanup tool. body: { elo (default true), venue, event }.
// elo   -> remove this event's ELO_Log rows (session SES_RE_<id>) so global ELO is restored
// venue -> remove this event's rows from the venue weekly log
// event -> delete all RE_* rows for this event
async function rePurge(eventId, body) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:purge:" + eventId;
  const opt = body || {};
  const doElo = opt.elo !== false, doVenue = !!opt.venue, doEvent = !!opt.event;
  const removed = { elo: 0, venue: 0, events: 0, players: 0, waves: 0, matches: 0 };
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const idOf = (t) => { const s = (meta.data.sheets || []).find((x) => x.properties.title === t); return s ? s.properties.sheetId : null; };
  if (doElo) {
    const id = idOf(TABS.elo_log);
    if (id != null) removed.elo = await reDeleteMatching(sheets, id, TABS.elo_log, "A2:G", 0, "SES_RE_" + eventId);
  }
  if (doVenue) {
    const evRows = await reGet(sheets, RE.events, "A2:N");
    const ev = evRows.find((r) => r[0] === eventId);
    // Clear rows from whichever tab this event wrote to — the real Venue or the
    // fallback (event-name) tab used when no Venue was set.
    if (ev) { try { await writeTournamentVenueRows(sheets, reVenueLabel(reEventObj(ev)), [], "RE_" + eventId); removed.venue = 1; } catch (e) { console.error("venue purge:", e); } }
  }
  if (doEvent) {
    for (const [tab, range, key] of [[RE.matches, "A2:O", "matches"], [RE.waves, "A2:F", "waves"], [RE.players, "A2:J", "players"], [RE.events, "A2:N", "events"]]) {
      const id = idOf(tab);
      if (id != null) removed[key] = await reDeleteMatching(sheets, id, tab, range, 0, eventId);
    }
  }
  reCacheClear();
  return respond(200, { ok: true, removed });
}

// Recompute this event's ELO accurately so the player passports are correct:
// purge the event's existing ELO rows, seed INITIAL at each new player's level
// floor, then replay every finished match in time order with the proper base.
async function reRebuildElo(eventId) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:rebuild:" + eventId;
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const idOf = (t) => { const s = (meta.data.sheets || []).find((x) => x.properties.title === t); return s ? s.properties.sheetId : null; };
  const eloId = idOf(TABS.elo_log);
  let purged = 0;
  if (eloId != null) purged = await reDeleteMatching(sheets, eloId, TABS.elo_log, "A2:G", 0, "SES_RE_" + eventId);
  const [pRows, mRows, eloRows] = await reBatchGet(sheets, [`${RE.players}!A2:J`, `${RE.matches}!A2:O`, `${TABS.elo_log}!A2:G`], null, true);
  const players = pRows.filter((r) => r[0] === eventId).map(rePlayerObj);
  const nameById = {}, startById = {}; players.forEach((p) => { nameById[p.id] = p.canonical || p.name; startById[p.id] = p.startElo; });
  const eloState = reEloStateFromRows(eloRows);
  const now = new Date().toISOString();
  const base = {}, mc = {}, initRows = [];
  const ensure = (id) => {
    if (base[id] != null) return;
    const nm = nameById[id] || id; const s = eloState[normName(nm)];
    if (s) { base[id] = s.elo; mc[id] = s.matchCount; }
    else { base[id] = startById[id] != null ? startById[id] : 1350; mc[id] = 0; initRows.push(["INITIAL", nm, base[id], 0, 0, 0, now]); }
  };
  const matches = mRows.filter((r) => r[0] === eventId).map(reMatchObj).filter((m) => m.status === "done" && m.scoreA != null);
  matches.sort((a, b) => (a.updatedAt || "").localeCompare(b.updatedAt || "") || a.wave - b.wave || a.court - b.court);
  const sess = "SES_RE_" + eventId;
  const replay = [];
  for (const m of matches) {
    const ids = [m.a[0], m.a[1], m.b[0], m.b[1]];
    ids.forEach(ensure);
    const P = ids.map((id) => ({ name: nameById[id] || id, elo: base[id], matchCount: mc[id] }));
    const res = rmCalcElo(P[0], P[1], P[2], P[3], m.scoreA, m.scoreB);
    const ts = m.updatedAt || now;
    res.forEach((r, i) => { const id = ids[i]; base[id] = r.newElo; mc[id] += (r.w + r.l); replay.push([sess, P[i].name, r.newElo, r.delta, r.w, r.l, ts]); });
  }
  const out = initRows.concat(replay);
  if (out.length) await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED", requestBody: { values: out } });
  reCacheClear();
  return respond(200, { ok: true, purgedWrongRows: purged, seededInitial: initRows.length, ratedMatches: replay.length, matches: matches.length });
}

async function reSubmitScore(eventId, body) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:score:" + eventId;
  const matchId = body.matchId;
  const scoreA = Math.max(0, Math.round(Number(body.scoreA)));
  const scoreB = Math.max(0, Math.round(Number(body.scoreB)));
  if (!matchId || isNaN(scoreA) || isNaN(scoreB)) return respond(400, { error: "matchId, scoreA, scoreB wajib." });
  const [mRows, pRows, eloRows] = await reBatchGet(sheets,
    [`${RE.matches}!A2:O`, `${RE.players}!A2:J`, `${TABS.elo_log}!A2:G`], null, true);
  const idx = mRows.findIndex((r) => r[0] === eventId && r[1] === matchId);
  if (idx < 0) return respond(404, { error: "Match not found" });
  const m = reMatchObj(mRows[idx]);
  const players = pRows.filter((r) => r[0] === eventId).map(rePlayerObj);
  const nameById = {}; players.forEach((p) => (nameById[p.id] = p.canonical || p.name));
  const pById = {}; players.forEach((p) => (pById[p.id] = p.startElo));
  const eloState = reEloStateFromRows(eloRows);
  const getP = (id) => {
    const nm = nameById[id] || id;
    const s = eloState[normName(nm)];
    const startById = pById[id];
    const base = s ? s.elo : (startById != null ? startById : 1350);
    return { name: nm, elo: base, matchCount: s ? s.matchCount : 0 };
  };
  const now = new Date().toISOString();
  const appended = [];
  try {
    const P = [getP(m.a[0]), getP(m.a[1]), getP(m.b[0]), getP(m.b[1])];
    const res = rmCalcElo(P[0], P[1], P[2], P[3], scoreA, scoreB);
    const sess = "SES_RE_" + eventId;
    res.forEach((r, i) => appended.push([sess, P[i].name, r.newElo, r.delta, r.w, r.l, now]));
  } catch (e) { console.error("re elo:", e); }
  if (appended.length) await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${TABS.elo_log}!A:G`, valueInputOption: "USER_ENTERED", requestBody: { values: appended } });
  const rowNum = idx + 2;
  const updated = [eventId, m.matchId, m.wave, m.phase, m.tier, m.court, m.a[0], m.a[1], m.b[0], m.b[1], scoreA, scoreB, "done", body.scorer || "", now];
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${RE.matches}!A${rowNum}:O${rowNum}`, valueInputOption: "USER_ENTERED", requestBody: { values: [updated] } });
  const waveMatches = mRows.filter((r) => r[0] === eventId && parseInt(r[2]) === m.wave).map(reMatchObj);
  const remaining = waveMatches.filter((x) => x.matchId !== m.matchId && x.status !== "done").length;
  const waveComplete = remaining === 0;
  let eventDone = false;
  if (waveComplete) {
    const evRows = await reGet(sheets, RE.events, "A2:N");
    const ei = evRows.findIndex((r) => r[0] === eventId);
    if (ei >= 0) {
      const ev = reEventObj(evRows[ei]);
      if (ev.currentWave >= ev.p1Waves + ev.p2Waves) {
        const row = evRows[ei].slice(); while (row.length < 14) row.push(""); row[5] = "done";
        await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${RE.events}!A${ei + 2}:N${ei + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [row.slice(0, 14)] } });
        eventDone = true;
      }
      // Sync this event's finished matches into the venue weekly log (idempotent)
      // so results reach player passports. Always runs — if no Venue was set we
      // file under a fallback label (event name) without registering it publicly.
      {
        try {
          const allDone = mRows.filter((r) => r[0] === eventId).map(reMatchObj);
          allDone.push({ ...m, scoreA, scoreB, status: "done" }); // include the just-saved one
          const vrows = reVenueRows(ev, players, allDone);
          const named = !!(ev.venue && ev.venue.trim());
          if (vrows.length) await writeTournamentVenueRows(sheets, reVenueLabel(ev), vrows, "RE_" + eventId, { register: named });
        } catch (e) { console.error("re venue sync:", e); }
      }
    }
  }
  reCacheClear();
  return respond(200, { ok: true, matchId, scoreA, scoreB, waveComplete, eventDone });
}

// End an event early: lock the current standings as the final ranking/champion
// and stop further waves. ELO is NOT recomputed here — every scored match has
// already been rated into ELO_Log live by reSubmitScore, so ending just closes
// the event and does a final idempotent sync of scored matches to the venue log.
async function reFinishEvent(eventId) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:finish:" + eventId;
  const [evRows, pRows, mRows] = await reBatchGet(sheets, [`${RE.events}!A2:N`, `${RE.players}!A2:J`, `${RE.matches}!A2:O`], null, true);
  const ei = evRows.findIndex((r) => r[0] === eventId);
  if (ei < 0) return respond(404, { error: "Event not found" });
  const ev = reEventObj(evRows[ei]);
  const players = pRows.filter((r) => r[0] === eventId).map(rePlayerObj);
  const doneMatches = mRows.filter((r) => r[0] === eventId).map(reMatchObj).filter((m) => m.status === "done");
  if (ev.status !== "done") {
    const row = evRows[ei].slice(); while (row.length < 14) row.push(""); row[5] = "done";
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${RE.events}!A${ei + 2}:N${ei + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [row.slice(0, 14)] } });
  }
  try {
    const vrows = reVenueRows(ev, players, doneMatches);
    const named = !!(ev.venue && ev.venue.trim());
    if (vrows.length) await writeTournamentVenueRows(sheets, reVenueLabel(ev), vrows, "RE_" + eventId, { register: named });
  } catch (e) { console.error("re finish venue:", e); }
  reCacheClear();
  return respond(200, { ok: true, status: "done", scored: doneMatches.length, venue: reVenueLabel(ev) });
}

// Build venue weekly-log rows (13-col per-player-gender layout) from finished event matches.
// Where a Ranked Event's results are filed on player passports. Prefer the
// event's Venue; if it was left blank fall back to the event name (or a generic
// label) so results still land in a Venue_ tab and show up in passport history.
function reVenueLabel(ev) {
  const v = (ev.venue || "").trim(); if (v) return v;
  const n = (ev.name || "").trim(); return n || "Ranked Event";
}
function reVenueRows(event, players, matches) {
  const nameById = {}, genderById = {};
  players.forEach((p) => { nameById[p.id] = p.name; genderById[p.id] = p.gender || "M"; });
  const wk = `W${getWeekNumber(new Date())}`;
  const date = event.date || new Date().toISOString().split("T")[0];
  const seen = new Set();
  const out = [];
  matches.forEach((m) => {
    if (m.status !== "done" || m.scoreA == null || m.scoreB == null) return;
    if (seen.has(m.matchId)) return; seen.add(m.matchId);
    // Per-player genders straight from the roster — Mixed events are now written slot-by-slot.
    const genders = [m.a[0], m.a[1], m.b[0], m.b[1]].map((id) => toGender(genderById[id], "M"));
    out.push(buildVenueRow({
      week: wk, date, p1t1: nameById[m.a[0]] || "", p2t1: nameById[m.a[1]] || "",
      p1t2: nameById[m.b[0]] || "", p2t2: nameById[m.b[1]] || "",
      scoreT1: m.scoreA, scoreT2: m.scoreB, genders, source: "RE_" + event.id,
    }));
  });
  return out;
}

async function reScorerView(eventId, set) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:scorer:" + String(set || "A").toUpperCase() + ":" + eventId;
  const [evRows, pRows, mRows] = await reBatchGet(sheets, [`${RE.events}!A2:N`, `${RE.players}!A2:J`, `${RE.matches}!A2:O`]);
  const ev = evRows.find((r) => r[0] === eventId); if (!ev) return respond(404, { error: "Event not found" });
  const event = reEventObj(ev);
  const players = pRows.filter((r) => r[0] === eventId).map(rePlayerObj);
  const nameById = {}; players.forEach((p) => (nameById[p.id] = p.name));
  const matches = mRows.filter((r) => r[0] === eventId).map(reMatchObj);
  const cur = matches.filter((m) => m.wave === event.currentWave);
  const doneAll = cur.filter((m) => m.status === "done").length;
  const half = Math.floor(event.courts / 2);
  const S = String(set || "A").toUpperCase();
  const filt = S === "A" ? (c) => c <= half : (c) => c > half;
  const mine = cur.filter((m) => filt(m.court)).sort((a, b) => a.court - b.court).map((m) => reMatchView(m, nameById));
  return respond(200, {
    event: { id: event.id, name: event.name, currentWave: event.currentWave, phase: event.phase, matchMinutes: event.matchMinutes },
    set: S, courts: S === "A" ? `1-${half}` : `${half + 1}-${event.courts}`,
    progress: { done: doneAll, total: cur.length },
    matches: mine,
    canGenerateNext: cur.length > 0 && doneAll === cur.length && event.currentWave < event.p1Waves + event.p2Waves,
  }, { "Cache-Control": "no-store" });
}

async function rePlayerView(eventId, playerId) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:p:" + playerId;
  const [evRows, pRows, wRows, mRows, eloRows] = await reBatchGet(sheets, [`${RE.events}!A2:N`, `${RE.players}!A2:J`, `${RE.waves}!A2:F`, `${RE.matches}!A2:O`, `${TABS.elo_log}!A2:G`]);
  const ev = evRows.find((r) => r[0] === eventId); if (!ev) return respond(404, { error: "Event not found" });
  const event = reEventObj(ev);
  const players = pRows.filter((r) => r[0] === eventId).map(rePlayerObj);
  const me = players.find((p) => p.id === playerId); if (!me) return respond(404, { error: "Pemain tidak ditemukan" });
  const nameById = {}; players.forEach((p) => (nameById[p.id] = p.name));
  const matches = mRows.filter((r) => r[0] === eventId).map(reMatchObj);
  const waves = wRows.filter((r) => r[0] === eventId).map(reWaveObj).sort((a, b) => a.wave - b.wave);
  const eloState = reEloStateFromRows(eloRows);
  const eloById = reEloByIdMap(players, eloState);
  const generated = new Set(matches.map((m) => m.wave));
  const sched = waves.map((w) => {
    const mm = matches.find((m) => m.wave === w.wave && (m.a.includes(playerId) || m.b.includes(playerId)));
    if (mm) {
      const onA = mm.a.includes(playerId);
      const partner = (onA ? mm.a : mm.b).find((x) => x !== playerId);
      const opp = onA ? mm.b : mm.a;
      const myScore = onA ? mm.scoreA : mm.scoreB, oppScore = onA ? mm.scoreB : mm.scoreA;
      return { wave: w.wave, phase: w.phase, time: w.startTime, rest: false, court: mm.court, tier: mm.tier, partner: nameById[partner] || "?", opponents: opp.map((x) => nameById[x] || "?"), status: mm.status, myScore, oppScore };
    }
    // generated wave but I'm not in it -> I rested; not generated yet -> scheduled
    if (generated.has(w.wave)) return { wave: w.wave, phase: w.phase, time: w.startTime, rest: true, court: null, status: "rest" };
    return { wave: w.wave, phase: w.phase, time: w.startTime, rest: false, court: null, status: "scheduled" };
  });
  const next = me.status === "withdrawn" ? null : sched.find((s) => !s.rest && s.status !== "done" && s.status !== "rest");
  const statPhase = event.phase >= 2 ? 2 : 1;
  const tieM = event.phase >= 2 ? matches.filter((m) => m.phase === 1) : null;
  const stAll = reStandings(matches, players.map((p) => p.id), eloById, statPhase, tieM);
  let ord = [];
  if (event.phase >= 2 && players.some((p) => p.tier)) {
    for (const t of ["Emas", "Perak", "Perunggu"]) {
      const ids = players.filter((p) => p.tier === t).map((p) => p.id);
      const s = reStandings(matches, ids, eloById, 2, tieM);
      ord = ord.concat(s.ordered.map((id) => ({ id, tier: t })));
    }
  } else {
    ord = stAll.ordered.map((id) => ({ id, tier: "" }));
  }
  const inOrd = new Set(ord.map((o) => o.id));
  stAll.ordered.filter((id) => !inOrd.has(id)).forEach((id) => ord.push({ id, tier: "" }));
  const statusById = {}; players.forEach((p) => (statusById[p.id] = p.status));
  const ranking = ord.map((o, i) => ({ rank: i + 1, playerId: o.id, name: nameById[o.id], tier: o.tier, diff: stAll.diff[o.id] || 0, me: o.id === playerId, withdrawn: statusById[o.id] === "withdrawn" }));
  const myRank = ranking.findIndex((r) => r.me) + 1;
  return respond(200, {
    event: { id: event.id, name: event.name, status: event.status, phase: event.phase, startTime: event.startTime },
    me: { id: me.id, name: me.name, tier: me.tier, elo: eloById[me.id], diff: stAll.diff[playerId] || 0, played: stAll.played[playerId] || 0, rank: myRank, scopeSize: players.length, status: me.status, level: me.level },
    next: next || null, schedule: sched, ranking,
  }, { "Cache-Control": "no-store" });
}

async function reRanking(eventId) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:rank:" + eventId;
  const [evRows, pRows, mRows, eloRows] = await reBatchGet(sheets, [`${RE.events}!A2:N`, `${RE.players}!A2:J`, `${RE.matches}!A2:O`, `${TABS.elo_log}!A2:G`]);
  const ev = evRows.find((r) => r[0] === eventId); if (!ev) return respond(404, { error: "Event not found" });
  const event = reEventObj(ev);
  const players = pRows.filter((r) => r[0] === eventId).map(rePlayerObj);
  const nameById = {}; players.forEach((p) => (nameById[p.id] = p.name));
  const matches = mRows.filter((r) => r[0] === eventId).map(reMatchObj);
  const eloState = reEloStateFromRows(eloRows);
  const eloById = reEloByIdMap(players, eloState);
  const phaseForStats = event.phase >= 2 ? 2 : 1;
  const tieM = event.phase >= 2 ? matches.filter((m) => m.phase === 1) : null;
  const stAll = reStandings(matches, players.map((p) => p.id), eloById, phaseForStats, tieM);
  let ordered = [];
  if (event.phase >= 2 && players.some((p) => p.tier)) {
    for (const t of ["Emas", "Perak", "Perunggu"]) {
      const ids = players.filter((p) => p.tier === t).map((p) => p.id);
      const st = reStandings(matches, ids, eloById, 2, tieM);
      ordered = ordered.concat(st.ordered.map((id) => ({ id, tier: t })));
    }
  } else {
    ordered = stAll.ordered.map((id) => ({ id, tier: "" }));
  }
  const inOrd = new Set(ordered.map((o) => o.id));
  stAll.ordered.filter((id) => !inOrd.has(id)).forEach((id) => ordered.push({ id, tier: "" }));
  const statusById = {}; players.forEach((p) => (statusById[p.id] = p.status));
  const ranking = ordered.map((o, i) => ({ rank: i + 1, playerId: o.id, name: nameById[o.id], tier: o.tier, diff: stAll.diff[o.id] || 0, played: stAll.played[o.id] || 0, elo: eloById[o.id] || 1350, withdrawn: statusById[o.id] === "withdrawn" }));
  return respond(200, { event: { id: event.id, name: event.name, status: event.status, phase: event.phase }, ranking, final: event.status === "done" }, { "Cache-Control": "no-store" });
}

async function reClaim(eventId, body) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:claim:" + eventId;
  const pRows = await reGet(sheets, RE.players, "A2:J");
  const abs = pRows.findIndex((r) => r[0] === eventId && (r[1] === body.playerId || normName(r[2]) === normName(body.name || "")));
  if (abs < 0) return respond(404, { error: "Pemain tidak ditemukan" });
  const row = pRows[abs].slice(); while (row.length < 10) row.push(""); row[6] = new Date().toISOString();
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${RE.players}!A${abs + 2}:J${abs + 2}`, valueInputOption: "USER_ENTERED", requestBody: { values: [row.slice(0, 10)] } });
  reCacheClear();
  return respond(200, { ok: true, playerId: row[1], name: row[2] });
}

async function reGetEvent(eventId) {
  const sheets = getSheets(); await reEnsureTabs(sheets); RE_QU = "re:ev:" + eventId;
  const [evRows, pRows, wRows, mRows, eloRows] = await reBatchGet(sheets, [`${RE.events}!A2:N`, `${RE.players}!A2:J`, `${RE.waves}!A2:F`, `${RE.matches}!A2:O`, `${TABS.elo_log}!A2:G`]);
  const ev = evRows.find((r) => r[0] === eventId); if (!ev) return respond(404, { error: "Event not found" });
  const event = reEventObj(ev);
  const players = pRows.filter((r) => r[0] === eventId).map(rePlayerObj);
  const nameById = {}; players.forEach((p) => (nameById[p.id] = p.name));
  const waves = wRows.filter((r) => r[0] === eventId).map(reWaveObj).sort((a, b) => a.wave - b.wave);
  const matchObjs = mRows.filter((r) => r[0] === eventId).map(reMatchObj);
  const matches = matchObjs.map((m) => reMatchView(m, nameById));
  const eloState = reEloStateFromRows(eloRows);
  const eloById = reEloByIdMap(players, eloState);
  const cur = matchObjs.filter((m) => m.wave === event.currentWave);
  const doneCur = cur.filter((m) => m.status === "done").length;
  const half = Math.floor(event.courts / 2);
  return respond(200, {
    event, players: players.map((p) => ({ id: p.id, name: p.name, tier: p.tier, elo: eloById[p.id], claimed: !!p.claimedAt, status: p.status, level: p.level, gender: p.gender, levelLabel: getTierName(eloById[p.id]) })),
    activeCount: players.filter((p) => p.status !== "withdrawn").length,
    waves, matches,
    scorers: { A: `court 1-${half}`, B: `court ${half + 1}-${event.courts}` },
    currentWave: { wave: event.currentWave, done: doneCur, total: cur.length, canGenerateNext: event.currentWave === 0 || (cur.length > 0 && doneCur === cur.length && event.currentWave < event.p1Waves + event.p2Waves) },
  }, { "Cache-Control": "no-store" });
}
