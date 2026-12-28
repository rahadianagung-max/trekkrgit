// Menarik laporan dari Google Analytics Data API memakai akun robot (service account). Dipisah dari index.ts supaya bisa diuji di Node.
const TOKEN = "https://oauth2.googleapis.com/token", DATA = "https://analyticsdata.googleapis.com/v1beta/properties/";
const b64 = (x) => btoa(typeof x === "string" ? x : String.fromCharCode(...new Uint8Array(x))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function masuk(robot, fetch, kini = Date.now()) {
  if (!robot?.client_email || !robot?.private_key) throw new Error("isi GA_AKUN_ROBOT bukan berkas JSON akun robot");
  const der = Uint8Array.from(atob(robot.private_key.replace(/-----[^-]+-----|\\n|\s/g, "")), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const t = Math.floor(kini / 1000), isi = b64(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." +
    b64(JSON.stringify({ iss: robot.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: TOKEN, iat: t, exp: t + 3600 }));
  const ttd = b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", k, new TextEncoder().encode(isi)));
  const r = await fetch(TOKEN, { method: "POST", signal: AbortSignal.timeout(15000), headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${isi}.${ttd}` }).toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`login robot ${r.status} ${j.error ?? ""}`);
  return j.access_token;
}

// [nama, dimensi, ukuran]. Yang memakai customEvent baru terisi setelah didaftarkan di Custom definitions
export const LAPORAN = [
  ["harian", ["date", "hostName"], ["activeUsers", "newUsers", "sessions"]],
  ["total", ["hostName"], ["activeUsers", "newUsers", "sessions", "averageSessionDuration", "bounceRate"]],
  ["sumber", ["hostName", "sessionSource", "sessionMedium"], ["activeUsers", "sessions"]],
  ["peristiwa", ["hostName", "eventName"], ["totalUsers", "eventCount"]],
  ["peristiwa_harian", ["date", "hostName", "eventName"], ["totalUsers", "eventCount"]],
  ["negara", ["hostName", "country"], ["activeUsers"]],
  ["perangkat", ["hostName", "deviceCategory", "operatingSystem"], ["activeUsers"]],
  ...["drama", "cara", "promo", "tempat", "sumber", "level", "aksi", "bulan"].map((k) => ["rinci_" + k, ["eventName", "customEvent:" + k], ["totalUsers", "eventCount"]]),
];
const angka = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0; };

async function satu(akses, fetch, id, [nama, dims, mets], dari, sampai) {
  const baris = [];
  for (let mulai = 0; mulai < 50000; mulai += 10000) {
    const r = await fetch(`${DATA}${id}:runReport`, { method: "POST", signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${akses}`, "Content-Type": "application/json" },
      body: JSON.stringify({ dateRanges: [{ startDate: dari, endDate: sampai }], dimensions: dims.map((name) => ({ name })), metrics: mets.map((name) => ({ name })), limit: "10000", offset: String(mulai) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${nama} ${r.status} ${String(j.error?.status ?? "")} ${String(j.error?.message ?? "").slice(0, 160)}`);
    for (const x of j.rows ?? []) baris.push(Object.fromEntries([...dims.map((d, i) => [d.replace("customEvent:", ""), x.dimensionValues[i].value]), ...mets.map((m, i) => [m, angka(x.metricValues[i].value)])]));
    if (baris.length >= (j.rowCount ?? 0) || !(j.rows ?? []).length) break;
  }
  return { nama, baris };
}

export async function jalankan(id, { rpc, fetch, robot }) {
  const t = await rpc("lap_tiket", { p_id: id });
  if (!t) return "tiket tidak berlaku";
  const hasil = [], galat = [];
  try {
    const akses = await masuk(robot(), fetch);
    for (const [properti, nomor] of Object.entries(t.properti)) {
      if (!/^\d{5,15}$/.test(String(nomor))) { galat.push(`${properti}: nomor properti harus angka`); continue; }
      for (let i = 0; i < LAPORAN.length; i += 4) { // batas GA 10 permintaan bersamaan
        const R = await Promise.allSettled(LAPORAN.slice(i, i + 4).map((l) => satu(akses, fetch, nomor, l, t.dari, t.sampai)));
        for (const r of R) r.status === "fulfilled" ? hasil.push({ properti, ...r.value }) : galat.push(`${properti}: ${r.reason?.message ?? r.reason}`);
      }
    }
  } catch (e) { galat.push(e instanceof SyntaxError ? "isi GA_AKUN_ROBOT bukan JSON yang utuh" : String(e?.message ?? e)); }
  const n = await rpc("lap_simpan", { p_id: id, p_hasil: hasil, p_catatan: galat.join("\n") });
  return `tersimpan ${n}, galat ${galat.length}`;
}
