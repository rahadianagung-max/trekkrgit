// Edge Function juragan-kabar: dibangunkan database (migrasi 36) dengan {id}, tiket sekali pakai di juragan_kabar_kirim.
// {siapkan: true} membuat kunci pengirim kalau belum ada, lalu mengembalikan kunci publiknya.
import { jalankan, siapkan } from "./kirim.js";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };
const base = Deno.env.get("SUPABASE_URL")!, key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function rpc(fn: string, args: unknown) {
  const r = await fetch(`${base}/rest/v1/rpc/${fn}`, {
    method: "POST", signal: AbortSignal.timeout(10000), body: JSON.stringify(args),
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  });
  if (!r.ok) throw new Error(`${fn} ${r.status}`);
  return r.status === 204 ? null : await r.json();
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const b = await req.json().catch(() => ({}));
  if (b?.siapkan === true) return Response.json({ kunci: await siapkan(rpc) });
  if (typeof b?.id !== "string" || !/^[0-9a-f-]{36}$/.test(b.id)) return new Response(null, { status: 400 });
  // Mengirim setelah menjawab, supaya antrean pg_net tidak tertahan
  EdgeRuntime.waitUntil(jalankan(b.id, { rpc, fetch }).then((r) => console.log(r), (e) => console.error(String(e))));
  return new Response(null, { status: 202 });
});
