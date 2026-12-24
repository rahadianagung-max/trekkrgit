// Run: node tests/chess-engine.test.js — aturan catur /chess (perft, SAN, remis) dan AI.
"use strict";
const assert = require("assert");
const { Game } = require("../chess/engine.js"), AI = require("../chess/ai.js");
let pass = 0;
const t = (name, fn) => { try { fn(); pass++; } catch (e) { console.error("FAIL", name, "\n ", e.message); process.exitCode = 1; } };
const play = (ucis, fen) => { const g = new Game(fen); for (const u of ucis.split(" ")) { const m = g.parse(u); assert.ok(m !== null, "ilegal: " + u); g.move(m); } return g; };

// Jumlah node baku (chessprogramming.org/Perft_Results): rokade, en passant, promosi, pin, skak
[["awal", undefined, 4, 197281],
 ["kiwipete", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 3, 97862],
 ["posisi 3", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", 5, 674624],
 ["posisi 4", "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", 4, 422333],
 ["posisi 5", "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", 3, 62379],
].forEach(([n, fen, d, want]) => t("perft " + n, () => { const g = new Game(fen), k = g.key(); assert.strictEqual(g.perft(d), want); assert.strictEqual(g.key(), k); }));

t("skakmat", () => assert.deepStrictEqual(play("f2f3 e7e5 g2g4 d8h4").status(), { result: "b", reason: "checkmate" }));
t("stalemate", () => assert.strictEqual(new Game("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1").status().reason, "stalemate"));
t("tiga kali pengulangan", () => {
  const g = play("g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1"); assert.strictEqual(g.status(), null);
  g.move(g.parse("f6g8")); assert.strictEqual(g.status().reason, "repetition");
});
t("50 langkah", () => { const g = new Game("4k3/8/8/8/8/8/8/R3K3 w - - 99 80"); g.move(g.parse("a1a2")); assert.strictEqual(g.status().reason, "fifty"); });
t("materi tidak cukup", () => {
  const dead = f => new Game(f + " w - - 0 1").deadMaterial();
  assert.ok(dead("4k3/8/8/8/8/8/8/4K3")); assert.ok(dead("4k3/8/8/8/8/8/8/4KN2")); assert.ok(!dead("4k3/8/8/8/8/8/8/3NKN2")); assert.ok(!dead("4k3/8/8/8/8/8/P7/4K3"));
});
t("SAN", () => {
  const san = (fen, u) => { const g = new Game(fen); return g.san(g.parse(u)); };
  assert.strictEqual(san("4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1", "e1g1"), "O-O");
  assert.strictEqual(san("4k3/8/8/8/8/8/4K3/R6R w - - 0 1", "a1d1"), "Rad1");
  assert.strictEqual(san("R7/7k/8/8/8/8/4K3/R7 w - - 0 1", "a1a4"), "R1a4");
  assert.strictEqual(san("1n2k3/P7/8/8/8/8/8/4K3 w - - 0 1", "a7b8q"), "axb8=Q+");
  assert.strictEqual(san(undefined, "g1f3"), "Nf3");
});
t("undo mengembalikan posisi", () => { const g = new Game(), k = g.key(); for (const u of "e2e4 d7d5 e4d5 d8d5".split(" ")) g.move(g.parse(u)); while (g.undo()); assert.strictEqual(g.key(), k); });
t("parse menolak langkah ilegal", () => { const g = new Game(); for (const u of ["e2e5", "e7e5", "", "x", null, "e2e4q"]) assert.strictEqual(g.parse(u), null); });

t("AI menemukan mat dalam 1", () => assert.strictEqual(AI.choose("e2e4 e7e5 d1h5 b8c6 f1c4 g8f6".split(" "), 2800), "h5f7"));
t("AI selalu legal di semua level", () => {
  for (const elo of [100, 600, 1000, 1500, 2000]) {
    const g = new Game(), hist = [];
    for (let i = 0; i < 40 && !g.status(); i++) { const u = AI.choose(hist, elo, 100), m = g.parse(u); assert.ok(m !== null, elo + ": " + u); g.move(m); hist.push(u); }
  }
});
t("AI level tinggi mengalahkan level rendah", () => {
  let pts = 0;
  for (let n = 0; n < 4; n++) {
    const g = new Game(), hist = []; let st = null;
    while (!(st = g.status()) && hist.length < 200) { const strong = (g.turn === 1) === (n % 2 === 0); const u = AI.choose(hist, strong ? 2100 : 400, 250); g.move(g.parse(u)); hist.push(u); }
    if (st && st.result === (n % 2 === 0 ? "w" : "b")) pts++;
  }
  assert.ok(pts >= 3, "menang " + pts + "/4");
});

console.log(pass + " passed" + (process.exitCode ? ", some FAILED" : ""));
