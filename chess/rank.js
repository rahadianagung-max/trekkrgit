/* ==========================================================================
   chess/rank.js — akun pemain, leaderboard, dan histori partai.
   Data & perhitungan ELO ada di server (supabase/migrations/24_chess_players_leaderboard.sql);
   perangkat hanya menyimpan token akun. Dipakai game.js lewat window.ChessRank.
   ========================================================================== */
(function (w) {
"use strict";
const Net = w.ChessNet, KEY = "chibi_chess_account", $ = id => document.getElementById(id);
let ui = null, tab = "online", loadNo = 0;

const R = w.ChessRank = {
  me: null,        // {name, email, code, elo, wins, …, ai_elo, …}; null = tamu
  token: null,
  init(o) { ui = o; paint(); R.refresh(); },
  openRank, openReg,

  /* Ambil data akun terbaru. Akun yang sudah tidak ada di server dilupakan. */
  async refresh() {
    if (!R.token) return;
    const t = R.token; let me;
    try { me = await Net.rpc("chess_me", { p_player: t }); } catch (e) { return; }
    if (t !== R.token) return;
    if (me) save(Object.assign(me, { token: t })); else { save(null); ui.toast("Akunmu tidak ditemukan di server. Silakan daftar atau masuk lagi.", 5000); }
  },

  // Partai lawan AI: dicatat sejak mulai, dinilai server saat selesai.
  aiStart(level, side, base, inc) {
    if (!R.token) return null;
    const p = retry(() => Net.rpc("chess_ai_start", { p_player: R.token, p_level: level, p_side: side, p_base: base, p_inc: inc }));
    p.catch(() => {});
    return { token: R.token, id: p };
  },
  async aiFinish(rec, moves, result, reason, undo) {
    const id = await rec.id;
    const r = await retry(() => Net.rpc("chess_ai_finish", { p_player: rec.token, p_game: id, p_moves: moves, p_result: result, p_reason: reason, p_undo: undo }));
    R.refresh();
    return r;
  },
};

const wait = ms => new Promise(r => setTimeout(r, ms));
async function retry(fn) {   // sinyal putus dicoba lagi; penolakan server tidak
  for (let n = 0; ; n++) try { return await fn(); } catch (e) { if (e.server || n >= 3) throw e; await wait(800 * 2 ** n); }
}
function save(a) {
  R.me = a; R.token = a ? a.token : null;
  try { a ? localStorage.setItem(KEY, JSON.stringify(a)) : localStorage.removeItem(KEY); } catch (e) {}
  if (ui) paint();
}
try { const a = JSON.parse(localStorage.getItem(KEY)); if (a && a.token) { R.me = a; R.token = a.token; } } catch (e) {}

const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };
const btn = (text, cls, fn) => { const b = el("button", "btn sm " + cls, text); b.type = "button"; b.onclick = fn; return b; };
const signed = d => (d > 0 ? "+" : d < 0 ? "−" : "±") + Math.abs(d);

function paint() {
  const box = $("rMe"), a = R.me; box.textContent = "";
  if (a) {
    const t = el("div"); t.append(el("b", "", a.name), el("small", "", `Online ${a.elo} · Lawan AI ${a.ai_elo}`));
    box.append(t, btn("Akun", "", () => openReg("code")));
  } else {
    const t = el("div"); t.append(el("strong", "", "Mau namamu ada di sini?"), el("small", "", "Cukup nama dan email. Partaimu ikut tercatat."));
    box.append(t, btn("Daftar", "pri", () => openReg("reg")));
  }
  ui.onAccount();
}

// ── Leaderboard & histori ──────────────────────────────────────────────────
function openRank(t) {
  if (t) tab = t;
  document.querySelector(`[name="rk"][value="${tab}"]`).checked = true;
  if (!$("dRank").open) $("dRank").showModal();
  $("dRank").scrollTop = 0; load(); R.refresh();
}
document.querySelectorAll('[name="rk"]').forEach(x => { x.onchange = () => { tab = x.value; load(); }; });

const NOTE = {
  online: "Dihitung dari partai online antara dua pemain terdaftar. Semua mulai dari ELO 1200.",
  ai: "Dihitung dari partai lawan AI tanpa Undo. Semua mulai dari ELO 1200.",
  hist: "50 partai terakhirmu. Yang tanpa angka ELO tidak masuk peringkat.",
};
async function load() {
  const no = ++loadNo, box = $("rList"), say = (t, ...x) => { box.textContent = ""; const p = el("p", "mut mid", t); box.append(p, ...x); };
  $("rNote").textContent = NOTE[tab];
  if (tab === "hist" && !R.token) return say("Daftar dulu supaya partaimu tercatat di sini.");
  say("Memuat…");
  let d;
  try { d = await Net.rpc(...(tab === "hist" ? ["chess_history", { p_player: R.token }] : ["chess_top", { p_kind: tab, p_player: R.token }])); }
  catch (e) { if (no === loadNo) { const b = btn("Coba lagi", "", load); b.style.alignSelf = "center"; say(e.message, b); } return; }
  if (no !== loadNo) return;
  if (tab === "hist") {
    if (!d.length) return say("Belum ada partai. Main satu, nanti muncul di sini.");
    box.textContent = ""; d.forEach(g => box.append(gameRow(g)));
  } else {
    if (!d.rows.length) return say(tab === "ai" ? "Belum ada yang bermain. Jadilah yang pertama!" : "Belum ada partai berperingkat. Ajak teman yang juga terdaftar!");
    box.textContent = ""; d.rows.forEach(r => box.append(rankRow(r)));
  }
}
function rankRow(r) {
  const x = el("div", "rr" + (r.me ? " me" : "")), t = el("div");
  t.append(el("b", "", r.name + (r.me ? " (kamu)" : "")), el("small", "", `${r.w} menang · ${r.d} seri · ${r.l} kalah`));
  x.append(el("span", "no", ["", "🥇", "🥈", "🥉"][r.rank] || r.rank), t, el("span", "pt", r.elo));
  return x;
}
const WHY = { checkmate: "skakmat", stalemate: "stalemate", material: "materi kurang", repetition: "posisi berulang", fifty: "50 langkah", agreement: "sepakat remis", timeout: "waktu habis", resign: "menyerah" };
function gameRow(g) {
  const x = el("div", "rr"), t = el("div"), when = new Date(g.at);
  t.append(el("b", "", "vs " + g.opp), el("small", "", `${{ w: "Menang", d: "Seri", l: "Kalah" }[g.score]}, ${WHY[g.reason] || g.reason} · ${g.side === "w" ? "Putih" : "Hitam"} · ${when.toLocaleDateString("id-ID", { day: "numeric", month: "short" })} ${when.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}`));
  const p = el("span", "pt " + (g.diff > 0 ? "up" : g.diff < 0 ? "dn" : "na"), g.rated ? signed(g.diff) : "–");
  if (!g.rated) p.title = "Tidak masuk peringkat";
  x.append(el("span", "no", { w: "🏆", d: "🤝", l: "💥" }[g.score]), t, p);
  return x;
}

// ── Daftar / masuk / akun ──────────────────────────────────────────────────
function openReg(v) {
  if (v !== "code" && R.me) v = "code";
  document.querySelectorAll("#dReg [data-r]").forEach(x => { x.hidden = x.dataset.r !== v; });
  document.querySelectorAll("#dReg .err").forEach(x => { x.hidden = true; });
  if (v === "reg" && !$("rName").value) $("rName").value = ui.guestName();
  if (v === "code") { $("cName").textContent = R.me.name; $("cMail").textContent = R.me.email; $("cCode").textContent = R.me.code.replace(/(.{4})/, "$1-"); }
  if (!$("dReg").open) $("dReg").showModal();
  $("dReg").scrollTop = 0; document.querySelector(`#dReg [data-r="${v}"] h2`).focus({ preventScroll: true });
}
async function submit(form, fn) {
  const b = form.querySelector(".pri"), err = form.querySelector(".err"); if (b.disabled) return;
  b.disabled = true; err.hidden = true;
  try { save(await fn()); form.reset(); if ($("dRank").open) load(); return true; }
  catch (e) { err.textContent = e.message; err.hidden = false; }
  finally { b.disabled = false; }
}
$("fReg").onsubmit = async e => {
  e.preventDefault();
  if (await submit(e.target, () => Net.rpc("chess_register", { p_name: $("rName").value, p_email: $("rMail").value }))) { ui.toast(`Selamat datang, ${R.me.name}! 🎉`); openReg("code"); }
};
$("fLogin").onsubmit = async e => {
  e.preventDefault();
  if (await submit(e.target, () => Net.rpc("chess_login", { p_email: $("lMail").value, p_code: $("lCode").value }))) { $("dReg").close(); ui.toast(`Halo lagi, ${R.me.name}! 👋`); }
};
document.querySelectorAll("[data-reg]").forEach(b => { b.onclick = () => openReg(b.dataset.reg); });
$("bCopyCode").onclick = () => ui.copy(R.me.code, "Kode masuk disalin.");
$("bOut").onclick = async () => {
  if (!await ui.ask("Keluar dari akun?", "Untuk masuk lagi kamu butuh email dan kode masuk. Pastikan kodenya sudah disimpan.", "Keluar")) return;
  save(null); $("dReg").close(); if ($("dRank").open) load();
};
})(window);
