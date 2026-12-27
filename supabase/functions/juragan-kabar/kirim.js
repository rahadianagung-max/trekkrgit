/* Isi Edge Function juragan-kabar: menyusun pesan, mengenkripsi (RFC 8291), menandatangani (VAPID, RFC 8292), dan mengirim.
   Hanya memakai WebCrypto, tanpa library. Uji: node supabase/functions/juragan-kabar/uji.mjs */
const enc = new TextEncoder(), S = crypto.subtle, EC = { name: "ECDH", namedCurve: "P-256" }, SIGN = { name: "ECDSA", namedCurve: "P-256" };
export const b64 = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
export const un64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const gabung = (...a) => { const r = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { r.set(x, i); i += x.length; } return r; };
const hkdf = async (salt, ikm, info, n) => new Uint8Array(await S.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await S.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));

/* tetap = {salt, keys} hanya untuk uji dengan contoh resmi RFC 8291 */
export async function enkripsi(teks, p256dh, auth, tetap) {
  const ua = un64(p256dh), salt = tetap ? tetap.salt : crypto.getRandomValues(new Uint8Array(16)), k = tetap ? tetap.keys : await S.generateKey(EC, true, ["deriveBits"]);
  const pub = new Uint8Array(await S.exportKey("raw", k.publicKey));
  const bersama = new Uint8Array(await S.deriveBits({ name: "ECDH", public: await S.importKey("raw", ua, EC, false, []) }, k.privateKey, 256));
  const ikm = await hkdf(un64(auth), bersama, gabung(enc.encode("WebPush: info\0"), ua, pub), 32);
  const cek = await S.importKey("raw", await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const isi = await S.encrypt({ name: "AES-GCM", iv: await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12) }, cek, gabung(enc.encode(teks), [2]));
  return gabung(salt, [0, 0, 16, 0, pub.length], pub, new Uint8Array(isi));
}
export async function vapid(endpoint, pub, priv, kini = Date.now()) {
  const bagian = o => b64(enc.encode(JSON.stringify(o))), key = await S.importKey("jwk", priv, SIGN, false, ["sign"]);
  const t = bagian({ typ: "JWT", alg: "ES256" }) + "." + bagian({ aud: new URL(endpoint).origin, exp: Math.floor(kini / 1000) + 43200, sub: "https://juragan.trekkr.online" });
  return `vapid t=${t}.${b64(new Uint8Array(await S.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(t))))}, k=${pub}`;
}

// ── Isi pesan ──────────────────────────────────────────────────────────────
const jamWIB = (detik, kini) => {
  const f = (t, o) => new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", ...o }).format(t), d = new Date(detik * 1000), hari = { day: "numeric", month: "numeric" };
  return `${f(d, hari) === f(new Date(kini), hari) ? "" : "besok "}jam ${f(d, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).replace(":", ".")} WIB`;
};
const PESAN = {
  halo: () => ["Kabar di HP menyala", "Kalau ada yang menantang lapanganmu, HP ini yang pertama tahu."],
  tantang: (d, kini) => [`${d.nama} menantangmu!`, `Taruhannya Rp${d.taruhan} jt. Jawab sebelum ${jamWIB(d.batas, kini)}, atau kalah WO.`],
  hasil: d => [`Hasil lawan ${d.nama} sudah keluar`, `Rp${d.taruhan} jt jadi milik siapa? Ketuk untuk lihat ulasannya.`],
  tolak: d => [`${d.nama} menolak tantanganmu`, "Taruhanmu kembali. Alasannya hujan, padahal lapangannya indoor."],
  wo: d => [`${d.nama} tidak menjawab`, "Kamu menang WO dan taruhanmu kembali."],
};
export function pesan(d, kini = Date.now()) {
  const [judul, isi] = PESAN[d.jenis](d, kini);
  // tag: kabar baru tentang laga yang sama menggantikan yang lama
  return { jenis: d.jenis, judul, isi, url: d.jenis === "halo" ? "/" : "/?tantang=1", tag: d.jenis === "halo" ? "halo" : "laga-" + d.laga, diam: !!d.diam };
}

// ── Kerja ──────────────────────────────────────────────────────────────────
const tidur = ms => new Promise(r => setTimeout(r, ms));
export async function siapkan(rpc) {   // sekali saja; panggilan berikutnya hanya mengembalikan kunci publik yang sudah ada
  const lama = await rpc("jp_kabar_kunci", {}); if (lama) return lama;
  const k = await S.generateKey(SIGN, true, ["sign"]), { kty, crv, x, y, d } = await S.exportKey("jwk", k.privateKey);
  return rpc("jp_kabar_kunci", { p_pub: b64(new Uint8Array(await S.exportKey("raw", k.publicKey))), p_priv: { kty, crv, x, y, d } });
}
export async function jalankan(id, { rpc, fetch, jeda = tidur, kini = Date.now() }) {
  const t = await rpc("jp_kabar_ambil", { p_id: id }); if (!t) return "dilewati";
  const teks = JSON.stringify(pesan(t, kini)), umur = t.jenis === "tantang" ? Math.max(60, Math.floor(t.batas - kini / 1000)) : t.jenis === "halo" ? 600 : 86400, mati = [];
  const kode = await Promise.all(t.ke.map(async h => {
    let body, headers;
    try {
      body = await enkripsi(teks, h.p256dh, h.auth);
      headers = { Authorization: await vapid(h.endpoint, t.pub, t.priv, kini), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(umur), Urgency: t.diam ? "normal" : "high" };
    } catch (e) { mati.push(h.endpoint); return "rusak"; }   // kuncinya bukan titik yang sah: satu perangkat rusak tidak menahan yang lain
    for (let n = 0; ; n++) {
      let k = 0; try { k = (await fetch(h.endpoint, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(10000) })).status; } catch (e) {}
      if (k === 404 || k === 410) mati.push(h.endpoint);   // shortcut-nya dihapus atau izinnya dicabut
      if (k && k !== 429 && k < 500 || n) return k;
      await jeda(2000);
    }
  }));
  if (mati.length) await rpc("jp_kabar_mati", { p_endpoint: mati });
  return t.jenis + " " + kode.join(",");
}
