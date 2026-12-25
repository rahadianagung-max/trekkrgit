/* Fantasy Investor Film (Slate Challenge) — klien bersama.
   - Klien Supabase (PostgREST + RPC) memakai sesi TrekkrAuth (window.TrekkrAuth).
   - Model penonton & simulasi slate (sama dengan mockup /cinema/mockup/slate.html).
   - Rumus MOIC per film identik dengan fungsi SQL fi_film_moic.
   Semua angka film (budget, pra-jual, syarat) = estimasi admin, hanya simulasi. */
(function () {
  "use strict";
  var A = window.TrekkrAuth;
  var REST = A.SUPA_URL + "/rest/v1/";

  // ── Supabase ────────────────────────────────────────────────────────────
  function headers(tok) {
    return { apikey: A.SUPA_ANON, Authorization: "Bearer " + (tok || A.SUPA_ANON), "Content-Type": "application/json" };
  }
  function authedToken() { return A.token().catch(function () { return ""; }); }
  function handle(r) {
    return r.json().catch(function () { return null; }).then(function (d) {
      if (!r.ok) {
        var msg = (d && (d.message || d.hint || d.error)) || ("HTTP " + r.status);
        if (/JWT|jwt/.test(msg)) msg = "Sesi login berakhir. Masuk lagi.";
        throw new Error(msg);
      }
      return d;
    });
  }
  function get(path, needAuth) {
    return (needAuth ? authedToken() : Promise.resolve("")).then(function (t) {
      return fetch(REST + path, { headers: headers(t) }).then(handle);
    });
  }
  function rpc(fn, args, anonOk) {
    return authedToken().then(function (t) {
      if (!t && !anonOk) throw new Error("Masuk dulu dengan akun Trekkr.");
      return fetch(REST + "rpc/" + fn, { method: "POST", headers: headers(t), body: JSON.stringify(args || {}) }).then(handle);
    });
  }
  function signedIn() { return !!(A.session() || {}).access_token; }
  function login() { A.setNext(location.pathname + location.search); location.href = A.HOME + "/login"; }

  var api = {
    seasons: function () { return get("fi_seasons?select=*&order=starts_on.desc"); },
    films: function (sid) { return get("fi_films?select=*&season_id=eq." + sid + "&order=release_date.asc,id.asc"); },
    mySlate: function (sid) {
      if (!signedIn()) return Promise.resolve(null);
      return get("fi_slates?select=*&season_id=eq." + sid, true).then(function (r) { return r[0] || null; });
    },
    save: function (sid, allocs, handleName) { return rpc("fi_save_slate", { p_season: sid, p_allocs: allocs, p_handle: handleName || null }); },
    leaderboard: function (sid) { return rpc("fi_leaderboard", { p_season: sid }, true); },
    crowd: function (sid) { return rpc("fi_crowd", { p_season: sid }, true); },
    isAdmin: function () { return signedIn() ? rpc("fi_is_admin").catch(function () { return false; }) : Promise.resolve(false); },
    adminSeason: function (a) { return rpc("fi_admin_season", a); },
    adminFilm: function (a) { return rpc("fi_admin_film", a); },
    adminFilmDelete: function (id) { return rpc("fi_admin_film_delete", { p_id: id }); },
    adminNote: function (id, note) { return rpc("fi_admin_film_note", { p_id: id, p_note: note || null }); },
    adminActual: function (id, adm, note) { return rpc("fi_admin_actual", { p_id: id, p_adm: adm, p_note: note || null }); },
    adminScore: function (sid) { return rpc("fi_admin_score", { p_season: sid }); }
  };

  // ── Format ──────────────────────────────────────────────────────────────
  function fmt(v, d) { d = d || 0; return Number(v).toLocaleString("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function k(n) { return n >= 1e6 ? fmt(n / 1e6, n >= 1e7 ? 0 : 1) + " jt" : fmt(n / 1e3) + " rb"; }
  function pct(p, d) { return fmt(p * 100, d || 0) + "%"; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var BL = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  // Tanggal kalender "YYYY-MM-DD" dibaca apa adanya (tidak bergeser karena zona waktu browser)
  function ymd(d) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d)); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; }
  function tgl(d) { var x = ymd(d); return x ? x.d + " " + BL[x.m] + " " + x.y : ""; }
  function wib(ts) {
    return new Date(ts).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " WIB";
  }
  function until(ts) {
    var ms = new Date(ts) - new Date(); if (ms <= 0) return "sudah lewat";
    var h = Math.floor(ms / 36e5), d = Math.floor(h / 24);
    return d >= 1 ? d + " hari " + (h % 24) + " jam lagi" : h + " jam " + Math.floor(ms / 6e4) % 60 + " menit lagi";
  }

  // ── Model penonton (data nyata cinema/data, film nasional 2023–2025) ─────
  var GEN = { Horor: { m: 249380, s: 1.92, n: 126 }, Drama: { m: 75480, s: 2.16, n: 88 }, Komedi: { m: 103031, s: 2.14, n: 32 }, Laga: { m: 187540, s: 1.78, n: 10 }, Animasi: { m: 111654, s: 2.36, n: 4 } };
  var IP = { "Orisinal": { m: 90127, s: 1.96, n: 176 }, "Sekuel/franchise": { m: 343813, s: 1.38, n: 21 }, "Novel/komik": { m: 291940, s: 1.53, n: 21 }, "Viral/kisah nyata": { m: 1449574, s: 2.61, n: 20 }, "Remake": { m: 320710, s: 1.55, n: 15 } };
  var ALL_MED = 157766;
  var MON = [0.67, 0.89, 0.49, 1.68, 1.27, 1.22, 1.18, 0.96, 0.67, 0.64, 0.84, 1.48];
  var SM = 0.15, N = 4000;

  function preTot(f) { return (+f.pre_ott || 0) + (+f.pre_tv || 0) + (+f.pre_sp || 0); }
  function model(f, s) {
    var G = GEN[f.genre] || { m: ALL_MED, s: 2 }, I = IP[f.ip] || { m: ALL_MED, s: 2 };
    var mon = (ymd(f.release_date) || { m: 0 }).m;
    var p50 = ALL_MED * Math.pow(G.m / ALL_MED, .5) * Math.pow(I.m / ALL_MED, .5) * Math.sqrt(MON[mon]);
    var sig = 0.65 * (G.s + I.s) / 2;
    var be = Math.max(0, (f.budget - preTot(f) * s.presale_real) * 1e9 / s.npa);
    return { p50: p50, sig: sig, p10: p50 * Math.exp(-1.2816 * sig), p90: p50 * Math.exp(1.2816 * sig), beAdm: be, mon: mon, G: G, I: I };
  }
  // MOIC per Rp 1 M investasi (sama dengan SQL fi_film_moic)
  function filmMoic(f, adm, s) {
    var per1 = ((adm * s.npa / 1e9) + preTot(f) * s.presale_real) / f.budget, cap = f.bep / 100;
    return per1 <= cap ? per1 : cap + (per1 - cap) * f.share / 100;
  }

  function rng(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function gauss(r) { var u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
  function q(a, p) { var s = Array.prototype.slice.call(a).sort(function (x, y) { return x - y; }); return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))]; }
  function mean(a) { var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return a.length ? t / a.length : 0; }

  // Simulasi bersama: matriks MOIC per film per skenario
  function simulate(films, s, seed) {
    var r = rng(seed || 2027), out = films.map(function () { return new Float64Array(N); });
    var M = films.map(function (f) { return model(f, s); });
    for (var i = 0; i < N; i++) {
      var zm = gauss(r);
      for (var j = 0; j < films.length; j++) {
        var m = M[j], si = Math.sqrt(Math.max(m.sig * m.sig - SM * SM, .01));
        out[j][i] = filmMoic(films[j], m.p50 * Math.exp(SM * zm + si * gauss(r)), s);
      }
    }
    films.forEach(function (f, j) {
      var o = out[j], c = 0; for (var i = 0; i < N; i++) if (o[i] >= 1) c++;
      f._m = M[j]; f._pBep = c / N; f._eMoic = mean(o);
    });
    return out;
  }
  function portfolio(out, w) {
    var tot = w.reduce(function (a, b) { return a + b; }, 0); if (!tot) return null;
    var arr = new Float64Array(N), loss = 0, big = 0;
    for (var i = 0; i < N; i++) {
      var sm = 0; for (var j = 0; j < w.length; j++) if (w[j]) sm += w[j] * out[j][i];
      arr[i] = sm / tot; if (arr[i] < 1) loss++; if (arr[i] < .5) big++;
    }
    return { arr: arr, pLoss: loss / N, pBig: big / N, p10: q(arr, .1), p50: q(arr, .5), p90: q(arr, .9), e: mean(arr) };
  }

  // Penonton aktual dari Cinepoint: total kumulatif tertinggi di top10.json
  var _top = null;
  function cinepointTotal(title) {
    if (!title) return Promise.resolve(null);
    _top = _top || fetch("/cinema/data/top10.json").then(function (r) { return r.json(); });
    return _top.then(function (d) {
      var key = title.trim().toLowerCase(), best = null;
      d.rows.forEach(function (r) {
        if (String(r[2]).trim().toLowerCase() === key && (!best || r[5] > best.total)) best = { total: r[5], date: r[0] };
      });
      return best;
    });
  }

  function phase(s) {
    if (s.status === "scored") return "scored";
    if (s.status === "draft") return "draft";
    return new Date(s.lock_at) > new Date() ? "open" : "locked";
  }

  window.FI = {
    api: api, signedIn: signedIn, login: login, phase: phase,
    fmt: fmt, k: k, pct: pct, esc: esc, tgl: tgl, wib: wib, until: until, BL: BL,
    GEN: GEN, IP: IP, MON: MON, N: N, model: model, preTot: preTot, filmMoic: filmMoic,
    simulate: simulate, portfolio: portfolio, q: q, mean: mean, cinepointTotal: cinepointTotal
  };
})();
