#!/usr/bin/env node
// Tambah hari-hari baru film #1 harian dari Cinepoint ke cinema/data/daily.json.
//
//   node cinema/scripts/update-daily.mjs            # scrape lalu tulis daily.json + meta.json
//   node cinema/scripts/update-daily.mjs --dry-run  # scrape, tampilkan hasil, tidak menulis file
//
// Butuh Playwright + Chromium (di GitHub Actions dipasang di dalam job, bukan di package.json).
// Jika Cinepoint gagal atau validasi tidak lolos, script keluar dengan kode 1 tanpa mengubah file.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(HERE, '..', 'data');
const DAILY = path.join(DATA, 'daily.json');
const META = path.join(DATA, 'meta.json');
const DRY = process.argv.includes('--dry-run');

// CINEPOINT_BASE hanya untuk uji lokal dengan halaman tiruan.
const BASE = (process.env.CINEPOINT_BASE || 'https://cinepoint.com').replace(/\/$/, '');
const TBO = (y, m) => `${BASE}/pages/tbo?page=0&limit=100&year=${y}&month=${m}`;
const DIRECTORY = `${BASE}/pages/directory`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const PAUSE_MS = 3500;
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log('[cinema]', ...a);
const todayWIB = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const keyOf = t => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();
const fail = msg => { console.error('[cinema] GAGAL:', msg); process.exit(1); };

function loadPlaywright() {
  const req = createRequire(import.meta.url);
  const tries = [process.env.PLAYWRIGHT_MODULE, 'playwright', path.join(process.cwd(), 'node_modules', 'playwright')].filter(Boolean);
  for (const t of tries) { try { return req(t); } catch (e) { /* coba berikutnya */ } }
  fail('modul playwright tidak ditemukan (jalankan: npm i --no-save playwright@1 && npx playwright install chromium)');
}

// "1.234.567" → 1234567; teks tanpa angka → null
function toInt(s) {
  const d = String(s ?? '').replace(/[^\d]/g, '');
  return d ? parseInt(d, 10) : null;
}
// "Cinepoint Flash 8.7" → 8.7 (angka terakhir di sel)
function toScore(s) {
  const m = String(s ?? '').match(/\d+(?:[.,]\d+)?/g);
  if (!m) return null;
  const v = parseFloat(m[m.length - 1].replace(',', '.'));
  return Number.isFinite(v) && v <= 10 ? v : null;
}
// "Dec 31, 2025" → "2025-12-31"
function toDate(s) {
  const m = String(s ?? '').match(/([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (!m || MON[m[1].toLowerCase()] === undefined) return null;
  const d = new Date(Date.UTC(+m[3], MON[m[1].toLowerCase()], +m[2]));
  return isNaN(d) ? null : d.toISOString().slice(0, 10);
}

// Serialisasi kompak, sama persis dengan file asli (skor selalu dengan desimal, mis. 9.0).
function serializeDaily(cols, rows) {
  const cell = (v, i) => (i === 6 && typeof v === 'number' && Number.isInteger(v)) ? v.toFixed(1) : JSON.stringify(v);
  return `{"cols":${JSON.stringify(cols)},"rows":[${rows.map(r => '[' + r.map(cell).join(',') + ']').join(',')}]}`;
}

// Ambil tabel dari satu halaman bulan. Hasil: array {date,title,genre,adm,total,showtimes,score}.
async function scrapeMonth(page, y, m) {
  const url = TBO(y, m);
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (attempt) { log(`  ulang (${attempt}/2)…`); await sleep(PAUSE_MS * 2); }
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForSelector('table tbody tr td', { timeout: 60000 });
      // tunggu sampai baris berisi tanggal (bukan placeholder loading)
      await page.waitForFunction(() => [...document.querySelectorAll('table tbody tr')].some(tr => /\d{4}/.test(tr.innerText)), null, { timeout: 60000 });
      await sleep(1500);
      const raw = await page.$$eval('table', tables => {
        const pick = tables.find(t => /period/i.test(t.innerText)) || tables[0];
        if (!pick) return null;
        const head = [...pick.querySelectorAll('thead th, thead td')].map(c => c.innerText.trim().toLowerCase());
        const rows = [...pick.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.innerText));
        return { head, rows };
      });
      if (!raw) throw new Error('tabel tidak ditemukan');
      return parseTable(raw);
    } catch (e) { lastErr = e; }
  }
  throw new Error(`${url}: ${lastErr && lastErr.message}`);
}

function parseTable({ head, rows }) {
  const at = (re, dflt) => { const i = head.findIndex(h => re.test(h)); return i >= 0 ? i : dflt; };
  const I = {
    date: at(/period|date|tanggal/, 0), title: at(/title|judul|film/, 1), adm: at(/daily/, 2),
    total: at(/total/, 4), show: at(/show/, 5), score: at(/score|skor/, 6),
  };
  const out = [], bad = [];
  for (const cells of rows) {
    if (!cells.length) continue;
    const date = toDate(cells[I.date]);
    if (!date) continue; // baris non-data (mis. "no data")
    const lines = String(cells[I.title] || '').split('\n').map(s => s.trim()).filter(Boolean);
    const r = {
      date, title: lines[0] || '', genre: lines.slice(1).join(' ').replace(/\s+/g, ' '),
      adm: toInt(cells[I.adm]), total: toInt(cells[I.total]), showtimes: toInt(cells[I.show]) ?? 0, score: toScore(cells[I.score]),
    };
    if (!r.title || r.adm === null || r.total === null) { bad.push(cells.join(' | ').replace(/\s+/g, ' ').slice(0, 160)); continue; }
    out.push(r);
  }
  return { rows: out, bad };
}

// Cari asal film di direktori Cinepoint: "Country: Local" → 1, lainnya 0, gagal → null.
async function lookupNat(page, title) {
  try {
    await page.goto(DIRECTORY, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const input = page.locator('input[type="search"], input[placeholder*="earch" i], input[placeholder*="cari" i], input[type="text"]').first();
    await input.waitFor({ timeout: 30000 });
    await input.fill(title);
    await input.press('Enter');
    await sleep(PAUSE_MS);
    const link = page.locator('a', { hasText: title }).first();
    if (!(await link.count())) return null;
    await Promise.all([page.waitForLoadState('domcontentloaded').catch(() => {}), link.click()]);
    await page.waitForFunction(() => /country/i.test(document.body.innerText), null, { timeout: 30000 });
    const text = await page.innerText('body');
    const m = text.match(/country\s*[:\n\t]\s*([^\n]+)/i);
    if (!m) return null;
    return /local|indonesia/i.test(m[1]) ? 1 : 0;
  } catch (e) {
    log(`  direktori gagal untuk "${title}": ${e.message.split('\n')[0]}`);
    return null;
  } finally {
    await sleep(PAUSE_MS);
  }
}

function summary(lines) {
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (f) fs.appendFileSync(f, lines.join('\n') + '\n');
}

async function main() {
  const dailyText = fs.readFileSync(DAILY, 'utf8');
  const daily = JSON.parse(dailyText);
  const meta = JSON.parse(fs.readFileSync(META, 'utf8'));
  const { cols } = daily;
  const old = daily.rows;
  if (serializeDaily(cols, old) !== dailyText.trim()) log('catatan: format daily.json berbeda dari serializer (file tetap valid).');

  const L = old.reduce((a, r) => (r[0] > a ? r[0] : a), '0000-00-00');
  const have = new Set(old.map(r => r[0]));
  const natOf = new Map();
  for (const r of old) if (r[7] === 0 || r[7] === 1) natOf.set(keyOf(r[1]), r[7]);
  const today = todayWIB();
  log(`tanggal terakhir di data: ${L}; hari ini (WIB): ${today}${DRY ? ' — DRY RUN' : ''}`);
  if (L >= today) { log('data sudah terbaru.'); return; }

  // daftar bulan dari bulan L sampai bulan ini
  const months = [];
  for (let y = +L.slice(0, 4), m = +L.slice(5, 7) - 1; `${y}-${String(m + 1).padStart(2, '0')}` <= today.slice(0, 7); m === 11 ? (y++, m = 0) : m++) months.push([y, m]);

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ userAgent: UA, locale: 'en-US', timezoneId: 'Asia/Jakarta', viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();

  const fresh = new Map(), badRows = [];
  try {
    for (const [y, m] of months) {
      const ym = `${y}-${String(m + 1).padStart(2, '0')}`;
      // apakah bulan ini seharusnya punya hari baru (> L dan < hari ini)?
      const firstCand = ym === L.slice(0, 7) ? nextDay(L) : `${ym}-01`;
      const expectData = firstCand < today && firstCand.slice(0, 7) === ym;
      log(`bulan ${ym} (month=${m})…`);
      let res;
      try { res = await scrapeMonth(page, y, m); }
      catch (e) { if (expectData) throw e; log(`  dilewati (belum ada data): ${e.message.split('\n')[0]}`); continue; }
      finally { await sleep(PAUSE_MS); }
      log(`  ${res.rows.length} baris ter-parse${res.bad.length ? `, ${res.bad.length} baris ditolak` : ''}`);
      badRows.push(...res.bad);
      if (expectData && !res.rows.length) throw new Error(`0 baris ter-parse untuk ${ym}, padahal seharusnya ada data`);
      for (const r of res.rows) {
        if (r.date <= L || r.date >= today || have.has(r.date) || fresh.has(r.date)) continue; // ambil baris pertama per tanggal
        fresh.set(r.date, r);
      }
    }

    const unknown = [];
    for (const r of fresh.values()) {
      const k = keyOf(r.title);
      if (!natOf.has(k)) {
        log(`cari asal film: ${r.title}`);
        const n = await lookupNat(page, r.title);
        natOf.set(k, n);
        if (n === null) unknown.push(r.title);
      }
      r.nat = natOf.get(k);
    }

    const added = [...fresh.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
      .map(r => [r.date, r.title, r.genre, r.adm, r.total, r.showtimes, r.score, r.nat]);
    const rows = [...old, ...added].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

    // validasi
    if (rows.length < old.length) throw new Error('jumlah baris berkurang');
    if (new Set(rows.map(r => r[0])).size !== rows.length) throw new Error('ada tanggal ganda');
    for (const r of rows) {
      if (!/^\d{4}-\d\d-\d\d$/.test(r[0])) throw new Error(`tanggal tidak valid: ${r[0]}`);
      if (!Number.isInteger(r[3]) || r[3] < 0 || !Number.isInteger(r[4]) || r[4] < 0) throw new Error(`adm/total tidak valid pada ${r[0]}`);
      if (!(r[7] === 0 || r[7] === 1 || r[7] === null)) throw new Error(`nat tidak valid pada ${r[0]}`);
    }
    const out = serializeDaily(cols, rows);
    JSON.parse(out);
    const last = rows[rows.length - 1];
    const newMeta = { ...meta, updated: today, daily_last: last[0] };
    const metaOut = JSON.stringify(newMeta);
    JSON.parse(metaOut);

    log(`${added.length} hari baru${added.length ? `: ${added[0][0]} s.d. ${added[added.length - 1][0]}` : ''}`);
    for (const r of added) log(`  ${r[0]}  ${r[1]}  adm ${r[3]}  total ${r[4]}  nat ${r[7]}`);
    if (unknown.length) log(`judul dengan nat null: ${unknown.join(' · ')}`);
    if (badRows.length) log(`baris ditolak parser (contoh): ${badRows.slice(0, 3).join(' // ')}`);

    if (!DRY) {
      fs.writeFileSync(DAILY, out);
      if (added.length) fs.writeFileSync(META, metaOut);
    }
    summary([
      `## Cinema: update data ${today}${DRY ? ' (dry run)' : ''}`,
      `- Hari baru: **${added.length}**${added.length ? ` (${added[0][0]} s.d. ${added[added.length - 1][0]})` : ''}`,
      `- Film #1 terbaru: **${last[1]}** (${last[0]}, ${last[3].toLocaleString('id-ID')} penonton hari itu)`,
      `- Judul dengan asal (nat) belum diketahui: ${unknown.length ? unknown.map(t => '`' + t + '`').join(', ') + ' — koreksi manual di cinema/data/daily.json (kolom ke-8: 1 = nasional, 0 = asing)' : 'tidak ada'}`,
    ]);
  } finally {
    await browser.close();
  }
}

function nextDay(iso) {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

main().catch(e => {
  summary([`## Cinema: update data GAGAL`, '', '```', String(e && e.message || e), '```', 'File data tidak diubah.']);
  fail(e && e.message || e);
});
