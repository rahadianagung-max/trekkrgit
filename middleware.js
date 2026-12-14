// Vercel Routing Middleware.
// 1) liga.trekkr.online → halaman Liga Trekkr. Hanya untuk path "/",
//    karena rewrite di vercel.json kalah oleh index.html untuk root.
// 2) Gerbang password /cinema SEDANG DIMATIKAN (/cinema publik untuk sementara).
//    Untuk mengaktifkan lagi: set CINEMA_GATE = true dan kembalikan
//    '/cinema', '/cinema/:path*' ke matcher. Password dibaca dari env
//    CINEMA_PASSWORD; tanpa env, /cinema ditutup (fail closed).
export const config = { matcher: ['/'] };
const CINEMA_GATE = false;

const LIGA_HOSTS = new Set(['liga.trekkr.online']);
const NEXT = () => new Response(null, { headers: { 'x-middleware-next': '1' } });

export default async function middleware(request) {
  const url = new URL(request.url);
  if (CINEMA_GATE && (url.pathname === '/cinema' || url.pathname.startsWith('/cinema/'))) return cinemaGate(request, url);
  if (LIGA_HOSTS.has(url.hostname)) {
    return new Response(null, { headers: { 'x-middleware-rewrite': new URL('/liga-trekkr-v2.html', url).toString() } });
  }
  return NEXT();
}

// ── /cinema: gerbang password ──
const COOKIE = 'cinema_auth';
const LOGIN_PATH = '/cinema/login';

async function cinemaToken(pw) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('trekkr-cinema:' + pw));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function cookieOf(request, name) {
  const m = (request.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : '';
}

function safeNext(v) {
  return typeof v === 'string' && /^\/cinema(\/|$)/.test(v) && !v.startsWith('//') ? v : '/cinema/';
}

async function cinemaGate(request, url) {
  const pw = process.env.CINEMA_PASSWORD;
  if (!pw) return new Response('Halaman ini belum dikonfigurasi.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex' } });
  const token = await cinemaToken(pw);

  if (url.pathname === LOGIN_PATH) {
    if (request.method !== 'POST') return loginPage(safeNext(url.searchParams.get('next')), '');
    const form = await request.formData().catch(() => null);
    const next = safeNext(form && form.get('next'));
    if (!form || String(form.get('password') || '') !== pw) return loginPage(next, 'Password salah.', 401);
    return new Response(null, {
      status: 303,
      headers: {
        location: next,
        'set-cookie': `${COOKIE}=${token}; Path=/cinema; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
        'cache-control': 'no-store',
      },
    });
  }

  if (cookieOf(request, COOKIE) === token) return NEXT();
  return loginPage(url.pathname + url.search, '', 401);
}

function loginPage(next, err, status = 200) {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const html = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Box Office Indonesia</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:light-dark(#fff,#0e0e0e);color:light-dark(#111,#f1f1f1)}
form{width:min(360px,calc(100% - 32px));border-top:6px solid currentColor;padding-top:14px}h1{font-size:26px;margin:0 0 4px}p{margin:0 0 16px;color:light-dark(#6d6d6d,#9a9a9a)}
input,button{font:inherit;width:100%;min-height:44px;box-sizing:border-box;border-radius:2px}input{padding:8px 10px;border:1px solid light-dark(#dcdcdc,#2c2c2c);background:transparent;color:inherit;margin-bottom:10px}
button{font-weight:600;border:2px solid currentColor;background:light-dark(#111,#f1f1f1);color:light-dark(#fff,#0e0e0e);cursor:pointer}.err{color:light-dark(#e4002b,#ff4258);font-weight:600}a{color:inherit;font-size:13px}</style></head>
<body><form method="post" action="${LOGIN_PATH}"><h1>Box Office Indonesia</h1><p>Halaman privat. Masukkan password.</p>${err ? `<p class="err" role="alert">${esc(err)}</p>` : ''}
<input type="hidden" name="next" value="${esc(next)}"><label for="pw" style="font-size:13px">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
<button type="submit">Masuk</button><p style="margin-top:16px"><a href="/">← trekkr.online</a></p></form></body></html>`;
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}
