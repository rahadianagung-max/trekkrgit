/* ==========================================================================
   chess/art.js — gambar bidak chibi, efek suara, dan animasi pertarungan.
   Bidak & suara berasal dari versi asli Chibi Battle Chess.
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

function getChibiSVG(color, type) {
    const isW = color === 'w';
    const bodyFill = isW ? '#F8FBFF' : '#4C3D63';
    const bodyStroke = isW ? '#4A6FA5' : '#241838';
    const accent = isW ? '#7CC6FE' : '#C084FC';
    const blush = isW ? '#FFA6B8' : '#F472B6';
    const eyeColor = isW ? '#2E3A59' : '#FFF3B0';
    const gold = isW ? '#FBBF24' : '#F59E0B';

    const baseFace = `
        <circle cx="38" cy="52" r="4.2" fill="${eyeColor}" />
        <circle cx="39.5" cy="50.5" r="1.5" fill="#FFFFFF" />
        <circle cx="62" cy="52" r="4.2" fill="${eyeColor}" />
        <circle cx="63.5" cy="50.5" r="1.5" fill="#FFFFFF" />
        <ellipse cx="31" cy="58" rx="4.5" ry="2.6" fill="${blush}" opacity="0.8"/>
        <ellipse cx="69" cy="58" rx="4.5" ry="2.6" fill="${blush}" opacity="0.8"/>
        <path d="M46 58 Q50 62 54 58" stroke="${eyeColor}" stroke-width="2.4" fill="none" stroke-linecap="round"/>
    `;

    let headAccessory = '';
    let weaponBadge = '';
    switch (type) {
        case 'p': // Pawn - Sword
            headAccessory = `<circle cx="50" cy="24" r="7" fill="${accent}" stroke="${bodyStroke}" stroke-width="3"/>`;
            weaponBadge = `<path d="M75 68 L88 45" stroke="#CBD5E1" stroke-width="4" stroke-linecap="round"/><path d="M72 62 L81 67" stroke="${gold}" stroke-width="3.5" stroke-linecap="round"/>`;
            break;
        case 'r': // Rook - Fire Arrow
            headAccessory = `
                <path d="M27 32 L27 18 L37 18 L37 24 L45 24 L45 18 L55 18 L55 24 L63 24 L63 18 L73 18 L73 32 Z"
                      fill="${accent}" stroke="${bodyStroke}" stroke-width="3" stroke-linejoin="round"/>
            `;
            weaponBadge = `<path d="M74 68 L90 46" stroke="#92400E" stroke-width="3" stroke-linecap="round"/><polygon points="91,44 84,48 89,53" fill="#F97316"/>`;
            break;
        case 'n': // Knight - Cute Horse Ears + Spear
            headAccessory = `
                <path d="M30 33 L24 14 L42 26 Z" fill="${bodyFill}" stroke="${bodyStroke}" stroke-width="3" stroke-linejoin="round"/>
                <path d="M70 33 L76 14 L58 26 Z" fill="${bodyFill}" stroke="${bodyStroke}" stroke-width="3" stroke-linejoin="round"/>
                <path d="M40 24 Q50 10 60 24" fill="${accent}" stroke="${bodyStroke}" stroke-width="2.5"/>
            `;
            weaponBadge = `<path d="M77 74 L86 30" stroke="#94A3B8" stroke-width="3.5" stroke-linecap="round"/><polygon points="87,24 81,34 90,35" fill="#38BDF8"/>`;
            break;
        case 'b': // Bishop - Mitre Hat + Sniper scope feel
            headAccessory = `
                <path d="M32 34 Q50 4 68 34 Z" fill="${accent}" stroke="${bodyStroke}" stroke-width="3" stroke-linejoin="round"/>
                <circle cx="50" cy="11" r="4.5" fill="${gold}" stroke="${bodyStroke}" stroke-width="2.2"/>
                <path d="M45 23 H55 M50 18 V28" stroke="${bodyFill}" stroke-width="2.8" stroke-linecap="round"/>
            `;
            weaponBadge = `<rect x="70" y="55" width="22" height="6" rx="2" fill="#334155"/><circle cx="80" cy="52" r="3" fill="#10B981"/>`;
            break;
        case 'q': // Queen - Royal Crown + Magic Wand
            headAccessory = `
                <path d="M26 35 L29 14 L41 25 L50 10 L59 25 L71 14 L74 35 Z"
                      fill="${gold}" stroke="${bodyStroke}" stroke-width="2.8" stroke-linejoin="round"/>
                <circle cx="50" cy="24" r="3.5" fill="#F43F5E"/>
            `;
            weaponBadge = `<path d="M76 72 L86 42" stroke="#7E22CE" stroke-width="3.2" stroke-linecap="round"/><circle cx="87" cy="39" r="5" fill="#E879F9"/>`;
            break;
        case 'k': // King - Big Crown + Cross + Lightning aura
            headAccessory = `
                <path d="M25 36 L27 16 L40 26 L50 12 L60 26 L73 16 L75 36 Z"
                      fill="${gold}" stroke="${bodyStroke}" stroke-width="3" stroke-linejoin="round"/>
                <path d="M46 6 H54 M50 2 V13" stroke="${gold}" stroke-width="4" stroke-linecap="round"/>
            `;
            weaponBadge = `<polygon points="84,32 76,50 83,50 79,66 91,45 84,45" fill="#FDE047" stroke="#CA8A04" stroke-width="1.5"/>`;
            break;
    }

    return `
    <svg viewBox="0 0 100 100" aria-hidden="true">
        <!-- Soft Pedestal Base -->
        <ellipse cx="50" cy="85" rx="30" ry="9" fill="${accent}" stroke="${bodyStroke}" stroke-width="3"/>
        <!-- Chibi Body -->
        <path d="M28 82 C28 65, 34 62, 50 62 C66 62, 72 65, 72 82 Z" fill="${bodyFill}" stroke="${bodyStroke}" stroke-width="3.2"/>
        <path d="M42 66 Q50 74 58 66" fill="${accent}" opacity="0.8"/>
        <!-- Chibi Big Cute Head -->
        <circle cx="50" cy="49" r="24" fill="${bodyFill}" stroke="${bodyStroke}" stroke-width="3.2"/>
        ${headAccessory}
        ${baseFace}
        ${weaponBadge}
    </svg>`;
}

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

w.ChessArt = { pieceSVG: getChibiSVG, SoundFX, battle };
})(window);
