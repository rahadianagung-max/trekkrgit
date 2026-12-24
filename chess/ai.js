/* chess/ai.js — lawan komputer. Berjalan di Web Worker supaya papan tidak macet.
   Pesan masuk: {id, moves:[uci…], elo}. Pesan keluar: {id, uci}. */
"use strict";
const NODE = typeof module === "object" && module.exports;
if (!NODE) importScripts("engine.js");
const E = NODE ? require("./engine.js") : self.ChessEngine;

const VAL = [0, 100, 320, 330, 500, 900, 0];
const MATE = 100000;
const PST = {
  1: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,27,27,10,5,5, 0,0,0,24,24,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
  2: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30, -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
  3: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10, -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
  4: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
  5: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
  6: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20],
  7: [-50,-40,-30,-20,-20,-30,-40,-50, -30,-20,-10,0,0,-10,-20,-30, -30,-10,20,30,30,20,-10,-30, -30,-10,30,40,40,30,-10,-30, -30,-10,30,40,40,30,-10,-30, -30,-10,20,30,30,20,-10,-30, -30,-30,0,0,0,0,-30,-30, -50,-30,-30,-30,-30,-30,-30,-50],
};

// Nilai dari sudut pandang pihak yang akan melangkah
function evaluate(g) {
  let s = 0, heavy = 0;
  for (let i = 0; i < 120; i++) {
    if (i & 0x88) { i += 7; continue; }
    const p = g.b[i];
    if (!p) continue;
    const t = p > 0 ? p : -p, r = p > 0 ? i >> 4 : 7 - (i >> 4);
    if (t > 1 && t < 6) heavy += VAL[t];
    if (t === 6) continue;
    const v = VAL[t] + PST[t][r * 8 + (i & 7)];
    s += p > 0 ? v : -v;
  }
  const kt = PST[heavy <= 2600 ? 7 : 6], w = g.king[1], b = g.king[-1];
  s += kt[(w >> 4) * 8 + (w & 7)] - kt[(7 - (b >> 4)) * 8 + (b & 7)];
  return s * g.turn;
}

const TIMEOUT = {};
let deadline = 0, nodes = 0, killers = [];
function order(g, ms, ply, first) {
  const k = killers[ply] || 0;
  const sc = m => {
    if (m === first) return 1e6;
    const cap = Math.abs(g.b[E.to(m)]);
    if (E.flag(m) & E.CAP) return 10000 + (cap ? VAL[cap] : 100) * 10 - VAL[Math.abs(g.b[E.from(m)])];
    return E.promo(m) ? 9000 + E.promo(m) : m === k ? 8000 : 0;
  };
  return ms.map(m => [sc(m), m]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
}
function tick() { if ((++nodes & 1023) === 0 && Date.now() > deadline) throw TIMEOUT; }

function quiesce(g, a, b) {
  tick();
  const stand = evaluate(g);
  if (stand >= b) return b;
  if (stand > a) a = stand;
  for (const m of order(g, g.pseudo(true), 99, 0)) {
    if (!g.push(m)) continue;
    let v; try { v = -quiesce(g, -b, -a); } finally { g.pop(); }
    if (v >= b) return b;
    if (v > a) a = v;
  }
  return a;
}
function search(g, d, a, b, ply) {
  tick();
  if (g.half >= 100) return 0;
  const chk = g.check();
  if (d <= 0 && !chk) return quiesce(g, a, b);
  if (ply > 24) return evaluate(g);
  let any = false;
  for (const m of order(g, g.pseudo(false), ply, 0)) {
    if (!g.push(m)) continue;
    any = true;
    let v; try { v = -search(g, chk ? d : d - 1, -b, -a, ply + 1); } finally { g.pop(); }
    if (v >= b) { if (!(E.flag(m) & E.CAP)) killers[ply] = m; return b; }
    if (v > a) a = v;
  }
  return any ? a : chk ? -MATE + ply : 0;
}

function level(elo) {
  if (elo <= 400) return { depth: 1, blunder: 0.55, noise: 420 };
  if (elo <= 800) return { depth: 1, blunder: 0.28, noise: 210 };
  if (elo <= 1200) return { depth: 1, blunder: 0.1, noise: 90 };
  if (elo <= 1600) return { depth: 2, blunder: 0.03, noise: 40 };
  if (elo <= 2100) return { depth: 3, blunder: 0, noise: 14 };
  if (elo <= 2500) return { depth: 4, blunder: 0, noise: 4 };
  return { depth: 12, blunder: 0, noise: 0 };
}

function choose(moves, elo, ms) {
  const g = new E.Game();
  for (const u of moves) g.move(g.parse(u));
  let list = g.moves();
  if (!list.length) return null;
  const L = level(elo);
  if (Math.random() < L.blunder) return g.uci(list[Math.random() * list.length | 0]);
  deadline = Date.now() + (ms || 1400); nodes = 0; killers = [];
  let best = list[0];
  for (let d = 1; d <= L.depth; d++) {
    try {
      let top = -Infinity, pick = best;
      for (const m of order(g, list, 0, best)) {
        g.move(m);
        let v;
        try {
          // Jangan mengulang posisi saat sedang unggul; seri bila diulang
          v = g.repeats() >= 2 || g.deadMaterial() ? 0 : -search(g, d - 1, -Infinity, L.noise ? Infinity : -top, 1);
        } finally { g.undo(); }
        if (L.noise) v += (Math.random() - 0.5) * L.noise;
        if (v > top) { top = v; pick = m; }
      }
      best = pick;
      if (top > MATE - 100) break;
    } catch (e) { if (e !== TIMEOUT) throw e; break; }
  }
  return g.uci(best);
}

if (NODE) module.exports = { choose, evaluate };
else self.onmessage = e => { const { id, moves, elo } = e.data; self.postMessage({ id, uci: choose(moves, elo) }); };
