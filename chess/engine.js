/* ==========================================================================
   chess/engine.js — aturan catur lengkap, tanpa DOM.
   Dipakai halaman (window.ChessEngine), worker AI (importScripts) dan
   tests/chess-engine.test.js (require).

   Papan 0x88: indeks = baris*16 + kolom, baris 0 = rank 8.
   Bidak: 1..6 = p n b r q k; putih positif, hitam negatif.
   Langkah = bilangan bulat: from | to<<7 | promo<<14 | flag<<17.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ChessEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
  const CAP = 1, EP = 2, DBL = 4, OO = 8, OOO = 16;
  const LET = ".pnbrqk";
  const KN = [-33, -31, -18, -14, 14, 18, 31, 33], KD = [-17, -16, -15, -1, 1, 15, 16, 17];
  const DIAG = [-17, -15, 15, 17], ORTH = [-16, -1, 1, 16];
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  // Hak rokade (1 K, 2 Q, 4 k, 8 q) yang hilang bila petak ini disentuh
  const RIGHTS = { 112: 2, 116: 3, 119: 1, 0: 8, 4: 12, 7: 4 };

  const from = m => m & 127, to = m => (m >> 7) & 127, promo = m => (m >> 14) & 7, flag = m => m >> 17;
  const enc = (f, t, p, fl) => f | (t << 7) | (p << 14) | (fl << 17);
  const name = s => "abcdefgh"[s & 7] + (8 - (s >> 4));
  const sq = n => "abcdefgh".indexOf(n[0]) + (8 - +n[1]) * 16;

  class Game {
    constructor(fen) { this.load(fen || START); }

    load(fen) {
      const [pos, turn, cas, ep, half, full] = fen.split(" ");
      this.b = new Int8Array(128); this.king = { 1: -1, "-1": -1 };
      let s = 0;
      for (const ch of pos) {
        if (ch === "/") s += 8;
        else if (ch >= "1" && ch <= "8") s += +ch;
        else {
          const t = LET.indexOf(ch.toLowerCase()), c = ch === ch.toLowerCase() ? -1 : 1;
          this.b[s] = c * t; if (t === K) this.king[c] = s;
          s++;
        }
      }
      this.turn = turn === "b" ? -1 : 1;
      this.cas = (cas.includes("K") ? 1 : 0) | (cas.includes("Q") ? 2 : 0) | (cas.includes("k") ? 4 : 0) | (cas.includes("q") ? 8 : 0);
      this.ep = ep && ep !== "-" ? sq(ep) : -1;
      this.half = +half || 0; this.full = +full || 1;
      this.stack = [];
      this.keys = [this.key()];
      return this;
    }

    attacked(s, by) {
      const b = this.b;
      // Pion putih menyerang ke indeks lebih kecil
      for (const d of by === 1 ? [15, 17] : [-15, -17]) { const x = s + d; if (!(x & 0x88) && b[x] === by * P) return true; }
      for (const d of KN) { const x = s + d; if (!(x & 0x88) && b[x] === by * N) return true; }
      for (const d of KD) { const x = s + d; if (!(x & 0x88) && b[x] === by * K) return true; }
      for (const d of DIAG) for (let x = s + d; !(x & 0x88); x += d) { const p = b[x]; if (p) { if (p === by * B || p === by * Q) return true; break; } }
      for (const d of ORTH) for (let x = s + d; !(x & 0x88); x += d) { const p = b[x]; if (p) { if (p === by * R || p === by * Q) return true; break; } }
      return false;
    }
    check(c) { c = c || this.turn; return this.attacked(this.king[c], -c); }

    pseudo(capsOnly) {
      const b = this.b, us = this.turn, out = [];
      const pawn = (f, t, fl) => {
        const r = t >> 4;
        if (r === 0 || r === 7) for (const p of [Q, R, B, N]) out.push(enc(f, t, p, fl));
        else out.push(enc(f, t, 0, fl));
      };
      for (let s = 0; s < 120; s++) {
        if (s & 0x88) { s += 7; continue; }
        const p = b[s] * us;
        if (p <= 0) continue;
        if (p === P) {
          const d = -16 * us, f1 = s + d;
          if (!(f1 & 0x88) && !b[f1] && (!capsOnly || (f1 >> 4) === 0 || (f1 >> 4) === 7)) {
            pawn(s, f1, 0);
            if (!capsOnly && (s >> 4) === (us === 1 ? 6 : 1) && !b[f1 + d]) out.push(enc(s, f1 + d, 0, DBL));
          }
          for (const x of [f1 - 1, f1 + 1]) {
            if (x & 0x88) continue;
            if (b[x] * us < 0) pawn(s, x, CAP);
            else if (x === this.ep) out.push(enc(s, x, 0, CAP | EP));
          }
        } else if (p === N || p === K) {
          for (const d of p === N ? KN : KD) {
            const x = s + d;
            if (x & 0x88 || b[x] * us > 0) continue;
            if (b[x]) out.push(enc(s, x, 0, CAP)); else if (!capsOnly) out.push(enc(s, x, 0, 0));
          }
          if (p === K && !capsOnly) {
            const home = us === 1 ? 116 : 4, k = us === 1 ? 1 : 4, q = us === 1 ? 2 : 8;
            if (s === home && this.cas & (k | q) && !this.attacked(home, -us)) {
              if (this.cas & k && !b[home + 1] && !b[home + 2] && !this.attacked(home + 1, -us)) out.push(enc(s, home + 2, 0, OO));
              if (this.cas & q && !b[home - 1] && !b[home - 2] && !b[home - 3] && !this.attacked(home - 1, -us)) out.push(enc(s, home - 2, 0, OOO));
            }
          }
        } else {
          for (const d of p === B ? DIAG : p === R ? ORTH : KD)
            for (let x = s + d; !(x & 0x88); x += d) {
              if (!b[x]) { if (!capsOnly) out.push(enc(s, x, 0, 0)); continue; }
              if (b[x] * us < 0) out.push(enc(s, x, 0, CAP));
              break;
            }
        }
      }
      return out;
    }

    // Jalankan langkah tanpa mencatat kunci posisi; false bila raja sendiri terancam (langkah dibatalkan).
    push(m) {
      const b = this.b, us = this.turn, f = from(m), t = to(m), fl = flag(m), pr = promo(m), p = b[f];
      const cs = fl & EP ? t + 16 * us : t;
      this.stack.push(m, b[cs], this.cas, this.ep, this.half);
      const cap = b[cs];
      b[cs] = 0; b[f] = 0; b[t] = pr ? us * pr : p;
      if (p * us === K) this.king[us] = t;
      if (fl & OO) { b[t - 1] = b[t + 1]; b[t + 1] = 0; }
      else if (fl & OOO) { b[t + 1] = b[t - 2]; b[t - 2] = 0; }
      this.cas &= ~((RIGHTS[f] || 0) | (RIGHTS[t] || 0));
      this.ep = fl & DBL ? (f + t) >> 1 : -1;
      this.half = cap || p * us === P ? 0 : this.half + 1;
      if (us === -1) this.full++;
      this.turn = -us;
      if (this.attacked(this.king[us], -us)) { this.pop(); return false; }
      return true;
    }
    pop() {
      const st = this.stack, b = this.b;
      this.half = st.pop(); this.ep = st.pop(); this.cas = st.pop();
      const cap = st.pop(), m = st.pop();
      const us = this.turn = -this.turn, f = from(m), t = to(m), fl = flag(m);
      if (us === -1) this.full--;
      if (fl & OO) { b[t + 1] = b[t - 1]; b[t - 1] = 0; }
      else if (fl & OOO) { b[t - 2] = b[t + 1]; b[t + 1] = 0; }
      b[f] = promo(m) ? us * P : b[t]; b[t] = 0;
      b[fl & EP ? t + 16 * us : t] = cap;
      if (b[f] * us === K) this.king[us] = f;
    }

    moves(s) {
      return this.pseudo(false).filter(m => {
        if (s !== undefined && from(m) !== s) return false;
        if (!this.push(m)) return false;
        this.pop(); return true;
      });
    }
    move(m) { if (!this.push(m)) return false; this.keys.push(this.key()); return true; }
    undo() { if (!this.stack.length) return false; this.pop(); this.keys.pop(); return true; }
    parse(uci) {
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci || "")) return null;
      const f = sq(uci), t = sq(uci.slice(2)), p = uci[4] ? LET.indexOf(uci[4]) : 0;
      const m = this.moves(f).find(x => to(x) === t && promo(x) === p);
      return m === undefined ? null : m;
    }
    uci(m) { return name(from(m)) + name(to(m)) + (promo(m) ? LET[promo(m)] : ""); }

    // Notasi baku (SAN). Panggil SEBELUM langkah dijalankan.
    san(m) {
      const fl = flag(m), p = Math.abs(this.b[from(m)]);
      let s;
      if (fl & OO) s = "O-O";
      else if (fl & OOO) s = "O-O-O";
      else {
        s = "";
        if (p === P) { if (fl & CAP) s = name(from(m))[0]; }
        else {
          s = LET[p].toUpperCase();
          const twins = this.moves().filter(x => to(x) === to(m) && from(x) !== from(m) && Math.abs(this.b[from(x)]) === p);
          if (twins.length) {
            const n = name(from(m));
            if (!twins.some(x => name(from(x))[0] === n[0])) s += n[0];
            else if (!twins.some(x => name(from(x))[1] === n[1])) s += n[1];
            else s += n;
          }
        }
        s += (fl & CAP ? "x" : "") + name(to(m)) + (promo(m) ? "=" + LET[promo(m)].toUpperCase() : "");
      }
      this.push(m);
      if (this.check()) s += this.moves().length ? "+" : "#";
      this.pop();
      return s;
    }

    // Kunci pengulangan posisi: en passant hanya dihitung bila benar-benar bisa dimakan.
    key() {
      let ep = "-";
      if (this.ep >= 0 && this.pseudo(true).some(m => flag(m) & EP && this.push(m) && (this.pop(), true))) ep = this.ep;
      return this.b.join("") + this.turn + "/" + this.cas + "/" + ep;
    }
    repeats() { const k = this.keys[this.keys.length - 1]; let n = 0; for (const x of this.keys) if (x === k) n++; return n; }
    // Tidak mungkin skakmat: raja vs raja, + satu perwira ringan, atau hanya gajah sewarna petak.
    deadMaterial() {
      let minors = 0, knights = 0; const shades = new Set();
      for (let s = 0; s < 120; s++) {
        if (s & 0x88) { s += 7; continue; }
        const p = Math.abs(this.b[s]);
        if (!p || p === K) continue;
        if (p === P || p === R || p === Q) return false;
        minors++; if (p === N) knights++; else shades.add(((s >> 4) + s) & 1);
      }
      return minors <= 1 || (!knights && shades.size === 1);
    }
    // null | {result:"w"|"b"|"draw", reason}
    status() {
      if (!this.moves().length) return this.check() ? { result: this.turn === 1 ? "b" : "w", reason: "checkmate" } : { result: "draw", reason: "stalemate" };
      if (this.deadMaterial()) return { result: "draw", reason: "material" };
      if (this.repeats() >= 3) return { result: "draw", reason: "repetition" };
      if (this.half >= 100) return { result: "draw", reason: "fifty" };
      return null;
    }
    perft(d) {
      if (!d) return 1;
      let n = 0;
      for (const m of this.pseudo(false)) if (this.push(m)) { n += this.perft(d - 1); this.pop(); }
      return n;
    }
  }

  return { Game, P, N, B, R, Q, K, CAP, EP, DBL, OO, OOO, LET, START, from, to, promo, flag, name, sq };
});
