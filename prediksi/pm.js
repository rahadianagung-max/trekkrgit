/* ==========================================================================
   prediksi/pm.js — Prediksi Box Office (fase 1)
   - Klien Supabase (PostgREST + RPC) memakai sesi TrekkrAuth.
   - Matematika LMSR yang SAMA dengan fungsi SQL pm_* (supabase/migrations/21_…).
   - Template pasar: teks pertanyaan/aturan, evaluasi hasil dari data /cinema,
     dan panel analisis (konteks data) per template.
   Spesifikasi: docs/prediksi-box-office-spec.md
   ========================================================================== */
(function (w) {
  "use strict";
  var A = w.TrekkrAuth;
  var REST = A.SUPA_URL + "/rest/v1/";

  // ── Format ──────────────────────────────────────────────────────────────
  var nf = function (v, d) { return Number(v).toLocaleString("id-ID", { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }); };
  var pct = function (p) { return isFinite(p) ? Math.round(p * 100) + "%" : "–"; };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var jt = function (v) { return v >= 1e6 ? nf(v / 1e6, v >= 1e7 ? 1 : 2) + " jt" : nf(Math.round(v / 1e3)) + " rb"; };
  var MON = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
  var DOW = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
  function tgl(iso, short) {
    var d = new Date(iso + "T00:00:00Z");
    return (short ? "" : DOW[d.getUTCDay()] + ", ") + d.getUTCDate() + " " + MON[d.getUTCMonth()].slice(0, short ? 3 : 99) + " " + d.getUTCFullYear();
  }
  function bulan(ym) { var p = ym.split("-"); return MON[+p[1] - 1] + " " + p[0]; }
  function daysIn(ym) { var p = ym.split("-"); return new Date(Date.UTC(+p[0], +p[1], 0)).getUTCDate(); }
  function wib(ts) {
    return new Date(ts).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " WIB";
  }
  function until(ts) {
    var ms = new Date(ts) - Date.now();
    if (ms <= 0) return "ditutup";
    var h = ms / 36e5;
    if (h < 1) return "tutup " + Math.max(1, Math.round(ms / 6e4)) + " menit lagi";
    if (h < 48) return "tutup " + Math.round(h) + " jam lagi";
    return "tutup " + Math.round(h / 24) + " hari lagi";
  }
  // 00:00 WIB pada tanggal ISO → ISO UTC
  function wibMidnight(iso) { return new Date(iso + "T00:00:00+07:00").toISOString(); }
  function addDays(iso, n) { var d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  var norm = function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, ""); };

  // ── LMSR (sama dengan SQL) ──────────────────────────────────────────────
  function lse(a, b) { var m = Math.max(a, b); return m + Math.log(Math.exp(a - m) + Math.exp(b - m)); }
  function price(m) { return 1 / (1 + Math.exp((m.q_no - m.q_yes) / m.b)); }
  function cost(qy0, qn0, qy1, qn1, b) { return 100 * b * (lse(qy1 / b, qn1 / b) - lse(qy0 / b, qn0 / b)); }
  function sharesFor(qs, qo, b, t) {
    var x = t / (100 * b) + lse(qs / b, qo / b);
    return b * (x + Math.log(1 - Math.exp(qo / b - x))) - qs;
  }
  // pratinjau beli: t Tiket di sisi side
  function quoteBuy(m, side, t) {
    var yes = side === "yes", d = yes ? sharesFor(m.q_yes, m.q_no, m.b, t) : sharesFor(m.q_no, m.q_yes, m.b, t);
    var after = { q_yes: m.q_yes + (yes ? d : 0), q_no: m.q_no + (yes ? 0 : d), b: m.b };
    return { shares: d, avg: t / d, payout: 100 * d, after: price(after) };
  }
  function quoteSell(m, side, d) {
    var yes = side === "yes";
    var got = -cost(m.q_yes, m.q_no, m.q_yes - (yes ? d : 0), m.q_no - (yes ? 0 : d), m.b);
    var after = { q_yes: m.q_yes - (yes ? d : 0), q_no: m.q_no - (yes ? 0 : d), b: m.b };
    return { tiket: got, after: price(after) };
  }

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
  function rpc(fn, args) {
    return authedToken().then(function (t) {
      if (!t) throw new Error("Masuk dulu dengan akun Trekkr.");
      return fetch(REST + "rpc/" + fn, { method: "POST", headers: headers(t), body: JSON.stringify(args || {}) }).then(handle);
    });
  }
  function signedIn() { return !!A.session().access_token; }
  function login() { A.setNext(location.pathname + location.search); location.href = A.HOME + "/login"; }

  var api = {
    markets: function () { return get("pm_markets?select=*&order=closes_at.asc"); },
    market: function (slug) { return get("pm_markets?select=*&slug=eq." + encodeURIComponent(slug)).then(function (r) { return r[0] || null; }); },
    series: function (id) {
      return fetch(REST + "rpc/pm_series", { method: "POST", headers: headers(""), body: JSON.stringify({ p_market: id }) }).then(handle);
    },
    me: function () { return rpc("pm_me"); },
    positions: function () { return get("pm_positions?select=*,pm_markets(id,slug,question,status,outcome,q_yes,q_no,b,closes_at)&order=updated_at.desc", true); },
    position: function (id) { return get("pm_positions?select=*&market_id=eq." + id, true).then(function (r) { return r[0] || null; }); },
    myTrades: function (id) { return get("pm_trades?select=*&market_id=eq." + id + "&order=created_at.desc&limit=20", true); },
    buy: function (id, side, t) { return rpc("pm_buy", { p_market: id, p_side: side, p_tiket: t }); },
    sell: function (id, side, s) { return rpc("pm_sell", { p_market: id, p_side: side, p_shares: s }); },
    create: function (a) { return rpc("pm_admin_create", a); },
    update: function (a) { return rpc("pm_admin_update", a); },
    resolve: function (id, outcome, note) { return rpc("pm_admin_resolve", { p_market: id, p_outcome: outcome, p_note: note || null }); },
    voidM: function (id, note) { return rpc("pm_admin_void", { p_market: id, p_note: note || null }); },
  };

  // status tampilan: open | closed (menunggu hasil) | resolved | void
  function phase(m) {
    if (m.status !== "open") return m.status;
    return new Date(m.closes_at) <= Date.now() ? "closed" : "open";
  }

  // ── Data /cinema ────────────────────────────────────────────────────────
  var _data = null;
  function data() {
    if (_data) return _data;
    var f = function (n, opt) {
      return fetch("/cinema/data/" + n + ".json", { cache: "no-store" }).then(function (r) {
        if (!r.ok) { if (opt) return { rows: [] }; throw new Error(n); }
        return r.json();
      });
    };
    _data = Promise.all([f("daily"), f("meta"), f("top10", 1), f("holidays", 1)]).then(function (x) {
      var D = x[0].rows.map(function (r) {
        return { date: r[0], ym: r[0].slice(0, 7), title: String(r[1]), genre: String(r[2]), adm: +r[3], total: +r[4], nat: r[7] == null ? null : +r[7] };
      });
      var T = (x[2].rows || []).map(function (r) {
        return { date: r[0], rank: +r[1], title: String(r[2]), genre: String(r[3]), adm: +r[4], total: +r[5], nat: r[8] == null ? null : +r[8] };
      });
      var H = new Map((x[3].rows || []).map(function (r) { return [String(r[0]), { type: String(r[1]), name: String(r[2]) }]; }));
      var byDate = new Map(D.map(function (r) { return [r.date, r]; }));
      return { D: D, T: T, H: H, meta: x[1], byDate: byDate, last: D[D.length - 1].date };
    });
    return _data;
  }

  // Judul film yang relevan untuk pasar: 10 besar hari terakhir + film #1 60 hari terakhir.
  function filmOptions(X) {
    var seen = new Map();
    var lastT = X.T.length ? X.T[X.T.length - 1].date : "";
    X.T.filter(function (r) { return r.date === lastT; }).forEach(function (r) { seen.set(norm(r.title), r.title); });
    var from = addDays(X.last, -60);
    X.D.filter(function (r) { return r.date >= from; }).forEach(function (r) { if (!seen.has(norm(r.title))) seen.set(norm(r.title), r.title); });
    return Array.from(seen.values());
  }

  // ── Template ────────────────────────────────────────────────────────────
  // Setiap template: label, fields, question(p), rules(p), slug(p), period(p) → {from,to},
  // closes(p) default, evaluate(p, X) → {state:'yes'|'no'|'pending', text}, context(p, X) → html
  var SRC = "Sumber hasil: Cinepoint Top Box Office harian (film #1 per hari), seperti tercatat di data Trekkr /cinema. ";
  var VOID = "Jika data Cinepoint untuk periode ini belum tersedia 21 hari setelah periode berakhir, pasar dibatalkan dan semua Tiket dikembalikan.";

  function monthRows(X, ym) { return X.D.filter(function (r) { return r.ym === ym; }); }

  var TPL = {
    no1_date: {
      label: "Film #1 pada tanggal tertentu",
      fields: ["film", "date"],
      question: function (p) { return "Apakah " + p.film + " jadi film #1 di box office Indonesia pada " + tgl(p.date) + "?"; },
      rules: function (p) {
        return "YA jika film dengan admisi harian tertinggi pada " + tgl(p.date) + " adalah " + p.film + ". TIDAK jika film lain. " + SRC + VOID;
      },
      slug: function (p) { return ("no1-" + norm(p.film).slice(0, 40) + "-" + p.date); },
      period: function (p) { return { from: p.date, to: p.date }; },
      closes: function (p) { return wibMidnight(p.date); },
      evaluate: function (p, X) {
        var r = X.byDate.get(p.date);
        if (!r) return { state: "pending", text: "Data " + tgl(p.date) + " belum ada (data sampai " + tgl(X.last, 1) + ")." };
        var yes = norm(r.title) === norm(p.film);
        return { state: yes ? "yes" : "no", text: "Film #1 pada " + tgl(p.date, 1) + ": " + r.title + " (" + jt(r.adm) + " penonton)." };
      },
      context: function (p, X) {
        var k = norm(p.film), out = [];
        var mine = X.D.filter(function (r) { return norm(r.title) === k; });
        var last14 = X.D.slice(-14);
        var n14 = last14.filter(function (r) { return norm(r.title) === k; }).length;
        out.push(fact("Hari #1 sejauh ini", mine.length ? nf(mine.length) + " hari (terakhir " + tgl(mine[mine.length - 1].date, 1) + ")" : "belum pernah"));
        out.push(fact("#1 dalam 14 hari data terakhir", n14 + " dari 14 hari"));
        var lastT = X.T.length ? X.T[X.T.length - 1].date : null, me = null, top = null;
        if (lastT) {
          X.T.forEach(function (r) { if (r.date === lastT) { if (r.rank === 1) top = r; if (norm(r.title) === k) me = r; } });
          out.push(fact("Peringkat pada " + tgl(lastT, 1), me ? "#" + me.rank + " · " + jt(me.adm) + " penonton" + (top && me.rank > 1 ? " (#1: " + esc(top.title) + ", " + jt(top.adm) + ")" : "") : "tidak di 10 besar"));
        }
        var dow = new Date(p.date + "T00:00:00Z").getUTCDay(), hol = X.H.get(p.date);
        out.push(fact("Hari target", DOW[dow] + (hol ? " · " + esc(hol.name) : dow === 0 || dow === 6 ? " · akhir pekan" : " · hari kerja")));
        return out.join("") + recentTable(X, 7, k);
      },
    },
    no1_days: {
      label: "Jumlah hari #1 dalam sebulan",
      fields: ["film", "month", "min_days"],
      question: function (p) { return "Apakah " + p.film + " jadi film #1 setidaknya " + p.min_days + " hari selama " + bulan(p.month) + "?"; },
      rules: function (p) {
        return "YA jika " + p.film + " menjadi film #1 harian pada ≥ " + p.min_days + " hari dalam " + bulan(p.month) + " (1–" + daysIn(p.month) + "). " + SRC + VOID;
      },
      slug: function (p) { return ("hari-" + norm(p.film).slice(0, 36) + "-" + p.min_days + "-" + p.month); },
      period: function (p) { return { from: p.month + "-01", to: p.month + "-" + String(daysIn(p.month)).padStart(2, "0") }; },
      closes: function (p) { return wibMidnight(p.month + "-01"); },
      evaluate: function (p, X) { return countEval(X, p, function (r) { return norm(r.title) === norm(p.film); }, "hari #1 " + p.film); },
      context: function (p, X) {
        var k = norm(p.film), rows = monthRows(X, p.month);
        var have = rows.filter(function (r) { return norm(r.title) === k; }).length;
        // sebaran historis: berapa hari film #1 teratas tiap bulan menguasai #1
        var per = {}; X.D.forEach(function (r) { var key = r.ym + "|" + norm(r.title); per[key] = (per[key] || 0) + 1; });
        var best = {}; Object.keys(per).forEach(function (key) { var ym = key.split("|")[0]; best[ym] = Math.max(best[ym] || 0, per[key]); });
        var films = Object.values(per), months = Object.keys(best).filter(function (ym) { return ym < X.last.slice(0, 7); });
        var reach = films.filter(function (v) { return v >= p.min_days; }).length;
        var out = [];
        out.push(fact("Sejauh ini di " + bulan(p.month), have + " hari #1 dari " + rows.length + " hari berdata (perlu " + p.min_days + ")"));
        out.push(fact("Film yang pernah ≥ " + p.min_days + " hari #1 dalam sebulan", reach + " kali sejak 2023 (dari " + films.length + " pasangan film-bulan)"));
        out.push(fact("Rata-rata hari #1 film terkuat per bulan", nf(months.reduce(function (s, ym) { return s + best[ym]; }, 0) / Math.max(months.length, 1), 1) + " hari"));
        return out.join("") + recentTable(X, 7, k);
      },
    },
    nat_days: {
      label: "Jumlah hari film nasional #1 dalam sebulan",
      fields: ["month", "min_days"],
      question: function (p) { return "Apakah film nasional jadi #1 setidaknya " + p.min_days + " hari selama " + bulan(p.month) + "?"; },
      rules: function (p) {
        return "YA jika film produksi Indonesia menjadi film #1 harian pada ≥ " + p.min_days + " hari dalam " + bulan(p.month) + " (1–" + daysIn(p.month) + "). Asal film mengikuti kolom Country di direktori Cinepoint (Local = nasional). " + SRC + VOID;
      },
      slug: function (p) { return "nasional-" + p.min_days + "-hari-" + p.month; },
      period: function (p) { return { from: p.month + "-01", to: p.month + "-" + String(daysIn(p.month)).padStart(2, "0") }; },
      closes: function (p) { return wibMidnight(p.month + "-01"); },
      evaluate: function (p, X) { return countEval(X, p, function (r) { return r.nat === 1; }, "hari film nasional #1", function (r) { return r.nat === null; }); },
      context: function (p, X) {
        var mm = p.month.slice(5), rows = monthRows(X, p.month), out = [];
        var have = rows.filter(function (r) { return r.nat === 1; }).length;
        out.push(fact("Sejauh ini di " + bulan(p.month), have + " dari " + rows.length + " hari berdata (perlu " + p.min_days + ")"));
        var hist = natHistory(X).filter(function (h) { return h.ym.slice(5) === mm && h.ym < p.month; });
        out.push(fact("Bulan yang sama tahun lalu", hist.length ? hist.map(function (h) { return h.ym.slice(0, 4) + ": " + h.nat + "/" + h.n + " hari"; }).join(" · ") : "belum ada data"));
        var b = natBase(X, p);
        out.push(fact("Bulan lengkap yang mencapai ≥ " + p.min_days + " hari (disetarakan ke " + daysIn(p.month) + " hari)", b.hit + " dari " + b.n + " bulan · " + pct(b.p)));
        var last6 = natHistory(X).filter(function (h) { return h.full && h.ym < p.month; }).slice(-6);
        return out.join("") + "<h4 class=\"pm-sub\">Hari film nasional #1, 6 bulan lengkap terakhir</h4>" + bars(last6.map(function (h) { return [bulan(h.ym).replace(/(\w{3})\w*/, "$1"), h.nat / h.n, h.nat + "/" + h.n]; }));
      },
    },
  };

  function fact(k, v) { return "<div class=\"pm-fact\"><span>" + esc(k) + "</span><b>" + v + "</b></div>"; }
  function bars(list) {
    return "<div class=\"pm-bars\">" + list.map(function (x) {
      return "<div><span>" + esc(x[0]) + "</span><i style=\"--w:" + Math.round(x[1] * 100) + "%\"></i><b>" + esc(x[2]) + "</b></div>";
    }).join("") + "</div>";
  }
  function recentTable(X, n, k) {
    var rows = X.D.slice(-n).reverse();
    return "<h4 class=\"pm-sub\">Film #1, " + n + " hari data terakhir</h4><table class=\"pm-tbl\"><tbody>" + rows.map(function (r) {
      var me = k && norm(r.title) === k;
      return "<tr" + (me ? " class=\"me\"" : "") + "><td>" + tgl(r.date, 1) + "</td><td>" + esc(r.title) + (r.nat === 1 ? " <em>NAS</em>" : "") + "</td><td class=\"n\">" + jt(r.adm) + "</td></tr>";
    }).join("") + "</tbody></table>";
  }

  // hitung hari yang memenuhi syarat dalam bulan; bisa diputuskan lebih awal
  function countEval(X, p, ok, what, unknown) {
    var rows = monthRows(X, p.month), total = daysIn(p.month);
    var have = rows.filter(ok).length, unk = unknown ? rows.filter(unknown).length : 0;
    var left = total - rows.length;
    var base = have + " " + what + " dari " + rows.length + "/" + total + " hari berdata";
    if (have >= p.min_days) return { state: "yes", text: base + ". Syarat ≥ " + p.min_days + " sudah tercapai." };
    if (have + unk + left < p.min_days) return { state: "no", text: base + ". Sisa hari tidak cukup untuk mencapai " + p.min_days + "." };
    if (!left && unk) return { state: "pending", text: base + "; " + unk + " hari belum diketahui asal filmnya." };
    return { state: "pending", text: base + ". Belum bisa diputuskan." };
  }
  function natHistory(X) {
    var M = {};
    X.D.forEach(function (r) { var m = M[r.ym] || (M[r.ym] = { ym: r.ym, n: 0, nat: 0 }); m.n++; if (r.nat === 1) m.nat++; });
    return Object.values(M).sort(function (a, b) { return a.ym < b.ym ? -1 : 1; }).map(function (m) { m.full = m.n >= daysIn(m.ym) - 1; return m; });
  }
  // peluang dasar: bulan lengkap yang porsi nasionalnya ≥ min/len, Laplace (+1/+2)
  function natBase(X, p) {
    var need = p.min_days / daysIn(p.month);
    var full = natHistory(X).filter(function (h) { return h.full && h.ym < p.month; });
    var hit = full.filter(function (h) { return h.nat / h.n >= need; }).length;
    return { hit: hit, n: full.length, p: (hit + 1) / (full.length + 2) };
  }
  // saran p_model untuk admin (hanya nat_days punya dasar statistik otomatis)
  function suggest(tpl, p, X) {
    if (tpl === "nat_days" && p.month && p.min_days) {
      var b = natBase(X, p);
      return { p: Math.min(.95, Math.max(.05, b.p)), note: "Peluang dasar: " + b.hit + " dari " + b.n + " bulan lengkap sejak 2023 mencapai porsi ≥ " + pct(p.min_days / daysIn(p.month)) + " hari film nasional #1 (dihaluskan Laplace)." };
    }
    if (tpl === "no1_days" && p.film && p.month && p.min_days) {
      var per = {}; X.D.forEach(function (r) { var key = r.ym + "|" + norm(r.title); per[key] = (per[key] || 0) + 1; });
      return { p: null, note: "Isi manual. Konteks: " + Object.values(per).filter(function (v) { return v >= p.min_days; }).length + " pasangan film-bulan sejak 2023 pernah mencapai ≥ " + p.min_days + " hari #1." };
    }
    return { p: null, note: "Isi manual berdasarkan peringkat 10 besar terbaru dan jadwal rilis pesaing." };
  }

  // ── Grafik harga ────────────────────────────────────────────────────────
  function chart(el, series, pModel, closes) {
    var W = el.clientWidth || 600, H = 180, L = 34, R = 8, T = 10, B = 22;
    if (!series.length) { el.innerHTML = ""; return; }
    var t0 = new Date(series[0].t).getTime(), t1 = Math.max(Date.now() < new Date(closes) ? Date.now() : new Date(closes).getTime(), t0 + 36e5);
    var x = function (t) { return L + (W - L - R) * (new Date(t).getTime() - t0) / (t1 - t0); };
    var y = function (p) { return T + (H - T - B) * (1 - p); };
    var pts = series.map(function (s) { return [x(s.t), y(s.p)]; });
    pts.push([x(t1), pts[pts.length - 1][1]]);
    var d = "M" + pts.map(function (p, i) { return i ? "H" + p[0].toFixed(1) + "V" + p[1].toFixed(1) : p[0].toFixed(1) + "," + p[1].toFixed(1); }).join("");
    var grid = [0, .25, .5, .75, 1].map(function (g) {
      return "<line x1=\"" + L + "\" x2=\"" + (W - R) + "\" y1=\"" + y(g) + "\" y2=\"" + y(g) + "\" class=\"g\"/><text x=\"" + (L - 6) + "\" y=\"" + (y(g) + 4) + "\" text-anchor=\"end\">" + Math.round(g * 100) + "</text>";
    }).join("");
    var mod = pModel != null ? "<line x1=\"" + L + "\" x2=\"" + (W - R) + "\" y1=\"" + y(pModel) + "\" y2=\"" + y(pModel) + "\" class=\"mod\"/>" : "";
    el.innerHTML = "<svg viewBox=\"0 0 " + W + " " + H + "\" width=\"100%\" height=\"" + H + "\" role=\"img\" aria-label=\"Harga YA dari waktu ke waktu\">" + grid + mod +
      "<path d=\"" + d + "\" class=\"pub\"/></svg>";
  }

  w.PM = {
    api: api, phase: phase, price: price, quoteBuy: quoteBuy, quoteSell: quoteSell,
    data: data, TPL: TPL, suggest: suggest, filmOptions: filmOptions, chart: chart,
    nf: nf, pct: pct, esc: esc, jt: jt, tgl: tgl, bulan: bulan, wib: wib, until: until, addDays: addDays,
    signedIn: signedIn, login: login,
  };
})(window);
