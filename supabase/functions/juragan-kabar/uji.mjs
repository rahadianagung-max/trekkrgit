/* Enkripsi, tanda tangan, dan pesan. Jalankan: node supabase/functions/juragan-kabar/uji.mjs */
import assert from "node:assert";
import { enkripsi, vapid, pesan, jalankan, siapkan, b64, un64 } from "./kirim.js";
const S = crypto.subtle, EC = { name: "ECDH", namedCurve: "P-256" };

// Contoh resmi RFC 8291, lampiran A
const pub = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8", raw = un64(pub);
const jwk = { kty: "EC", crv: "P-256", x: b64(raw.slice(1, 33)), y: b64(raw.slice(33)) };
const keys = { publicKey: await S.importKey("jwk", jwk, EC, true, []), privateKey: await S.importKey("jwk", { ...jwk, d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" }, EC, true, ["deriveBits"]) };
const UA = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", AU = "BTBZMqHH6r4Tts7J_aSIgg";
assert.strictEqual(b64(await enkripsi("When I grow up, I want to be a watermelon", UA, AU, { salt: un64("DGv6ra1nlYgDCS1FRnbzlw"), keys })),
  "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");

// Kunci dibuat sekali, tanda tangannya bisa diperiksa dengan kunci publiknya
let c = null; const rpcK = async (_, a) => { if (a.p_pub && !c) c = a; return c && c.p_pub; };
const k1 = await siapkan(rpcK); assert.strictEqual(await siapkan(rpcK), k1);
const v = await vapid("https://web.push.apple.com/x", k1, c.p_priv), [, h, p, s] = v.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=/);
assert(await S.verify({ name: "ECDSA", hash: "SHA-256" }, await S.importKey("raw", un64(k1), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]), un64(s), new TextEncoder().encode(h + "." + p)));
const isi = JSON.parse(Buffer.from(p, "base64url")); assert.strictEqual(isi.aud, "https://web.push.apple.com"); assert(isi.exp < Date.now() / 1000 + 86400);

// Pesan: tidak ada isian kosong, jam dalam WIB
const kini = Date.parse("2026-12-28T10:00:00+07:00"), d = { nama: "Padel Cadel", taruhan: 30, laga: 7, batas: Date.parse("2026-12-28T16:05:00+07:00") / 1000 };
for (const jenis of ["halo", "tantang", "hasil", "tolak", "wo"]) { const m = pesan({ ...d, jenis }, kini); assert(m.judul && m.isi && m.tag && m.url[0] === "/" && !/undefined|null|NaN/.test(JSON.stringify(m)), jenis); }
assert.match(pesan({ ...d, jenis: "tantang" }, kini).isi, /sebelum jam 16\.05 WIB/);
assert.match(pesan({ ...d, jenis: "tantang", batas: Date.parse("2026-12-29T00:10:00+07:00") / 1000 }, kini).isi, /besok jam 00\.10 WIB/);

// Mengulang sekali saat layanan sibuk, melupakan perangkat yang sudah tidak ada, dan tidak tertahan perangkat yang rusak
const calls = [], kirim = []; let sibuk = 0; const ke = ["a", "b"].map(x => ({ endpoint: "https://fcm.googleapis.com/" + x, p256dh: UA, auth: AU }));
ke.push({ endpoint: "https://fcm.googleapis.com/c", p256dh: "B" + "A".repeat(86), auth: AU });
const r = await jalankan("x", { kini, jeda: async () => {}, fetch: async (u, o) => { kirim.push(o); return { status: u.endsWith("a") ? (sibuk++ ? 201 : 503) : 410 }; }, rpc: async (f, a) => { calls.push([f, a]); return f === "jp_kabar_ambil" ? { ...d, jenis: "tantang", pub: k1, priv: c.p_priv, ke } : null; } });
assert.strictEqual(r, "tantang 201,410,rusak"); assert.strictEqual(kirim[0].headers.TTL, String(365 * 60)); assert.deepStrictEqual(calls.at(-1)[1].p_endpoint.sort(), [ke[1].endpoint, ke[2].endpoint]);
assert.strictEqual(await jalankan("x", { rpc: async () => null }), "dilewati");
console.log("ok: enkripsi RFC 8291, tanda tangan, pesan, dan pengiriman ulang");
