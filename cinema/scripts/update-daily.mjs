#!/usr/bin/env node
// Tambah hari-hari baru dari Cinepoint ke cinema/data/:
//   - daily.json  : film #1 harian (tabel bulanan Top Box Office)
//   - top10.json  : 10 besar harian (dialog yang muncul saat tanggal di tabel bulanan diklik)
//
//   node cinema/scripts/update-daily.mjs            # scrape lalu tulis daily.json + top10.json + meta.json
//   node cinema/scripts/update-daily.mjs --dry-run  # scrape, tampilkan hasil, tidak menulis file
//   --top10-max N   paling banyak N hari 10 besar diambil per run (default 45; terbaru dulu,
//                   lalu mundur mengisi riwayat). 0 = lewati 10 besar.
//   --nat-max N     paling banyak N pencarian asal film di direktori per run (default 20).
//
// Batas per run sengaja kecil: riwayat 10 besar sejak 2023 terisi bertahap selama beberapa run,
// supaya akses ke Cinepoint tetap jarang (menghindari pemblokiran IP).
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
const TOP10 = path.join(DATA, 'top10.json');
const TOP10_COLS = ['date', 'rank', 'title', 'genre', 'adm', 'total', 'showtimes', 'score', 'nat'];
const DRY = process.argv.includes('--dry-run');
function argNum(name, dflt) {
  const i = process.argv.indexOf(name);
  const v = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isInteger(v) && v >= 0 ? v : dflt;
}
const TOP10_MAX = argNum('--top10-max', 45);
const NAT_MAX = argNum('--nat-max', 20);
const TOP10_FROM = '2023-01-01'; // batas paling awal riwayat 10 besar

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

// "2026-11-15" → regex untuk sel tanggal "Nov 15, 2026" (spasi/baris baru bebas)
const MON_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dateCellRe(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new RegExp(`^\\s*${MON_EN[m - 1]}[a-z]*\\.?\\s+${d},?\\s+${y}\\s*$`, 'i');
}

// 10 besar satu hari. Halaman bulan (TBO) harus sudah terbuka: klik tanggal → dialog berisi
// tabel ber-kolom "Rank". Hasil: array {rank,title,genre,adm,total,showtimes,score}.
async function scrapeDayTop10(page, iso) {
  const cell = page.locator('table').first().locator('tbody tr td:first-child').filter({ hasText: dateCellRe(iso) }).first();
  if (!(await cell.count())) throw new Error(`tanggal ${iso} tidak ada di tabel bulan`);
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await cell.locator('a, span').first().click();
      await page.waitForFunction(() => [...document.querySelectorAll('.p-dialog-content table, [role="dialog"] table')]
        .some(t => /rank/i.test(t.querySelector('thead')?.innerText || '') && t.querySelectorAll('tbody tr td').length > 3), null, { timeout: 45000 });
      await sleep(1200);
      const raw = await page.evaluate(() => {
        const t = [...document.querySelectorAll('.p-dialog-content table, [role="dialog"] table')]
          .find(x => /rank/i.test(x.querySelector('thead')?.innerText || ''));
        const box = t.closest('.p-dialog, [role="dialog"]') || t.parentElement;
        return {
          header: (box.innerText || '').slice(0, 200),
          head: [...t.querySelectorAll('thead th, thead td')].map(c => c.innerText.trim().toLowerCase()),
          rows: [...t.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.innerText)),
        };
      });
      // pastikan dialog memang untuk tanggal yang diminta (bukan sisa dialog sebelumnya)
      const shown = toDate(raw.header);
      if (shown && shown !== iso) throw new Error(`dialog menampilkan ${shown}, bukan ${iso}`);
      return parseTop10(raw);
    } catch (e) {
      lastErr = e;
      await sleep(PAUSE_MS);
    } finally {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForFunction(() => !document.querySelector('.p-dialog-content table'), null, { timeout: 10000 }).catch(() => {});
    }
  }
  throw new Error(`10 besar ${iso}: ${lastErr && lastErr.message}`);
}

function parseTop10({ head, rows }) {
  const at = (re, dflt) => { const i = head.findIndex(h => re.test(h)); return i >= 0 ? i : dflt; };
  const I = { rank: at(/rank/, 0), title: at(/title|judul|film/, 1), adm: at(/daily/, 2), total: at(/total/, 4), show: at(/show/, 5), score: at(/score|skor/, 6) };
  const out = [];
  for (const cells of rows) {
    const rank = toInt(cells[I.rank]);
    // sel judul: judul, genre, durasi ("2h 1m"), tahun ("2026")
    const lines = String(cells[I.title] || '').split('\n').map(s => s.trim()).filter(Boolean)
      .filter(s => !/^\d+\s*h(\s*\d+\s*m)?$|^\d+\s*m$|^\d{4}$/i.test(s));
    const r = { rank, title: lines[0] || '', genre: lines.slice(1).join(' ').replace(/\s+/g, ' '), adm: toInt(cells[I.adm]), total: toInt(cells[I.total]), showtimes: toInt(cells[I.show]) ?? 0, score: toScore(cells[I.score]) };
    if (!r.rank || !r.title || r.adm === null || r.total === null) continue;
    out.push(r);
  }
  return out;
}

function serializeTop10(rows) {
  const cell = (v, i) => (i === 7 && typeof v === 'number' && Number.isInteger(v)) ? v.toFixed(1) : JSON.stringify(v);
  return `{"cols":${JSON.stringify(TOP10_COLS)},"note":"10 besar harian Cinepoint (dialog per tanggal di Top Box Office). total = total penonton kumulatif film pada tanggal itu. nat: 1 nasional, 0 asing, null belum diketahui.","rows":[\n${rows.map(r => '[' + r.map(cell).join(',') + ']').join(',\n')}\n]}`;
}

// Cari asal film di direktori Cinepoint: "Country: Local" → 1, lainnya 0, gagal → null.
async function lookupNat(page, title) {
  try {
    await page.goto(DIRECTORY, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const input = page.locator('input[type="search"], input[placeholder*="earch" i], input[placeholder*="cari" i], input[type="text"]').first();
    await input.waitFor({ timeout: 30000 });
    await input.fill(title);
    // hasil pencarian muncul sebagai daftar autocomplete ("Judul 2026 • Genre"), bukan tautan
    const esc = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const items = page.locator('ul.p-autocomplete-items li');
    await items.first().waitFor({ timeout: 15000 }).catch(() => {});
    await sleep(1500);
    let target = items.filter({ hasText: new RegExp(`^\\s*${esc}\\s*\\d{4}\\b`, 'i') }).first();
    if (!(await target.count())) target = page.locator('a', { hasText: title }).first(); // tampilan lama
    if (!(await target.count())) return null;
    const before = page.url();
    await target.click();
    // tunggu halaman detail film benar-benar terbuka. Halaman direktori sendiri juga memuat kata
    // "Country" (filter negara), jadi menunggu kata itu saja bisa membaca halaman yang salah.
    await page.waitForURL(u => u.href !== before && /\/detail\//.test(u.href), { timeout: 30000 }).catch(() => {});
    if (!/\/detail\//.test(page.url())) throw new Error(`halaman detail tidak terbuka (${page.url()})`);
    // Label tampil lebih dulu daripada nilainya ("Country" langsung diikuti label "Rating").
    // Tunggu sampai baris setelah "Country" berisi nilai, bukan label berikutnya.
    const value = () => {
      const m = document.body.innerText.match(/(?:^|\n)\s*Country\s*\n+\s*([^\n]+)/);
      const v = m ? m[1].trim() : '';
      return v && !/^(rating|language|genre|production status|running time|release date|cast & crew|information|-)$/i.test(v) ? v : '';
    };
    await page.waitForFunction(value, null, { timeout: 30000 });
    const country = await page.evaluate(value);
    const m = country ? [null, country] : null;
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
  const old10 = fs.existsSync(TOP10) ? JSON.parse(fs.readFileSync(TOP10, 'utf8')).rows : [];

  const L = old.reduce((a, r) => (r[0] > a ? r[0] : a), '0000-00-00');
  const have = new Set(old.map(r => r[0]));
  const have10 = new Set(old10.map(r => r[0]));
  const natOf = new Map();
  for (const r of old) if (r[7] === 0 || r[7] === 1) natOf.set(keyOf(r[1]), r[7]);
  for (const r of old10) if (r[8] === 0 || r[8] === 1) natOf.set(keyOf(r[2]), r[8]);
  const today = todayWIB();
  log(`tanggal terakhir di data: ${L}; hari ini (WIB): ${today}; 10 besar: ${have10.size} hari${DRY ? ' — DRY RUN' : ''}`);

  // bulan yang perlu dibuka untuk hari #1 baru: dari bulan L sampai bulan ini
  const months = [];
  if (L < today) for (let y = +L.slice(0, 4), m = +L.slice(5, 7) - 1; `${y}-${String(m + 1).padStart(2, '0')}` <= today.slice(0, 7); m === 11 ? (y++, m = 0) : m++) months.push([y, m]);
  // tanggal lama (sudah ada di daily.json) yang belum punya 10 besar, terbaru dulu
  const backlog = old.map(r => r[0]).filter(d => d >= TOP10_FROM && !have10.has(d)).sort().reverse();
  if (!months.length && (!TOP10_MAX || !backlog.length)) { log('data sudah terbaru.'); return; }

  const { chromium } = loadPlaywright();
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
  const browser = await chromium.launch({ headless: true, ...(proxy ? { proxy } : {}) });
  const ctx = await browser.newContext({ userAgent: UA, locale: 'en-US', timezoneId: 'Asia/Jakarta', viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();

  const fresh = new Map(), badRows = [], fresh10 = new Map(), fail10 = [];
  let budget10 = TOP10_MAX;
  // 10 besar untuk tanggal-tanggal di bulan yang sedang terbuka
  async function top10For(dates) {
    for (const d of dates) {
      if (budget10 <= 0) return;
      budget10--;
      try {
        const rows = await scrapeDayTop10(page, d);
        if (!rows.length) throw new Error('0 baris');
        fresh10.set(d, rows);
        log(`  10 besar ${d}: ${rows.length} film (#1 ${rows[0].title})`);
      } catch (e) {
        fail10.push(d);
        log(`  10 besar ${d} gagal: ${e.message.split('\n')[0]}`);
      } finally { await sleep(PAUSE_MS); }
    }
  }
  try {
    for (const [y, m] of [...months].reverse()) { // terbaru dulu, supaya kuota 10 besar dipakai untuk hari terbaru
      const ym = `${y}-${String(m + 1).padStart(2, '0')}`;
      // apakah bulan ini seharusnya punya hari baru (> L dan < hari ini)?
      const firstCand = ym === L.slice(0, 7) ? nextDay(L) : `${ym}-01`;
      const expectData = firstCand < today && firstCand.slice(0, 7) === ym;
      log(`bulan ${ym} (month=${m})…`);
      let res;
      try { res = await scrapeMonth(page, y, m); }
      catch (e) { if (expectData) throw e; log(`  dilewati (belum ada data): ${e.message.split('\n')[0]}`); await sleep(PAUSE_MS); continue; }
      await sleep(PAUSE_MS);
      log(`  ${res.rows.length} baris ter-parse${res.bad.length ? `, ${res.bad.length} baris ditolak` : ''}`);
      badRows.push(...res.bad);
      if (expectData && !res.rows.length) throw new Error(`0 baris ter-parse untuk ${ym}, padahal seharusnya ada data`);
      for (const r of res.rows) {
        if (r.date <= L || r.date >= today || have.has(r.date) || fresh.has(r.date)) continue; // ambil baris pertama per tanggal
        fresh.set(r.date, r);
      }
      // 10 besar: semua tanggal bulan ini yang tampil di tabel dan belum punya 10 besar, terbaru dulu
      const want = [...new Set(res.rows.map(r => r.date))].filter(d => d >= TOP10_FROM && d < today && !have10.has(d)).sort().reverse();
      await top10For(want);
    }
    // sisa kuota: isi riwayat, bulan demi bulan dari yang terbaru
    const todo = backlog.filter(d => !fresh10.has(d) && !fail10.includes(d)).slice(0, budget10);
    const byMonth = new Map();
    for (const d of todo) { const k = d.slice(0, 7); if (!byMonth.has(k)) byMonth.set(k, []); byMonth.get(k).push(d); }
    for (const [ym, dates] of byMonth) {
      if (budget10 <= 0) break;
      log(`riwayat 10 besar ${ym}: ${dates.length} hari…`);
      try { await scrapeMonth(page, +ym.slice(0, 4), +ym.slice(5, 7) - 1); }
      catch (e) { log(`  bulan ${ym} gagal dibuka: ${e.message.split('\n')[0]}`); fail10.push(...dates); await sleep(PAUSE_MS); continue; }
      await sleep(PAUSE_MS);
      await top10For(dates);
    }

    // asal film (nat): judul #1 baru dulu, lalu judul 10 besar yang belum diketahui; dibatasi NAT_MAX
    const unknown = [];
    let natBudget = NAT_MAX;
    async function nat(title) {
      const k = keyOf(title);
      if (natOf.has(k)) return natOf.get(k);
      if (natBudget <= 0) return null;
      natBudget--;
      log(`cari asal film: ${title}`);
      const n = await lookupNat(page, title);
      natOf.set(k, n);
      if (n === null) unknown.push(title);
      return n;
    }
    for (const r of fresh.values()) r.nat = await nat(r.title);
    for (const rows of fresh10.values()) for (const r of rows) await nat(r.title);
    for (const r of old10) if (r[8] === null) await nat(r[2]);

    const added = [...fresh.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
      .map(r => [r.date, r.title, r.genre, r.adm, r.total, r.showtimes, r.score, r.nat]);
    const rows = [...old, ...added].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

    // validasi daily
    if (rows.length < old.length) throw new Error('jumlah baris berkurang');
    if (new Set(rows.map(r => r[0])).size !== rows.length) throw new Error('ada tanggal ganda');
    for (const r of rows) {
      if (!/^\d{4}-\d\d-\d\d$/.test(r[0])) throw new Error(`tanggal tidak valid: ${r[0]}`);
      if (!Number.isInteger(r[3]) || r[3] < 0 || !Number.isInteger(r[4]) || r[4] < 0) throw new Error(`adm/total tidak valid pada ${r[0]}`);
      if (!(r[7] === 0 || r[7] === 1 || r[7] === null)) throw new Error(`nat tidak valid pada ${r[0]}`);
    }
    const out = serializeDaily(cols, rows);
    JSON.parse(out);

    // 10 besar: gabung, isi nat yang baru diketahui, validasi
    const added10 = [];
    for (const [d, rs] of fresh10) for (const r of rs) added10.push([d, r.rank, r.title, r.genre, r.adm, r.total, r.showtimes, r.score, null]);
    const rows10 = [...old10, ...added10].map(r => { const n = natOf.get(keyOf(r[2])); return (r[8] === null && (n === 0 || n === 1)) ? [...r.slice(0, 8), n] : r; })
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
    const seen = new Set();
    for (const r of rows10) {
      const key = r[0] + '#' + r[1];
      if (seen.has(key)) throw new Error(`10 besar: peringkat ganda ${key}`);
      seen.add(key);
      if (!/^\d{4}-\d\d-\d\d$/.test(r[0]) || !Number.isInteger(r[1]) || r[1] < 1 || r[1] > 50) throw new Error(`10 besar: baris tidak valid ${r[0]} #${r[1]}`);
      if (!Number.isInteger(r[4]) || r[4] < 0 || !Number.isInteger(r[5]) || r[5] < r[4]) throw new Error(`10 besar: adm/total tidak valid pada ${r[0]} #${r[1]}`);
      if (!(r[8] === 0 || r[8] === 1 || r[8] === null)) throw new Error(`10 besar: nat tidak valid pada ${r[0]} #${r[1]}`);
    }
    // cek silang: #1 di 10 besar seharusnya sama dengan daily.json
    const dailyTop = new Map(rows.map(r => [r[0], keyOf(r[1])]));
    const mismatch = [...fresh10].filter(([d, rs]) => dailyTop.has(d) && dailyTop.get(d) !== keyOf(rs[0].title)).map(([d]) => d);
    if (mismatch.length) log(`peringatan: #1 di 10 besar berbeda dengan daily.json pada ${mismatch.join(', ')}`);
    const out10 = serializeTop10(rows10);
    JSON.parse(out10);

    const last = rows[rows.length - 1];
    const dates10 = [...new Set(rows10.map(r => r[0]))].sort();
    const newMeta = { ...meta, updated: today, daily_last: last[0], ...(dates10.length ? { top10_days: dates10.length, top10_first: dates10[0], top10_last: dates10.at(-1) } : {}) };
    newMeta.sources = { ...(meta.sources || {}), top10: 'Cinepoint Top Box Office: 10 besar harian (dialog per tanggal)' };
    const metaOut = JSON.stringify(newMeta);
    JSON.parse(metaOut);

    log(`${added.length} hari baru${added.length ? `: ${added[0][0]} s.d. ${added[added.length - 1][0]}` : ''}`);
    for (const r of added) log(`  ${r[0]}  ${r[1]}  adm ${r[3]}  total ${r[4]}  nat ${r[7]}`);
    log(`10 besar: +${fresh10.size} hari (total ${dates10.length})${fail10.length ? `, gagal ${fail10.length}: ${fail10.slice(0, 8).join(', ')}` : ''}; sisa riwayat ±${Math.max(0, backlog.length - fresh10.size)} hari`);
    if (unknown.length) log(`judul dengan nat null: ${unknown.join(' · ')}`);
    if (badRows.length) log(`baris ditolak parser (contoh): ${badRows.slice(0, 3).join(' // ')}`);

    if (!DRY) {
      fs.writeFileSync(DAILY, out);
      if (fresh10.size || rows10.some((r, i) => r !== old10[i])) fs.writeFileSync(TOP10, out10);
      if (added.length || fresh10.size) fs.writeFileSync(META, metaOut);
    }
    summary([
      `## Cinema: update data ${today}${DRY ? ' (dry run)' : ''}`,
      `- Hari baru: **${added.length}**${added.length ? ` (${added[0][0]} s.d. ${added[added.length - 1][0]})` : ''}`,
      `- Film #1 terbaru: **${last[1]}** (${last[0]}, ${last[3].toLocaleString('id-ID')} penonton hari itu)`,
      `- 10 besar: **+${fresh10.size} hari**, total ${dates10.length} hari${dates10.length ? ` (${dates10[0]} s.d. ${dates10.at(-1)})` : ''}; sisa riwayat ±${Math.max(0, backlog.length - fresh10.size)} hari${fail10.length ? `; gagal: ${fail10.join(', ')}` : ''}`,
      `- Judul dengan asal (nat) belum diketahui: ${unknown.length ? unknown.map(t => '`' + t + '`').join(', ') + ' — koreksi manual di cinema/data/daily.json (kolom ke-8) atau top10.json (kolom ke-9): 1 = nasional, 0 = asing' : 'tidak ada'}`,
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
