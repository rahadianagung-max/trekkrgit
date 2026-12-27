// api/_playerguard.js — pengaman data pemain
//
// Dipanggil adapter Supabase (api/_supasheets.js) sebelum menyisipkan baris
// baru ke tabel `players` dan `elo_log`. Kedua tabel ini dipakai bersama oleh
// Trekkr dan TurnamenPadel, jadi file ini identik di kedua repo.
//
// Mencegah data kotor yang dulu sempat masuk:
//  - placeholder turnamen (TBA, TBC, TBD, BYE, "Tba 3b", "Player 2", ...)
//  - nama pasangan sebagai satu pemain ("A & B", "A / B", "A + B")
//  - nama berupa deretan angka (mirip NIK / nomor HP)
//  - pemain yang sama tercipta berkali-kali (nama sama, beda huruf besar/kecil)
//  - baris ELO "INITIAL" untuk pemain yang sudah punya riwayat ELO. Baris
//    terakhir = ELO terkini, jadi INITIAL baru akan me-reset ELO pemain itu.
//    Semua penulis INITIAL memang hanya untuk pemain baru; ini menjaga maksud itu.
//
// Baris yang ditolak hanya DILEWATI (tidak melempar error) dan dicatat di log,
// supaya alur lain (impor turnamen, pendaftaran, sesi venue) tetap berjalan.
// Kalau pengecekan ke database gagal, pengaman ini mengalah (fail-open).

const normName = (v) => String(v == null ? "" : v).trim().replace(/\s+/g, " ").toLowerCase();

const PLACEHOLDER = /^(tba|tbc|tbd|bye|n\/a|null|undefined|unknown|-+|\?+)([\s\-#.]+\d*[a-z]{0,2}|\d+[a-z]{0,2})?$/i;
const NUMBERED = /^(player|pemain|team|tim)[\s\-#]*\d+[a-z]?$/i;

// Alasan sebuah nama ditolak sebagai nama pemain, atau "" kalau nama itu wajar.
function badName(v) {
  const n = String(v == null ? "" : v).trim();
  if (!n) return "kosong";
  if (/\d{5,}/.test(n.replace(/[\s.\-]/g, ""))) return "angka (mirip NIK/HP)";
  if (/[&/+]/.test(n)) return "nama pasangan";
  if (PLACEHOLDER.test(n) || NUMBERED.test(n)) return "placeholder";
  return "";
}

// Jangan tulis NIK/nomor HP ke log.
const maskDigits = (v) => String(v == null ? "" : v).replace(/\d{5,}/g, "#####");

const isInitial = (o) => String((o && o.session_id) || "").trim().toUpperCase() === "INITIAL";

// lookup(table, col, names) -> Promise<Set<normName>> berisi nama yang SUDAH ada.
async function guardInsert(table, objs, lookup) {
  if (table !== "players" && table !== "elo_log") return objs;
  const col = table === "players" ? "name" : "player";
  const skipped = [];
  let rows = (objs || []).filter((o) => {
    const why = badName(o[col]);
    if (why) skipped.push(`${maskDigits(o[col])} (${why})`);
    return !why;
  });
  // Cek ganda hanya untuk baris pemain baru dan baris ELO INITIAL.
  const isTarget = (o) => table === "players" || isInitial(o);
  const targets = rows.filter(isTarget);
  if (targets.length) {
    let present = new Set();
    try {
      present = await lookup(table, col, [...new Set(targets.map((o) => String(o[col]).trim()))]);
    } catch (e) {
      console.error("[playerguard] cek database gagal, lanjut tanpa cek ganda:", e && e.message);
    }
    const seen = new Set();
    rows = rows.filter((o) => {
      if (!isTarget(o)) return true;
      const k = normName(o[col]);
      if (seen.has(k)) { skipped.push(`${maskDigits(o[col])} (ganda dalam satu simpan)`); return false; }
      if (present.has(k)) {
        skipped.push(`${maskDigits(o[col])} (${table === "players" ? "pemain sudah ada" : "INITIAL untuk pemain yang sudah punya riwayat"})`);
        return false;
      }
      seen.add(k);
      return true;
    });
  }
  if (skipped.length) console.warn(`[playerguard] ${table}: ${skipped.length} baris dilewati: ${skipped.slice(0, 20).join("; ")}`);
  return rows;
}

// Nama yang aman dipakai di filter PostgREST (tanpa karakter wildcard/kutip).
const SAFE_NAME = /^[\p{L}\p{M}0-9 .'\-]+$/u;

// Buat fungsi lookup dari fungsi request PostgREST adapter: req(method, path).
function makeLookup(req) {
  return async function lookup(table, col, names) {
    const out = new Set();
    const safe = (names || []).filter((n) => n && SAFE_NAME.test(n));
    if (table === "players") {
      // Satu baris per pemain: cek 40 nama sekaligus.
      for (let i = 0; i < safe.length; i += 40) {
        const part = safe.slice(i, i + 40).map((n) => `${col}.ilike."${n}"`).join(",");
        const rows = await req("GET", `/${table}?select=${col}&or=(${encodeURIComponent(part)})&limit=1000`);
        (rows || []).forEach((r) => out.add(normName(r[col])));
      }
    } else {
      // elo_log bisa punya ratusan baris per pemain: cek keberadaan per nama (limit=1).
      for (let i = 0; i < safe.length; i += 10) {
        await Promise.all(safe.slice(i, i + 10).map(async (n) => {
          // Filter kolom biasa tidak memakai tanda kutip (beda dengan or=(...)).
          const rows = await req("GET", `/${table}?select=${col}&${col}=ilike.${encodeURIComponent(n)}&limit=1`);
          if (rows && rows.length) out.add(normName(n));
        }));
      }
    }
    return out;
  };
}

module.exports = { guardInsert, makeLookup, badName, normName };
