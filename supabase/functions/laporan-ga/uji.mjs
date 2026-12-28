// node supabase/functions/laporan-ga/uji.mjs : Google tiruan, kunci sekali pakai
import { jalankan, masuk, LAPORAN } from "./tarik.js";
import { generateKeyPairSync, createVerify } from "node:crypto";
let bad = 0; const ok = (n, c, x = "") => { console.log((c ? "ok    " : "GAGAL ") + n + (c ? "" : " " + JSON.stringify(x))); if (!c) bad++; };
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const robot = { client_email: "robot@uji.iam.gserviceaccount.com", private_key: privateKey }, J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
let minta = [], simpan = null, mode = "";
const gFetch = async (u, o) => {
  if (u === "https://oauth2.googleapis.com/token") {
    const a = new URLSearchParams(o.body).get("assertion"), [h, p, s] = a.split("."), k = JSON.parse(Buffer.from(p, "base64url"));
    const sah = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s, "base64url"));
    ok("tanda tangan robot sah, hanya izin baca", sah && k.scope.endsWith("analytics.readonly") && k.exp - k.iat === 3600 && k.aud === u && k.iss === robot.client_email, k);
    return mode === "tolak" ? J({ error: "invalid_grant" }, 400) : J({ access_token: "AKSES" });
  }
  const b = JSON.parse(o.body), id = u.match(/^https:\/\/analyticsdata\.googleapis\.com\/v1beta\/properties\/(\d+):runReport$/)?.[1]; minta.push([id, b, o.headers.Authorization]);
  if (mode === "tanpaizin" && id === "22222") return J({ error: { status: "PERMISSION_DENIED", message: "User does not have sufficient permissions" } }, 403);
  if (b.dimensions.some((d) => d.name === "customEvent:drama")) return J({ error: { status: "INVALID_ARGUMENT", message: "Field customEvent:drama is not a valid dimension" } }, 400);
  const n = b.dimensions.length === 3 && b.dimensions[2].name === "eventName" ? 12000 : 2, dari = +b.offset, r = Math.max(0, Math.min(10000, n - dari));
  return J({ rowCount: n, rows: Array.from({ length: r }, (_, i) => ({ dimensionValues: b.dimensions.map((d) => ({ value: d.name + (dari + i) })), metricValues: b.metrics.map(() => ({ value: "3.14159" })) })) });
};
const rpc = (properti) => async (f, a) => f === "lap_tiket" ? (a.p_id === "ada" ? { dari: "2026-12-24", sampai: "2026-12-28", properti } : null) : (simpan = a, a.p_hasil.length);
const uji = async (m, p, r = () => robot, id = "ada") => { mode = m; minta = []; simpan = null; return jalankan(id, { rpc: rpc(p), fetch: gFetch, robot: r }); };

await uji("", { utama: "11111", turnamen: "22222" });
ok("dua properti ditarik", new Set(minta.map((x) => x[0])).size === 2 && minta.every((x) => x[2] === "Bearer AKSES"));
ok("laporan tersimpan selain yang belum didaftarkan", simpan.p_hasil.length === 2 * (LAPORAN.length - 1) && /customEvent:drama is not a valid/.test(simpan.p_catatan), simpan.p_catatan);
const h = simpan.p_hasil.find((x) => x.nama === "peristiwa_harian"); ok("lebih dari 10.000 baris diambil semua, tanpa dobel", h.baris.length === 12000 && new Set(h.baris.map((x) => x.date)).size === 12000);
ok("bentuk baris", JSON.stringify(simpan.p_hasil.find((x) => x.nama === "total").baris[0]) === '{"hostName":"hostName0","activeUsers":3.142,"newUsers":3.142,"sessions":3.142,"averageSessionDuration":3.142,"bounceRate":3.142}');
ok("tidak meminta data pribadi", !JSON.stringify(minta.map((x) => x[1].dimensions)).match(/userId|email|pagePath|pageLocation|city/i));
await uji("tanpaizin", { utama: "11111", turnamen: "22222" }); ok("satu GA tanpa izin, yang lain tetap jalan", simpan.p_hasil.length === LAPORAN.length - 1 && /turnamen: .*PERMISSION_DENIED/.test(simpan.p_catatan));
await uji("tolak", { utama: "11111" }); ok("robot ditolak dicatat", simpan.p_hasil.length === 0 && simpan.p_catatan === "login robot 400 invalid_grant", simpan.p_catatan);
await uji("", { utama: "11111" }, () => JSON.parse("{rusak")); ok("isi secret rusak dicatat tanpa membocorkannya", simpan.p_catatan === "isi GA_AKUN_ROBOT bukan JSON yang utuh", simpan.p_catatan);
await uji("", { utama: "11111" }, () => null); ok("secret kosong dicatat", /bukan berkas JSON/.test(simpan.p_catatan));
await uji("", { utama: "G-XXXX" }); ok("nomor properti salah bentuk ditolak", !minta.length && /harus angka/.test(simpan.p_catatan));
ok("tiket palsu tidak menarik apa pun", await uji("", { utama: "1" }, undefined, "palsu") === "tiket tidak berlaku" && !minta.length && !simpan);
await masuk({ ...robot, private_key: privateKey.replace(/\n/g, "\\n") }, gFetch).then(() => ok("kunci dengan \\n tertulis tetap terbaca", true), (e) => ok("kunci dengan \\n", false, e.message));
console.log(bad ? `ADA ${bad} GAGAL` : "SEMUA LULUS");
