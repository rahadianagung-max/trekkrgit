/* ==========================================================================
   chess/game.js — alur permainan & tampilan It's Just Battle Chess.
   Aturan: engine.js · gambar/suara: art.js · AI: ai.js (worker) · online: online.js
   Akun, leaderboard, histori: rank.js
   Warna di dalam kode: 1 = putih, -1 = hitam.
   ========================================================================== */
(function () {
"use strict";
const E = window.ChessEngine, { pieceSVG, SoundFX, battle } = window.ChessArt, Net = window.ChessNet, Rank = window.ChessRank;
const $ = id => document.getElementById(id);
const LS = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem("chibi_chess_" + k)); return v == null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("chibi_chess_" + k, JSON.stringify(v)); } catch (e) {} },
};
const cc = c => c === 1 ? "w" : "b", sideOf = s => s === "w" ? 1 : s === "b" ? -1 : 0, warna = c => c === 1 ? "Putih" : "Hitam";
const PNAME = ["", "pion", "kuda", "gajah", "benteng", "ratu", "raja"], PVAL = [0, 1, 3, 3, 5, 9, 0], GLYPH = ["", "♟", "♞", "♝", "♜", "♛", "♚"];
const timeName = (b, i) => { const v = b + "|" + i, o = [...$("iTime").options].find(x => x.value === v); return o ? o.textContent : b / 60 + "+" + i; };
const calm = matchMedia("(prefers-reduced-motion: reduce)");

// ── Data di perangkat ──────────────────────────────────────────────────────
const stats = Object.assign({ elo: 1200, wins: 0, draws: 0, losses: 0 }, LS.get("stats", {}));
let friends = LS.get("friends", []);
if (!Array.isArray(friends)) friends = [];
let myId = LS.get("player_id", "");
if (!myId) {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  myId = "CHIBI-" + [...crypto.getRandomValues(new Uint8Array(6))].map(x => abc[x % 32]).join("");
  LS.set("player_id", myId);
}
const seats = LS.get("seats", {});   // kode room → token kursi, supaya bisa kembali setelah refresh
function saveSeat(code, token) {
  delete seats[code]; if (token) seats[code] = token;
  const ks = Object.keys(seats); while (ks.length > 8) delete seats[ks.shift()];
  LS.set("seats", seats);
}

// ── Keadaan permainan ──────────────────────────────────────────────────────
const S = {
  mode: "ai", elo: 1200, me: 1, game: new E.Game(), hist: [], over: null, busy: false, usedUndo: false,
  sel: -1, hints: [], pre: null, flip: false, base: 0, inc: 0, ms: { 1: 0, "-1": 0 }, at: 0, started: false,
};
let net = null;       // {room, code, token, st, gameNo, pending, link}
let gen = 0;          // naik setiap papan diganti; animasi lama yang selesai belakangan diabaikan

// ── Pesan ──────────────────────────────────────────────────────────────────
let toastT, shoutT;
function toast(text, ms) {
  const t = $("toast"); t.textContent = text;
  try { t.hidePopover(); } catch (e) {} try { t.showPopover(); } catch (e) {}
  clearTimeout(toastT); toastT = setTimeout(() => { try { t.hidePopover(); } catch (e) {} }, ms || 2600);
}
function shout(text) { const s = $("shout"); s.hidden = true; s.textContent = text; void s.offsetWidth; s.hidden = false; clearTimeout(shoutT); shoutT = setTimeout(() => s.hidden = true, 1100); }
const open = id => { if (!$(id).open) $(id).showModal(); }, close = id => { if ($(id).open) $(id).close(); };
let askDone = null;
function ask(title, text, yes) {
  $("aT").textContent = title; $("aP").textContent = text; $("aYes").textContent = yes; open("dAsk");
  return new Promise(r => { askDone = r; });
}
$("aYes").onclick = () => { const f = askDone; askDone = null; close("dAsk"); if (f) f(true); };
$("aNo").onclick = () => close("dAsk");
$("dAsk").addEventListener("close", () => { const f = askDone; askDone = null; if (f) f(false); });
async function copy(text, ok) {
  try { await navigator.clipboard.writeText(text); }
  catch (e) {
    const t = document.createElement("textarea"), host = document.querySelector("dialog[open]") || document.body;
    t.value = text; host.appendChild(t); t.select(); const done = document.execCommand("copy"); t.remove();
    if (!done) return toast("Gagal menyalin. Tekan lama tautannya untuk menyalin.");
  }
  toast(ok);
}

// ── Papan ──────────────────────────────────────────────────────────────────
const cells = {};
function buildGrid() {
  const g = $("grid"); g.textContent = "";
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const rr = S.flip ? 7 - r : r, cf = S.flip ? 7 - c : c, s = rr * 16 + cf, el = document.createElement("button");
    el.type = "button"; el.dataset.s = s; el.tabIndex = r === 7 && c === 0 ? 0 : -1;
    if (c === 0) el.insertAdjacentHTML("beforeend", `<small class="rk">${8 - rr}</small>`);
    if (r === 7) el.insertAdjacentHTML("beforeend", `<small class="fl">${"abcdefgh"[cf]}</small>`);
    cells[s] = { el, piece: 0, dark: (rr + cf) % 2 === 1 };
    g.appendChild(el);
  }
}
$("grid").addEventListener("click", e => { const b = e.target.closest("button"); if (b) tap(+b.dataset.s); });
$("grid").addEventListener("keydown", e => {
  const d = { ArrowUp: -8, ArrowDown: 8, ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d) return;
  const all = [...$("grid").children], i = all.indexOf(document.activeElement), n = i + d;
  e.preventDefault(); if (i < 0 || n < 0 || n > 63 || (Math.abs(d) === 1 && n >> 3 !== i >> 3)) return;
  all[i].tabIndex = -1; all[n].tabIndex = 0; all[n].focus();
});
function drawBoard() {
  const b = S.game.b, chk = S.game.check() ? S.game.king[S.game.turn] : -1, last = S.hist[S.hist.length - 1];
  for (const k in cells) {
    const s = +k, c = cells[s], p = b[s], hint = S.hints.find(m => E.to(m) === s);
    if (c.piece !== p || c.pc && c.pc.classList.contains("ko")) {
      if (c.pc) { c.pc.remove(); c.pc = null; }
      if (p) { c.pc = document.createElement("div"); c.pc.className = "pc"; c.pc.innerHTML = pieceSVG(p > 0 ? "w" : "b", E.LET[Math.abs(p)]); c.el.appendChild(c.pc); }
      c.piece = p;
    }
    c.el.className = "sq" + (c.dark ? " d" : "") + (last && (last.from === s || last.to === s) ? " last" : "") + (chk === s ? " chk" : "") +
      (S.pre && (S.pre.from === s || S.pre.to === s) ? " pre" : "") + (S.sel === s ? " sel" : "") + (hint !== undefined ? E.flag(hint) & E.CAP ? " cap" : " dot" : "");
    c.el.setAttribute("aria-label", E.name(s) + (p ? ", " + PNAME[Math.abs(p)] + " " + warna(Math.sign(p)).toLowerCase() : "") + (hint !== undefined ? ", bisa ke sini" : ""));
  }
}
function slide(a, b) {
  const pc = cells[b].pc; if (!pc || calm.matches || document.hidden) return;
  const x = cells[a].el.getBoundingClientRect(), y = cells[b].el.getBoundingClientRect();
  cells[b].el.style.zIndex = 4;
  pc.animate([{ transform: `translate(${x.left - y.left}px,${x.top - y.top}px)` }, { transform: "none" }], { duration: 190, easing: "ease-out" }).finished.catch(() => {}).then(() => { cells[b].el.style.zIndex = ""; });
}

// ── Bilah pemain, jam, riwayat, status ─────────────────────────────────────
function nameOf(c) {
  if (S.mode === "local") return warna(c);
  if (S.mode === "ai") return c === S.me ? "Kamu" : `AI (${S.elo})`;
  const st = net && net.st, n = st && st[cc(c)];
  return (n || "Menunggu lawan…") + (c === S.me ? " (kamu)" : "");
}
function left(c) {
  const run = S.started && !S.over && !S.busy && S.base && S.hist.length >= 2 && S.game.turn === c;
  return Math.max(0, S.ms[c] - (run ? performance.now() - S.at : 0));
}
function fmt(ms) {
  if (!S.base) return "∞";
  if (ms < 10000) return "0:0" + (Math.floor(ms / 100) / 10).toFixed(1);
  const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function drawClocks() {
  for (const [id, c] of [["plTop", S.flip ? 1 : -1], ["plBot", S.flip ? -1 : 1]]) {
    const el = $(id).querySelector(".clk"), ms = left(c), t = fmt(ms);
    if (el.textContent !== t) el.textContent = t;
    el.classList.toggle("low", !!S.base && ms < 20000 && !S.over);
  }
}
function drawBars() {
  const lost = { 1: [], "-1": [] };
  for (const h of S.hist) if (h.cap) lost[h.c].push(h.cap);
  const sum = a => a.reduce((x, p) => x + PVAL[p], 0), diff = sum(lost[1]) - sum(lost[-1]);
  for (const [id, c] of [["plTop", S.flip ? 1 : -1], ["plBot", S.flip ? -1 : 1]]) {
    const el = $(id), adv = diff * c;
    el.classList.toggle("w", c === 1); el.classList.toggle("on", S.started && !S.over && S.game.turn === c);
    const av = el.querySelector(".ava"); if (av.dataset.c !== String(c)) { av.dataset.c = c; av.innerHTML = pieceSVG(cc(c), "k"); }
    const elo = S.mode === "online" ? net && net.st[cc(c) + "_elo"] : S.mode === "ai" && c === S.me && Rank.me && Rank.me.ai_elo;
    el.querySelector("b").textContent = nameOf(c) + (elo ? ` · ${elo}` : "");
    const caps = el.querySelector(".caps"); caps.textContent = lost[c].slice().sort((a, b) => PVAL[b] - PVAL[a]).map(p => GLYPH[p]).join("");
    if (adv > 0) { const i = document.createElement("i"); i.textContent = "+" + adv; caps.appendChild(i); }
  }
}
function drawHist() {
  const h = $("hist"); h.textContent = "";
  if (!S.hist.length) { const p = document.createElement("p"); p.className = "mut"; p.textContent = "Belum ada langkah."; h.appendChild(p); return; }
  const ol = document.createElement("ol");
  for (let i = 0; i < S.hist.length; i += 2) {
    const li = document.createElement("li");
    for (const t of [i / 2 + 1 + ".", S.hist[i].san, S.hist[i + 1] ? S.hist[i + 1].san : ""]) { const s = document.createElement("span"); s.textContent = t; li.appendChild(s); }
    ol.appendChild(li);
  }
  h.appendChild(ol); h.scrollTop = h.scrollHeight;
}
let statKey = "";
function drawStatus() {
  const st = net && net.st, el = $("stat"); let text, btns = [];
  const foe = st && S.me ? st[cc(-S.me)] || "Lawan" : "";
  if (!S.started) text = net ? "Menunggu lawan bergabung…" : "Pilih mode permainan di Menu.";
  else if (S.over) text = S.over.title;
  else if (S.mode === "online") {
    const away = S.me && st[cc(-S.me) + "_away"];
    if (net.link === false) text = "📡 Menyambung ulang…";
    else if (st.draw_offer && S.me && st.draw_offer !== cc(S.me)) { text = `🤝 ${foe} menawarkan remis`; btns = [["Terima", () => act("draw_accept"), "go"], ["Tolak", () => act("draw_decline"), ""]]; }
    else if (!S.me) text = `👀 Kamu menonton. Giliran ${nameOf(S.game.turn)}`;
    else if (S.game.turn === S.me) text = S.hist.length ? "Giliranmu!" : "Lawan sudah siap. Kamu jalan duluan!";
    else text = away > 40 ? `💤 ${foe} sedang tidak di halaman ini` : st.draw_offer ? `Tawaran remis terkirim. Giliran ${foe}` : `Giliran ${foe}…`;
  } else if (S.mode === "ai") text = S.game.turn === S.me ? "Giliranmu!" : "AI sedang berpikir…";
  else text = "Giliran " + warna(S.game.turn);
  if (S.started && !S.over && S.game.check()) text = "SKAK! " + text;
  if (statKey !== text) {
    statKey = text; el.textContent = ""; const s = document.createElement("span"); s.textContent = text; el.appendChild(s);
    for (const [t, f, k] of btns) { const b = document.createElement("button"); b.className = "btn sm " + k; b.textContent = t; b.onclick = f; el.appendChild(b); }
  }
  const play = S.started && !S.over, mine = play && (S.mode !== "online" || S.me);
  $("bUndo").hidden = S.mode === "online"; $("bUndo").disabled = !play || !S.hist.length; $("bDraw").disabled = !mine || S.hist.length < 2; $("bResign").disabled = !mine;
  document.title = (document.hidden && S.mode === "online" && play && S.me === S.game.turn ? "● Giliranmu! " : "") + "It's Just Battle Chess | Trekkr";
}
function draw() { drawBoard(); drawBars(); drawClocks(); drawHist(); drawStatus(); }

// ── Mulai / ulang papan ────────────────────────────────────────────────────
function reset(o) {
  gen++; Object.assign(S, { game: new E.Game(), hist: [], over: null, busy: false, usedUndo: false, rec: null, sel: -1, hints: [], pre: null, started: true }, o);
  S.ms = { 1: S.base * 1000, "-1": S.base * 1000 }; S.at = performance.now();
  $("fx").getContext("2d").clearRect(0, 0, 9999, 9999); $("frame").classList.remove("shake"); close("dOver"); close("dPromo");
  if (S.mode === "ai" && S.started) S.rec = Rank.aiStart(S.elo, cc(S.me), S.base, S.inc);
  buildGrid(); draw();
}
function startLocal(mode, side) {
  const [base, inc] = $("iTime").value.split("|").map(Number), me = mode === "local" ? 0 : side === "r" ? (Math.random() < 0.5 ? 1 : -1) : sideOf(side);
  reset({ mode, me, base, inc, elo: +$("iElo").value, flip: me === -1 });
  close("dMenu"); aiTurn();
}

// ── Memilih & melangkah ────────────────────────────────────────────────────
const controls = c => S.mode === "local" || c === S.me;
function deselect() { S.sel = -1; S.hints = []; }
async function tap(s) {
  if (!S.started) return open("dMenu");
  if (S.over || (S.mode === "online" && !S.me)) return;
  const p = S.game.b[s], turn = S.game.turn;

  if (S.busy || !controls(turn)) {   // giliran lawan: siapkan premove
    if (S.mode === "local") return;
    if (S.sel >= 0 && S.sel !== s) { S.pre = { from: S.sel, to: s }; deselect(); SoundFX.select(); }
    else if (p * S.me > 0 && S.sel !== s) { S.pre = null; S.sel = s; S.hints = []; SoundFX.select(); }
    else { S.pre = null; deselect(); }
    return drawBoard();
  }
  const options = S.hints.filter(m => E.to(m) === s);
  if (options.length) {
    let m = options[0];
    if (E.promo(m)) { const g = gen, t = await askPromo(turn); if (!t || g !== gen || S.over || S.game.turn !== turn) return; m = options.find(x => E.promo(x) === t); }
    return play(m);
  }
  if (p * turn > 0 && S.sel !== s) { S.sel = s; S.hints = S.game.moves(s); SoundFX.select(); } else deselect();
  drawBoard();
}
let promoDone = null;
function askPromo(c) {
  const box = $("promo"); box.textContent = "";
  for (const t of [E.Q, E.R, E.B, E.N]) {
    const b = document.createElement("button"); b.innerHTML = pieceSVG(cc(c), E.LET[t]) + ["", "", "Kuda", "Gajah", "Benteng", "Ratu"][t];
    b.onclick = () => { const f = promoDone; promoDone = null; close("dPromo"); f(t); }; box.appendChild(b);
  }
  open("dPromo"); return new Promise(r => { promoDone = r; });
}
$("dPromo").addEventListener("close", () => { const f = promoDone; promoDone = null; if (f) f(0); });

/* Jalankan langkah legal. o.remote = dari server; o.quick = tanpa animasi. */
function play(m, o) {
  o = o || {};
  const g = S.game, c = g.turn, from = E.from(m), to = E.to(m), fl = E.flag(m), type = Math.abs(g.b[from]);
  const vs = fl & E.EP ? to + 16 * c : to, cap = Math.abs(g.b[vs]), uci = g.uci(m), san = g.san(m), ply = S.hist.length;
  if (S.base && !o.remote) S.ms[c] = left(c) + S.inc * 1000;
  deselect(); if (controls(c)) S.pre = null;

  const commit = () => {
    g.move(m); S.hist.push({ from, to, cap, c, uci, san, ms: Object.assign({}, S.ms) });
    S.busy = false; S.at = performance.now();
    if (o.quick) return;
    draw(); slide(from, to);
    if (fl & E.OO) slide(to + 1, to - 1); else if (fl & E.OOO) slide(to - 2, to + 1);
    const end = g.status();
    if (end) finish(end.result, end.reason);
    else if (g.check()) { SoundFX.check(); shout("SKAK!"); }
    if (S.mode === "online") { sync(); }
    if (S.over) return;
    if (S.pre && controls(g.turn)) {
      const p = S.pre, x = g.moves(p.from).find(y => E.to(y) === p.to); S.pre = null;
      if (x !== undefined) { const id = gen; setTimeout(() => { if (id === gen && !S.over && !S.busy && controls(S.game.turn) && S.hist.length === ply + 1) play(x); }, 90); }
      drawBoard();
    }
    aiTurn();
  };

  if (S.mode === "online" && !o.remote) {   // tampil dulu, kirim bersamaan
    g.move(m); const end = g.status(); g.undo();
    sendMove(ply, uci, end && end.reason, !!cap);
  }
  if (!cap || o.quick || document.hidden || calm.matches) { if (!o.quick) cap ? SoundFX.battle(E.LET[type]) : SoundFX.move(); return commit(); }
  S.busy = true; drawBoard(); drawClocks();
  const id = gen, fr = $("frame").getBoundingClientRect(), at = s => { const r = cells[s].el.getBoundingClientRect(); return { x: r.left - fr.left + r.width / 2, y: r.top - fr.top + r.height / 2, size: r.width }; };
  $("frame").classList.remove("shake");
  battle($("fx"), E.LET[type], at(from), at(vs), () => { if (id !== gen) return; $("frame").classList.add("shake"); if (cells[vs].pc) cells[vs].pc.classList.add("ko"); }, () => { if (id === gen) { $("frame").classList.remove("shake"); commit(); } });
}

// ── Akhir partai ───────────────────────────────────────────────────────────
const WHY = {
  checkmate: ["Skakmat! 👑"], stalemate: ["Stalemate! 🤝", "Tidak ada langkah legal tersisa."], material: ["Remis 🤝", "Bidak yang tersisa tidak cukup untuk skakmat."],
  repetition: ["Remis 🤝", "Posisi yang sama terjadi tiga kali."], fifty: ["Remis 🤝", "50 langkah tanpa makan bidak atau gerak pion."], agreement: ["Remis 🤝", "Kedua pemain sepakat seri."],
  timeout: ["Waktu habis! ⏰"], resign: ["Menyerah 🏳️"], foul: ["Partai dihentikan ⚠️", "Langkah atau hasil dari lawan tidak sesuai aturan."],
};
function finish(result, reason) {
  if (S.over) return;
  const win = sideOf(result), w = WHY[reason] || WHY.agreement, iWon = S.me && win === S.me;
  S.over = { result, reason, title: w[0] }; S.busy = false; S.pre = null; deselect();
  const who = c => S.mode === "local" || !S.me ? nameOf(c) : c === S.me ? "Kamu" : S.mode === "ai" ? "AI" : nameOf(c);
  $("oE").textContent = reason === "foul" ? "⚠️" : !win ? "🤝" : !S.me || iWon ? "🏆" : "💪";
  $("oT").textContent = w[0];
  $("oP").textContent = w[1] || (reason === "resign" ? `${who(-win)} menyerah. ` : reason === "timeout" ? `${who(-win)} kehabisan waktu. ` : "") + `${who(win)} menang!`;
  $("oElo2").hidden = S.mode !== "ai"; $("oReg").hidden = S.mode !== "ai" || !!Rank.me;
  if (S.mode === "ai") {
    if (S.rec) saveAI(result, reason);
    else if (S.usedUndo) $("oElo2").textContent = "Kamu memakai Undo, jadi ELO tidak berubah.";
    else {
      const sc = !win ? 0.5 : iWon ? 1 : 0, old = stats.elo;
      stats.elo = Math.max(100, old + Math.round(32 * (sc - 1 / (1 + 10 ** ((S.elo - old) / 400)))));
      stats[sc === 1 ? "wins" : sc ? "draws" : "losses"]++; LS.set("stats", stats); drawStats();
      showElo("ELO di perangkat ini", old, stats.elo - old);
    }
  }
  drawAgain(); draw();
  const id = gen; setTimeout(() => { if (id === gen && S.over) { close("dAsk"); close("dPromo"); open("dOver"); } }, reason === "checkmate" ? 900 : 250);
}
function showElo(label, old, d) { $("oElo2").innerHTML = `${label}<br><b>${old} → ${old + d} (${d >= 0 ? "+" : ""}${d})</b>`; $("oElo2").hidden = false; }
async function saveAI(result, reason) {   // pemain terdaftar: server yang menghitung ELO
  const id = gen, box = $("oElo2");
  if (!S.hist.length) { box.hidden = true; return; }
  box.textContent = "Menyimpan hasil…";
  let show;
  try {
    const r = await Rank.aiFinish(S.rec, S.hist.map(h => h.uci), result, reason, S.usedUndo);
    show = () => r.diff != null ? showElo("ELO lawan AI", r.elo, r.diff) : box.textContent = S.usedUndo ? "Tercatat di histori. Kamu memakai Undo, jadi ELO tidak berubah." : "Tercatat di histori. Partai terlalu singkat untuk mengubah ELO.";
  } catch (e) { show = () => { box.textContent = "Partai ini tidak tercatat. " + e.message; }; }
  if (id === gen) show();
}
const SKIP = {
  guest: "Partai ini tidak masuk peringkat karena salah satu pemain belum terdaftar.", self: "Kamu melawan akunmu sendiri, jadi ELO tidak berubah.",
  short: "Partai terlalu singkat untuk mengubah ELO.", limit: "Kalian sudah 10 partai berperingkat dalam 24 jam, jadi ELO tidak berubah.",
};
function drawRating() {   // akhir partai online
  const st = net && net.st, r = st && st.status === "ended" && S.me && S.over.reason !== "foul" ? st.rating || { skip: "guest" } : null;
  $("oElo2").hidden = !r; $("oReg").hidden = !r || !!Rank.me; if (!r) return;
  if (r.skip) { $("oElo2").textContent = SKIP[r.skip] || ""; return; }
  showElo("ELO online", ...r[cc(S.me)]);
  if (net.rated !== st.game) { net.rated = st.game; Rank.refresh(); }
}
function drawAgain() {
  const b = $("oAgain"); b.hidden = false; b.disabled = false; b.textContent = "Main lagi! ✨";
  if (S.mode !== "online") return;
  drawRating();
  const st = net && net.st;
  if (!S.me || !st || S.over.reason === "foul") { b.hidden = true; return; }
  if (st.rematch === cc(S.me)) { b.disabled = true; b.textContent = "Menunggu jawaban lawan…"; }
  else if (st.rematch) b.textContent = `${st[cc(-S.me)]} mengajak lagi. Gas! 🔥`;
  else b.textContent = "Tanding ulang (tukar warna) ✨";
}
$("oAgain").onclick = () => { if (S.mode === "online") return act("rematch"); const me = S.me; reset({ flip: S.flip, me }); aiTurn(); };
$("oReg").onclick = () => Rank.openReg("reg");
$("oView").onclick = () => close("dOver");
$("oMenu").onclick = () => { close("dOver"); openMenu("home"); };

// ── AI ─────────────────────────────────────────────────────────────────────
let worker = null, aiId = 0, aiFail = 0;
function aiTurn() {
  if (S.mode !== "ai" || S.over || S.busy || !S.started || S.game.turn === S.me) return;
  if (!worker) {
    worker = new Worker("/chess/ai.js");
    worker.onmessage = e => { aiFail = 0; if (worker.cb) worker.cb(e.data); };
    worker.onerror = () => {   // berkas AI gagal diambil (sinyal putus): coba lagi sendiri
      worker.terminate(); worker = null;
      if (++aiFail <= 4) setTimeout(aiTurn, 700 * aiFail); else { aiFail = 0; toast("AI gagal dimuat. Periksa koneksi, lalu muat ulang halaman ini.", 5000); }
    };
  }
  const id = ++aiId, g = gen, t0 = performance.now(), n = S.hist.length;
  worker.cb = d => {
    if (d.id !== id) return;
    setTimeout(() => { if (g === gen && !S.over && S.mode === "ai" && S.hist.length === n) play(S.game.parse(d.uci)); }, Math.max(0, 450 - (performance.now() - t0)));
  };
  worker.postMessage({ id, moves: S.hist.map(h => h.uci), elo: S.elo });
}

// ── Online ─────────────────────────────────────────────────────────────────
const link = code => location.origin + location.pathname.replace(/index\.html$/, "") + "?room=" + code;
function setUrl(code) { history.replaceState(null, "", code ? link(code) : location.pathname); }

function enter(st, token) {
  dropRoom();
  if (token) { saveSeat(st.code, token); LS.set("last_room", st.code); }
  net = { code: st.code, token, st, gameNo: -1, pending: false, link: true };
  net.room = new Net.Room(st.code, token, s => { if (net && net.code === s.code) { net.st = s; sync(); } }, (up, err) => {
    if (!net) return;
    if (err) { const waiting = net.st.status === "waiting"; toast(err.message, 4000); forget(); if (waiting || !S.over) openMenu("home"); return; }
    net.link = up; drawStatus();
  });
  setUrl(st.code); sync();
}
function dropRoom() { if (net) { net.room.stop(); net = null; } }
function forget() {   // tinggalkan room sepenuhnya
  if (net) { saveSeat(net.code, null); if (LS.get("last_room") === net.code) LS.set("last_room", ""); }
  dropRoom(); setUrl(null);
  if (S.mode === "online") reset({ mode: "ai", me: 1, base: 0, inc: 0, flip: false, started: false });
}

/* Samakan papan dengan keadaan resmi di server. */
function sync() {
  if (!net) return;
  const st = net.st, me = sideOf(st.you);
  if (st.status === "cancelled") return;
  if (st.status === "waiting") {
    if (net.gameNo !== 0) { net.gameNo = 0; reset({ mode: "online", me, base: st.base, inc: st.inc, flip: me === -1, started: false }); showWait(); }
    return;
  }
  if (net.gameNo !== st.game) {
    const again = net.gameNo > 0; net.gameNo = st.game; net.pending = false;
    reset({ mode: "online", me, base: st.base, inc: st.inc, flip: me === -1 });
    close("dMenu");
    if (!st.moves.length && me) { SoundFX.check(); toast(again ? `Partai baru! Sekarang kamu ${warna(me)}.` : `${st[cc(-me)]} siap bertanding. Kamu ${warna(me)}!` + (st.rated ? " Partai ini masuk peringkat 🏆" : ""), 3500); }
  }
  if (S.busy) return drawStatus();   // dipanggil lagi begitu animasi selesai
  const mine = S.hist.map(h => h.uci), srv = st.moves, same = mine.every((u, i) => i >= srv.length || u === srv[i]);
  if (same && mine.length > srv.length && net.pending) return drawStatus();
  if (!same || mine.length > srv.length) {   // langkah kita ditolak server: bangun ulang
    reset({}); mine.length = 0;
  }
  if (srv.length > mine.length) {
    const jump = srv.length - mine.length > 1;
    for (let i = mine.length; i < srv.length; i++) {
      const m = S.game.parse(srv[i]);
      if (m === null) { net.room.stop(); return finish("", "foul"); }
      play(m, { remote: true, quick: jump });
      if (!jump) return;                     // play() memanggil sync() lagi setelah selesai
    }
  }
  S.ms = { 1: st.w_ms, "-1": st.b_ms }; S.at = performance.now();
  if (st.status === "ended" && !S.over) {
    const board = S.game.status(), claims = !["resign", "timeout", "agreement"].includes(st.reason);
    if (claims && (!board || board.result !== st.result) && srv.length < 1000) { net.room.stop(); return finish("", "foul"); }
    finish(st.result, st.reason);
  }
  if (S.over) drawAgain();
  draw();
}
async function sendMove(ply, uci, end, isBattle) {
  const n = net; n.pending = true;
  try { await n.room.move(ply, uci, end || null, isBattle); }
  catch (e) { toast(e.message, 3500); }
  finally { n.pending = false; if (net === n) { sync(); n.room.refresh(); } }
}
async function act(a) { if (!net) return; try { await net.room.act(a); } catch (e) { toast(e.message); } }

function invText() { const s = net.st, me = s[s.you]; return `${me} mengajakmu tanding It's Just Battle Chess ⚔️ (${timeName(s.base, s.inc)}). Buka tautan ini untuk langsung main:`; }
function showWait() {
  $("wCode").textContent = net.code; $("wWa").href = "https://wa.me/?text=" + encodeURIComponent(invText() + "\n" + link(net.code));
  $("wShare").hidden = !navigator.share; openMenu("wait");
}
$("wCopy").onclick = () => copy(link(net.code), "Tautan disalin. Kirim ke temanmu!");
$("wShare").onclick = () => navigator.share({ title: "It's Just Battle Chess", text: invText(), url: link(net.code) }).catch(() => {});
$("wCancel").onclick = async () => { const n = net; $("wCancel").disabled = true; await act("cancel"); $("wCancel").disabled = false; if (net === n && n && n.st.status !== "playing") { forget(); openMenu("home"); } };

/* Boleh meninggalkan partai sekarang? (online = menyerah) */
async function mayLeave() {
  if (S.mode !== "online" || !net) return true;
  if (net.st.status === "waiting") await act("cancel");
  else if (net.st.status === "playing" && S.me && !S.over) {
    if (!await ask("Tinggalkan partai?", "Partai online masih berjalan. Kalau keluar, kamu dianggap menyerah.", "Ya, keluar")) return false;
    await act("resign");
  }
  forget(); return true;
}

// Dibuka lewat tautan undangan atau kode
let joining = null, jFull = false;
async function openRoom(code) {
  code = code.trim().toUpperCase();
  if (net && net.code === code) return close("dMenu");
  const token = seats[code], st = await Net.peek(code, token);
  if (!await mayLeave()) return;
  if (st.you) return enter(st, token);
  joining = code; setUrl(code);
  const host = st.w || st.b, full = st.status !== "waiting";
  $("jTitle").textContent = full ? "Room sudah penuh" : `${host} menantangmu! ⚔️`;
  $("jInfo").textContent = full ? `${st.w} lawan ${st.b}. Kamu tetap bisa menonton.` : `${timeName(st.base, st.inc)} · kamu main sebagai ${st.w ? "Hitam ♚" : "Putih ♔"}`;
  jFull = full; drawAccount(); $("jGo").textContent = full ? "👀 Tonton" : "⚔️ Terima tantangan"; joining = { code, full, st };
  $("jName").value = LS.get("name", ""); $("jErr").hidden = true; openMenu("join");
}
document.querySelector('[data-v="join"]').onsubmit = async e => {
  e.preventDefault();
  if (joining.full) { close("dMenu"); return enter(joining.st, null); }
  const name = $("jName").value.trim(); if (name) LS.set("name", name);
  await working($("jGo"), $("jErr"), async () => { const st = await Net.join(joining.code, name, Rank.token); enter(st, st.token); });
};
async function working(btn, err, fn) {
  btn.disabled = true; err.hidden = true;
  try { await fn(); } catch (e) { err.textContent = e.message; err.hidden = false; }
  btn.disabled = false;
}

// ── Menu ───────────────────────────────────────────────────────────────────
let setup = "ai", inviting = null, view = "home";
function openMenu(v) {
  view = v;
  if (v === "home") {
    inviting = null; const code = LS.get("last_room", "");
    $("bResume").hidden = !(code && seats[code] && !net); $("bResume").textContent = "▶️ Lanjutkan room " + code; $("bResume").dataset.code = code;
  }
  if (v === "ai" || v === "local" || v === "online") {
    setup = v; $("sErr").hidden = true;
    $("sTitle").textContent = { ai: "Lawan AI", local: "Berdua di satu layar", online: "Main online" }[v];
    $("sGo").textContent = v === "online" ? "⚔️ Buat room & undang teman" : "✨ Mulai main";
    document.querySelectorAll("[data-for]").forEach(x => { x.hidden = !x.dataset.for.split(" ").includes(v); });
    $("sInvite").hidden = !inviting; if (inviting) $("sInvite").textContent = `Mengajak ${inviting.name}. Ajakan muncul di layarnya kalau dia sedang membuka game ini.`;
    $("sJoin").hidden = v !== "online" || !!inviting;
    if (v === "online") $("iName").value = LS.get("name", "");
    drawAccount();
    v = "setup";
  }
  document.querySelectorAll("#dMenu [data-v]").forEach(x => { x.hidden = x.dataset.v !== v; });
  open("dMenu"); $("dMenu").scrollTop = 0;
  document.querySelector(`#dMenu [data-v="${v}"] h2`).focus({ preventScroll: true });
}
$("dMenu").addEventListener("cancel", e => { if (view === "wait") e.preventDefault(); else if (view === "join") setUrl(net ? net.code : null); });
document.querySelectorAll("[data-go]").forEach(b => { b.onclick = () => openMenu(b.dataset.go); });
document.querySelectorAll("[data-close]").forEach(b => { b.onclick = () => b.closest("dialog").close(); });
document.querySelector("[data-leave]").onclick = () => { setUrl(net ? net.code : null); openMenu("home"); };
document.querySelector('[data-v="setup"]').onsubmit = async e => {
  e.preventDefault();
  const side = document.querySelector('[name="side"]:checked').value;
  if (document.activeElement === $("iCode") && setup === "online") return $("bCode").click();
  if (!await mayLeave()) return;
  if (setup !== "online") return startLocal(setup, side);
  const name = $("iName").value.trim(), [b, i] = $("iTime").value.split("|").map(Number); if (name) LS.set("name", name);
  await working($("sGo"), $("sErr"), async () => { const st = await Net.create(name, b, i, side, inviting && inviting.id, Rank.token); enter(st, st.token); });
};
$("bCode").onclick = () => {
  const c = $("iCode").value.trim();
  if (!/^[a-z0-9]{6}$/i.test(c)) { $("sErr").textContent = "Kode room terdiri dari 6 huruf atau angka."; $("sErr").hidden = false; return; }
  if ($("iName").value.trim()) LS.set("name", $("iName").value.trim());
  working($("bCode"), $("sErr"), () => openRoom(c));
};
$("bResume").onclick = async () => { try { await openRoom($("bResume").dataset.code); } catch (e) { toast(e.message, 4000); if (e.server) { saveSeat($("bResume").dataset.code, null); openMenu("home"); } } };
$("iElo").oninput = () => { $("oElo").textContent = $("iElo").value; };

// ── Tombol permainan ───────────────────────────────────────────────────────
$("bMenu").onclick = () => openMenu(net && net.st.status === "waiting" ? "wait" : "home");
$("bFlip").onclick = () => { if (S.busy) return; S.flip = !S.flip; buildGrid(); draw(); };
$("bUndo").onclick = () => {
  if (S.over || S.busy || S.mode === "online" || !S.hist.length) return;
  let n = 1;
  if (S.mode === "ai") { n = S.game.turn === S.me ? 2 : 1; if (S.hist.length < n) return toast("Belum ada langkahmu yang bisa diulang."); S.usedUndo = true; }
  gen++; aiId++; while (n--) { S.game.undo(); S.hist.pop(); }
  const h = S.hist[S.hist.length - 1]; S.ms = h ? Object.assign({}, h.ms) : { 1: S.base * 1000, "-1": S.base * 1000 };
  S.at = performance.now(); S.pre = null; deselect(); draw(); aiTurn();
};
$("bDraw").onclick = async () => {
  if (S.over) return;
  if (S.mode === "online") { if (net.st.draw_offer === cc(S.me)) return toast("Tawaran remismu masih menunggu jawaban."); await act("draw_offer"); return; }
  const g = gen;
  if (S.mode === "local") { if (await ask("Remis?", "Kedua pemain setuju mengakhiri partai dengan seri?", "Ya, remis") && g === gen) finish("draw", "agreement"); return; }
  // AI menerima bila tidak unggul materi dan partai sudah berjalan cukup jauh
  let mat = 0; for (let s = 0; s < 120; s++) if (!(s & 0x88)) mat += Math.sign(S.game.b[s]) * PVAL[Math.abs(S.game.b[s])];
  mat *= -S.me;
  if (mat <= -3 || (mat <= 0 && S.hist.length >= 60)) finish("draw", "agreement"); else toast("AI menolak remis. Lanjut bertarung!");
};
$("bResign").onclick = async () => {
  if (S.over) return;
  const g = gen, c = S.mode === "local" ? S.game.turn : S.me;
  if (!await ask("Yakin menyerah?", S.mode === "local" ? `${warna(c)} menyerah dan lawannya menang.` : "Lawanmu akan dinyatakan menang.", "Ya, menyerah") || g !== gen || S.over) return;
  if (S.mode === "online") return act("resign");
  gen++; finish(cc(-c), "resign");
};
let flagT = 0;
setInterval(() => {
  if (!S.started || S.over || !S.base || S.busy) return;
  drawClocks();
  const c = S.game.turn;
  if (left(c) > 0) return;
  if (S.mode !== "online") return finish(cc(-c), "timeout");
  if (S.me && !net.pending && Date.now() - flagT > 1500) { flagT = Date.now(); act("timeout"); }
}, 100);
document.addEventListener("visibilitychange", drawStatus);

// ── Suara, statistik, teman ────────────────────────────────────────────────
function drawSound() { $("bSound").textContent = SoundFX.enabled ? "🔊" : "🔇"; $("bSound").setAttribute("aria-pressed", SoundFX.enabled); }
SoundFX.enabled = LS.get("sound", true); drawSound();
$("bSound").onclick = () => { SoundFX.enabled = !SoundFX.enabled; LS.set("sound", SoundFX.enabled); drawSound(); };
function drawStats() { const a = Rank.me || stats; $("elo").textContent = a.elo; $("wdl").textContent = `${Rank.me ? "Online: " : ""}${a.wins} menang · ${a.draws} seri · ${a.losses} kalah`; }
/* Semua bagian yang berbeda antara tamu dan pemain terdaftar */
function drawAccount() {
  const a = Rank.me;
  $("iNameF").hidden = setup !== "online" || !!a; $("jNameF").hidden = jFull || !!a;
  $("iAs").hidden = setup !== "online"; $("jAs").hidden = jFull;
  for (const id of ["iAs", "jAs"]) {
    const p = $(id); p.textContent = "";
    if (a) { const b = document.createElement("b"); b.textContent = a.name; p.append("Main sebagai ", b, ` · ELO ${a.elo}`); }
    else { const b = document.createElement("button"); b.type = "button"; b.className = "lnk"; b.textContent = "Daftar"; b.onclick = () => Rank.openReg("reg"); p.append(b, " supaya partai lawan pemain terdaftar masuk peringkat."); }
  }
  $("mRank").textContent = a ? `${a.name}, ELO ${a.elo}` : "Daftar pakai nama & email";
  if (a) $("oReg").hidden = true;
  drawStats(); drawBars();
}
function drawFriends() {
  $("nFriends").textContent = friends.length; $("myId").textContent = myId;
  const box = $("friends"); box.textContent = "";
  friends.forEach((f, i) => {
    const row = document.createElement("div"); row.className = "fr";
    row.innerHTML = '<div><b></b><small></small></div><button class="btn sm pri">⚔️ Ajak</button><button class="btn sm bad" aria-label="Hapus">🗑️</button>';
    row.querySelector("b").textContent = f.name; row.querySelector("small").textContent = f.id;
    const [go, del] = row.querySelectorAll("button");
    go.onclick = () => { close("dFriends"); inviting = f; openMenu("online"); };
    del.onclick = async () => { if (!await ask("Hapus teman?", `${f.name} dihapus dari daftar.`, "Hapus")) return; friends.splice(i, 1); LS.set("friends", friends); drawFriends(); };
    box.appendChild(row);
  });
}
$("bRank").onclick = $("bRank2").onclick = () => Rank.openRank();
$("bFriends").onclick = () => { LS.set("id_shared", true); drawFriends(); open("dFriends"); };
$("bCopyId").onclick = () => copy(myId, "Player ID disalin.");
$("fAdd").onsubmit = e => {
  e.preventDefault(); const name = $("fName").value.trim(), id = $("fId").value.trim().toUpperCase();
  if (!name || !/^CHIBI-[A-Z0-9]{4,8}$/.test(id)) return toast("Isi nama dan ID teman, contoh CHIBI-A1B2C3.");
  if (id === myId) return toast("Itu ID kamu sendiri 😅");
  if (friends.some(f => f.id === id)) return toast("Teman ini sudah ada di daftar.");
  friends.push({ name, id }); LS.set("friends", friends); e.target.reset(); drawFriends(); toast(`${name} ditambahkan 🎉`);
};
// Ajakan masuk: hanya diperiksa kalau daftar teman pernah dibuka (ID-nya mungkin sudah dibagikan)
const seen = new Set();
async function checkInvites() {
  if (document.hidden || net || !LS.get("id_shared", false) || $("dAsk").open || view === "join" && $("dMenu").open) return;
  let list; try { list = await Net.invites(myId); } catch (e) { return; }
  const v = list.find(x => !seen.has(x.code)); if (!v || net) return;
  seen.add(v.code); SoundFX.check();
  if (await ask("Ada tantangan! ⚔️", `${v.from} mengajakmu main ${timeName(v.base, v.inc)}.`, "Lihat")) openRoom(v.code).catch(e => toast(e.message, 4000));
}
setInterval(checkInvites, 15000);

// ── Mulai ──────────────────────────────────────────────────────────────────
document.querySelectorAll(".pick").forEach(x => { x.innerHTML = pieceSVG(x.dataset.p[0], x.dataset.p[1]); });
$("hero").innerHTML = ["wn", "wk", "bq", "bb"].map(p => `<div>${pieceSVG(p[0], p[1])}</div>`).join("");
drawFriends(); buildGrid(); draw();
Rank.init({ toast, ask, copy, onAccount: drawAccount, guestName: () => LS.get("name", "") });
const q = new URLSearchParams(location.search).get("room");
if (q && /^[a-z0-9]{6}$/i.test(q)) {
  toast("Membuka room " + q.toUpperCase() + "…", 9000);
  openRoom(q).then(() => { if ($("toast").textContent.startsWith("Membuka")) try { $("toast").hidePopover(); } catch (e) {} }, e => { toast(e.message, 5000); if (e.server) setUrl(null); openMenu("home"); });
} else { openMenu("home"); checkInvites(); }
})();
