/* ==========================================================================
   chess/art.js — gambar bidak, efek suara, dan animasi pertarungan.
   Suara berasal dari game versi asli; bidak dari set Cburnett (lisensi di bawah).
   ========================================================================== */
(function (w) {
"use strict";

const SoundFX = {
    enabled: true,
    ctx: null,
    init() {
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) this.ctx = new AudioCtx();
        }
        if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume();
        }
    },
    playTone(freq, type = 'sine', duration = 0.12, gainVal = 0.15, slideTo = null) {
        if (!this.enabled) return;
        this.init();
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
        if (slideTo) {
            osc.frequency.exponentialRampToValueAtTime(slideTo, this.ctx.currentTime + duration);
        }
        gain.gain.setValueAtTime(gainVal, this.ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start();
        osc.stop(this.ctx.currentTime + duration);
    },
    playNoise(duration = 0.2, gainVal = 0.18) {
        if (!this.enabled) return;
        this.init();
        if (!this.ctx) return;
        const bufferSize = this.ctx.sampleRate * duration;
        const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
        const noise = this.ctx.createBufferSource();
        noise.buffer = buffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1000;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(gainVal, this.ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
        noise.connect(filter);
        filter.connect(gain);
        gain.connect(this.ctx.destination);
        noise.start();
    },
    move() {
        this.playTone(320, 'triangle', 0.08, 0.12, 460);
    },
    select() {
        this.playTone(520, 'sine', 0.06, 0.08, 620);
    },
    check() {
        this.playTone(440, 'sawtooth', 0.15, 0.12, 660);
        setTimeout(() => this.playTone(660, 'sawtooth', 0.2, 0.12, 880), 120);
    },
    battle(pieceType) {
        switch (pieceType) {
            case 'b': // Sniper
                this.playTone(1200, 'sine', 0.08, 0.08, 900);
                setTimeout(() => {
                    this.playNoise(0.25, 0.3);
                    this.playTone(220, 'sawtooth', 0.2, 0.25, 45);
                }, 380);
                break;
            case 'q': // Magic
                this.playTone(380, 'sine', 0.25, 0.14, 980);
                setTimeout(() => this.playTone(760, 'triangle', 0.3, 0.18, 1320), 180);
                setTimeout(() => this.playNoise(0.25, 0.18), 350);
                break;
            case 'p': // Sword
                this.playNoise(0.14, 0.22);
                this.playTone(900, 'sawtooth', 0.12, 0.14, 240);
                setTimeout(() => this.playTone(1100, 'triangle', 0.12, 0.1, 320), 120);
                break;
            case 'n': // Spear
                this.playTone(260, 'triangle', 0.16, 0.16, 540);
                setTimeout(() => {
                    this.playNoise(0.18, 0.24);
                    this.playTone(420, 'square', 0.14, 0.15, 110);
                }, 200);
                break;
            case 'r': // Fire Arrow
                this.playTone(600, 'sawtooth', 0.28, 0.12, 180);
                setTimeout(() => this.playNoise(0.35, 0.26), 280);
                break;
            case 'k': // Lightning
                this.playNoise(0.35, 0.3);
                this.playTone(950, 'sawtooth', 0.1, 0.2, 120);
                setTimeout(() => this.playTone(680, 'square', 0.18, 0.18, 70), 110);
                break;
        }
    }
};

/* Bidak klasik Staunton (set "Cburnett", sama dengan yang dipakai Wikipedia dan Lichess),
   digambar pada petak 45x45.
   Copyright (c) Colin M.L. Burnett, https://en.wikipedia.org/wiki/User:Cburnett
   Berlisensi rangkap tiga: GFDL, BSD, dan GPL. Di sini dipakai dengan lisensi BSD:

   Redistribution and use in source and binary forms, with or without modification, are
   permitted provided that the following conditions are met: (1) Redistributions of source
   code must retain the above copyright notice, this list of conditions and the following
   disclaimer. (2) Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation and/or other
   materials provided with the distribution. (3) Neither the name of the author nor the names
   of its contributors may be used to endorse or promote products derived from this software
   without specific prior written permission.
   THIS SOFTWARE IS PROVIDED BY THE AUTHOR "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES ARE
   DISCLAIMED. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY DAMAGES ARISING IN ANY WAY OUT
   OF THE USE OF THIS SOFTWARE. */
const PIECES = {
  wp: '<g><path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="#fff" stroke="#000" stroke-width="1.5" stroke-linecap="round"/></g>',
  wn: '<g fill="none" fill-rule="evenodd" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22,10C32.5,11 38.5,18 38,39L15,39C15,30 25,32.5 23,18" fill="#fff" stroke="#000"/><path d="M24,18C24.38,20.91 18.45,25.37 16,27C13,29 13.18,31.34 11,31C9.958,30.06 12.41,27.96 11,28C10,28 11.19,29.23 10,30C9,30 5.997,31 6,26C6,24 12,14 12,14C12,14 13.89,12.1 14,10.5C13.27,9.506 13.5,8.5 13.5,7.5C14.5,6.5 16.5,10 16.5,10L18.5,10C18.5,10 19.28,8.008 21,7C22,7 22,10 22,10" fill="#fff" stroke="#000"/><path d="M9.5 25.5A0.5 0.5 0 1 1 8.5,25.5A0.5 0.5 0 1 1 9.5 25.5z" fill="#000" stroke="#000"/><path d="M15 15.5A0.5 1.5 0 1 1 14,15.5A0.5 1.5 0 1 1 15 15.5z" transform="matrix(0.866,0.5,-0.5,0.866,9.693,-5.173)" fill="#000" stroke="#000"/></g>',
  wb: '<g fill="none" fill-rule="evenodd" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><g fill="#fff" stroke-linecap="butt"><path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2zM15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2zM25 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z"/></g><path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" stroke-linejoin="miter"/></g>',
  wr: '<g fill="#fff" fill-rule="evenodd" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" stroke-linecap="butt"/><path d="M34 14l-3 3H14l-3-3"/><path d="M31 17v12.5H14V17" stroke-linecap="butt" stroke-linejoin="miter"/><path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/><path d="M11 14h23" fill="none" stroke-linejoin="miter"/></g>',
  wq: '<g fill="#fff" fill-rule="evenodd" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM24.5 7.5a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM41 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM16 8.5a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM33 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0z"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2-12-7 11V11l-5.5 13.5-3-15-3 15-5.5-14V25L7 14l2 12zM9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" stroke-linecap="butt"/><path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none"/></g>',
  wk: '<g fill="none" fill-rule="evenodd" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.63V6M20 8h5" stroke-linejoin="miter"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" fill="#fff" stroke-linecap="butt" stroke-linejoin="miter"/><path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" fill="#fff"/><path d="M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0"/></g>',
  bp: '<g><path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="#000" stroke="#000" stroke-width="1.5" stroke-linecap="round"/></g>',
  bn: '<g fill="none" fill-rule="evenodd" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22,10C32.5,11 38.5,18 38,39L15,39C15,30 25,32.5 23,18" fill="#000" stroke="#000"/><path d="M24,18C24.38,20.91 18.45,25.37 16,27C13,29 13.18,31.34 11,31C9.958,30.06 12.41,27.96 11,28C10,28 11.19,29.23 10,30C9,30 5.997,31 6,26C6,24 12,14 12,14C12,14 13.89,12.1 14,10.5C13.27,9.506 13.5,8.5 13.5,7.5C14.5,6.5 16.5,10 16.5,10L18.5,10C18.5,10 19.28,8.008 21,7C22,7 22,10 22,10" fill="#000" stroke="#000"/><path d="M9.5 25.5A0.5 0.5 0 1 1 8.5,25.5A0.5 0.5 0 1 1 9.5 25.5z" fill="#ececec" stroke="#ececec"/><path d="M15 15.5A0.5 1.5 0 1 1 14,15.5A0.5 1.5 0 1 1 15 15.5z" transform="matrix(0.866,0.5,-0.5,0.866,9.693,-5.173)" fill="#ececec" stroke="#ececec"/><path d="M24.55,10.4L24.1,11.85L24.6,12C27.75,13 30.25,14.49 32.5,18.75C34.75,23.01 35.75,29.06 35.25,39L35.2,39.5L37.45,39.5L37.5,39C38,28.94 36.62,22.15 34.25,17.66C31.88,13.17 28.46,11.02 25.06,10.5L24.55,10.4z" fill="#ececec" stroke="none"/></g>',
  bb: '<g fill="none" fill-rule="evenodd" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2zm6-4c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2zM25 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z" fill="#000" stroke-linecap="butt"/><path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" stroke="#fff" stroke-linejoin="miter"/></g>',
  br: '<g fill="#000" fill-rule="evenodd" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12.5 32l1.5-2.5h17l1.5 2.5h-20zM12 36v-4h21v4H12z" stroke-linecap="butt"/><path d="M14 29.5v-13h17v13H14z" stroke-linecap="butt" stroke-linejoin="miter"/><path d="M14 16.5L11 14h23l-3 2.5H14zM11 14V9h4v2h5V9h5v2h5V9h4v5H11z" stroke-linecap="butt"/><path d="M12 35.5h21M13 31.5h19M14 29.5h17M14 16.5h17M11 14h23" fill="none" stroke="#fff" stroke-width="1" stroke-linejoin="miter"/></g>',
  bq: '<g fill="#000" fill-rule="evenodd" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><g fill="#000" stroke="none"><circle cx="6" cy="12" r="2.75"/><circle cx="14" cy="9" r="2.75"/><circle cx="22.5" cy="8" r="2.75"/><circle cx="31" cy="9" r="2.75"/><circle cx="39" cy="12" r="2.75"/></g><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26zM9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" stroke-linecap="butt"/><path d="M11 38.5a35 35 1 0 0 23 0" fill="none" stroke-linecap="butt"/><path d="M11 29a35 35 1 0 1 23 0M12.5 31.5h20M11.5 34.5a35 35 1 0 0 22 0M10.5 37.5a35 35 1 0 0 24 0" fill="none" stroke="#fff"/></g>',
  bk: '<g fill="none" fill-rule="evenodd" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.63V6" stroke-linejoin="miter"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" fill="#000" stroke-linecap="butt" stroke-linejoin="miter"/><path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" fill="#000"/><path d="M20 8h5" stroke-linejoin="miter"/><path d="M32 29.5s8.5-4 6.03-9.65C34.15 14 25 18 22.5 24.5l.01 2.1-.01-2.1C20 18 9.906 14 6.997 19.85c-2.497 5.65 4.853 9 4.853 9M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0" stroke="#fff"/></g>',
};
const pieceSVG = (color, type) => `<svg viewBox="0 0 45 45" aria-hidden="true">${PIECES[color + type]}</svg>`;

const LABEL = { b: "🎯 SNIPER!", q: "✨ MAGIC BLAST!", p: "⚔️ SLASH!", n: "🔱 LANCE CHARGE!", r: "🔥 FIRE ARROW!", k: "⚡ THUNDER!" };
const SPARK = {
  b: ["#EF4444", "#FDE047", "#FFFFFF"], q: ["#E879F9", "#60A5FA", "#FDE047", "#FFFFFF"], p: ["#FFFFFF", "#7DD3FC", "#CBD5E1"],
  n: ["#38BDF8", "#FFFFFF", "#FBBF24"], r: ["#EF4444", "#F97316", "#FDE047"], k: ["#FEF08A", "#FACC15", "#60A5FA", "#FFFFFF"],
};
// Saat senjata mengenai sasaran (0..1 dari durasi)
const HIT = { b: 0.42, q: 0.45, p: 0.3, n: 0.45, r: 0.45, k: 0.15 };
const DURATION = 1150;

/* Mainkan pertarungan di atas papan. from/to = {x, y, size} relatif ke canvas.
   onHit dipanggil sekali saat kena, done saat selesai. */
function battle(canvas, type, from, to, onHit, done) {
  const W = canvas.offsetWidth, H = canvas.offsetHeight, dpr = Math.min(w.devicePixelRatio || 1, 2);
  canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const parts = [], u = to.size / 60;   // skala terhadap petak 60px
  let t0 = 0, last = 0, hit = false;
  SoundFX.battle(type);

  const burst = (x, y, colors, n) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = (1.5 + Math.random() * 5.5) * u;
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, decay: 0.018 + Math.random() * 0.025, r: (3 + Math.random() * 5) * u, c: colors[Math.random() * colors.length | 0] });
    }
  };
  const line = (...pts) => { ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.stroke(); };
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const fly = (t, draw) => {
    const p = t / HIT[type], x = from.x + (to.x - from.x) * p, y = from.y + (to.y - from.y) * p;
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(u, u); draw(); ctx.restore();
    return [x, y];
  };

  const weapon = {
    b(t) { // Sniper: bidikan + laser, lalu tembakan
      if (t < 0.42) {
        ctx.strokeStyle = "#EF4444"; ctx.lineWidth = 3 * u;
        ctx.beginPath(); ctx.arc(to.x, to.y, Math.max(12, 45 - t * 65) * u, 0, Math.PI * 2); ctx.stroke();
        line(to.x - 28 * u, to.y, to.x + 28 * u, to.y); line(to.x, to.y - 28 * u, to.x, to.y + 28 * u);
        ctx.strokeStyle = "rgba(239,68,68,.65)"; ctx.setLineDash([6, 4]); line(from.x, from.y, to.x, to.y); ctx.setLineDash([]);
      } else if (t < 0.65) { ctx.strokeStyle = "#FEF08A"; ctx.lineWidth = 8 * u * (1 - (t - 0.42) / 0.23); line(from.x, from.y, to.x, to.y); }
    },
    q(t) { // Sihir: lingkaran sihir + bola energi
      const al = t < 0.7 ? 0.9 : (1 - t) * 3;
      ctx.save(); ctx.translate(to.x, to.y); ctx.rotate(t * Math.PI * 3);
      ctx.strokeStyle = `rgba(192,132,252,${al})`; ctx.lineWidth = 3.5 * u;
      ctx.beginPath(); ctx.arc(0, 0, to.size * 0.65, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = `rgba(96,165,250,${al})`;
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3, r = 28 * u; line(Math.cos(a) * r, Math.sin(a) * r, Math.cos(a + 2.1) * r, Math.sin(a + 2.1) * r); }
      ctx.restore();
      if (t < 0.45) fly(t, () => {
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 20);
        g.addColorStop(0, "#FFF"); g.addColorStop(0.5, "#E879F9"); g.addColorStop(1, "rgba(139,92,246,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 22, 0, Math.PI * 2); ctx.fill();
      });
    },
    p(t) { // Pedang: dua tebasan menyilang
      if (t <= 0.15 || t >= 0.65) return;
      const r = 36 * u, a = Math.min(1, (t - 0.15) / 0.25), b = Math.min(1, (t - 0.28) / 0.22);
      ctx.save(); ctx.strokeStyle = "#FFF"; ctx.shadowColor = "#38BDF8"; ctx.shadowBlur = 15; ctx.lineCap = "round"; ctx.lineWidth = 8 * u * (1 - (t - 0.15) * 1.4);
      line(to.x - r, to.y - r, to.x - r + 2 * r * a, to.y - r + 2 * r * a);
      if (b > 0) line(to.x + r, to.y - r, to.x + r - 2 * r * b, to.y - r + 2 * r * b);
      ctx.restore();
    },
    n(t) { // Tombak
      if (t < 0.45) fly(t, () => { ctx.fillStyle = "#38BDF8"; ctx.strokeStyle = "#E0F2FE"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(28, 0); ctx.lineTo(-18, -10); ctx.lineTo(-10, 0); ctx.lineTo(-18, 10); ctx.closePath(); ctx.fill(); ctx.stroke(); });
    },
    r(t) { // Panah api
      if (t >= 0.45) return;
      const [x, y] = fly(t, () => { ctx.strokeStyle = "#78350F"; ctx.lineWidth = 5; line(-24, 0, 14, 0); ctx.fillStyle = "#F97316"; ctx.beginPath(); ctx.moveTo(24, 0); ctx.lineTo(6, -9); ctx.lineTo(6, 9); ctx.closePath(); ctx.fill(); });
      burst(x, y, ["#F97316", "#FACC15", "#EF4444"], 2);
    },
    k(t) { // Petir dari langit
      if (t >= 0.55) return;
      ctx.save(); ctx.strokeStyle = "#FEF08A"; ctx.shadowColor = "#FACC15"; ctx.shadowBlur = 20; ctx.lineWidth = 7 * u * (1 - t);
      const pts = [to.x, 0]; for (let i = 1; i <= 7; i++) pts.push(i === 7 ? to.x : to.x + (Math.random() - 0.5) * 44 * u, to.y / 7 * i);
      line(...pts); ctx.restore();
    },
  }[type];

  function frame(now) {
    if (!t0) t0 = last = now;
    const t = Math.min((now - t0) / DURATION, 1), k = Math.min((now - last) / 16.7, 3);
    last = now;
    ctx.clearRect(0, 0, W, H);
    weapon(t);
    if (!hit && t >= HIT[type]) { hit = true; burst(to.x, to.y, SPARK[type], 34); onHit(); }
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.x += p.vx * k; p.y += p.vy * k; p.vy += 0.12 * u * k; p.life -= p.decay * k;
      if (p.life <= 0) { parts.splice(i, 1); continue; }
      ctx.globalAlpha = p.life; ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (t > 0.25 && t < 0.92) {
      ctx.save();
      ctx.globalAlpha = t < 0.7 ? 1 : Math.max(0, (0.92 - t) / 0.22);
      ctx.font = `700 ${Math.max(17, 22 * u)}px Fredoka, sans-serif`; ctx.textAlign = "center"; ctx.lineJoin = "round"; ctx.lineWidth = 5; ctx.strokeStyle = "#1E1B4B"; ctx.fillStyle = "#FDE047";
      const half = ctx.measureText(LABEL[type]).width / 2 + 6, x = Math.min(Math.max(to.x, half), W - half), y = Math.max(30, to.y - (35 + (t - 0.25) * 28) * u);
      ctx.strokeText(LABEL[type], x, y); ctx.fillText(LABEL[type], x, y);
      ctx.restore();
    }
    if (t < 1) requestAnimationFrame(frame);
    else { ctx.clearRect(0, 0, W, H); done(); }
  }
  requestAnimationFrame(frame);
}

w.ChessArt = { pieceSVG, SoundFX, battle };
})(window);
