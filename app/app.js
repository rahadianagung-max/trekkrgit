/* Trekkr Player PWA — app shell: auth, router, screens. Vanilla JS, no build. */
(function (w, d) {
  "use strict";
  var API = w.TrekkrAPI, sb = API.sb;
  var app = d.getElementById("app");
  var docEl = d.documentElement;

  /* ---------- theme (dark / light toggle, persisted) ---------- */
  try { var _th = localStorage.getItem("trekkr_theme"); if (_th === "light" || _th === "dark") docEl.setAttribute("data-theme", _th); } catch (e) {}
  function effectiveTheme() {
    var t = docEl.getAttribute("data-theme");
    if (t === "light" || t === "dark") return t;
    return (w.matchMedia && w.matchMedia("(prefers-color-scheme:dark)").matches) ? "dark" : "light";
  }
  function applyTheme(t) {
    if (t === "light" || t === "dark") { docEl.setAttribute("data-theme", t); try { localStorage.setItem("trekkr_theme", t); } catch (e) {} }
    else { docEl.removeAttribute("data-theme"); try { localStorage.removeItem("trekkr_theme"); } catch (e) {} }
  }
  // Live-restyle via CSS vars — no re-render needed; just refresh the toggle glyphs.
  function toggleTheme() {
    applyTheme(effectiveTheme() === "dark" ? "light" : "dark");
    var g = effectiveTheme() === "dark" ? "☀️" : "🌙";
    Array.prototype.forEach.call(d.querySelectorAll(".themebtn"), function (b) { b.textContent = g; });
  }
  function themeBtnHTML(id) { return '<button class="themebtn" id="' + id + '" aria-label="Toggle dark / light mode">' + (effectiveTheme() === "dark" ? "☀️" : "🌙") + '</button>'; }
  function wireThemeBtn(id) { var b = d.getElementById(id); if (b) b.onclick = toggleTheme; }

  var S = {
    session: null,
    token: null,
    cut: null,          // tier cutoffs {t1,t2}
    me: null,           // account/me result
    myName: "",         // canonical linked player name
    view: "passport",   // passport | rankings | main | profil | ranked-info
    prev: null,
    rankFilter: "all",
    card: null,         // data for the shareable night card
    playerView: "",     // name for the mini-profile view
  };

  /* ---------- helpers ---------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function initials(n) { return (String(n || "").trim().split(/\s+/).map(function (x) { return x[0] || ""; }).slice(0, 2).join("") || "?").toUpperCase(); }
  function normName(s) { return String(s || "").trim().toLowerCase().replace(/\s+/g, " "); }
  function firstName(n) { return String(n || "").trim().split(/\s+/)[0] || ""; }
  function fmtDate(ts) { var x = new Date(ts); return isNaN(x) ? "—" : x.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); }
  // Skill-tier ladder (Beginner → Platinum) with progress to the next tier.
  function skillTier(elo) {
    var T = [["Beginner", 0], ["Upper Beginner", 900], ["Lower Bronze", 1200], ["Bronze", 1500], ["Upper Bronze", 1800], ["Silver", 2100], ["Gold", 2500], ["Platinum", 3000]];
    var i = 0; for (var k = 0; k < T.length; k++) if (elo >= T[k][1]) i = k;
    var cur = T[i], nxt = T[i + 1] || null, min = cur[1], max = nxt ? nxt[1] : cur[1] + 300;
    var prog = nxt ? Math.max(4, Math.min(100, Math.round((elo - min) / (max - min) * 100))) : 100;
    return { name: cur[0], next: nxt ? nxt[0] : null, ptsAway: nxt ? (nxt[1] - elo) : 0, progress: prog };
  }
  function tierEmoji(n) { return ({ Platinum: "💎", Gold: "🥇", Silver: "🥈", "Upper Bronze": "🥉", Bronze: "🥉", "Lower Bronze": "🥉", "Upper Beginner": "🎾", Beginner: "🎾" })[n] || "🎾"; }
  // Public alias = a distinct display_name, else first name.
  function publicAlias(name, disp) { var dn = String(disp || "").trim(); return (dn && normName(dn) !== normName(name)) ? dn : firstName(name); }
  // This player's rank at each played venue, vs same gender, from the leaderboard.
  function computeVenueRanks(leaderboard, playedVenues, meNames, gender) {
    var mine = (meNames || []).map(normName).filter(Boolean);
    var pg = (String(gender || "M").toUpperCase() === "F") ? "F" : "M";
    var gWord = pg === "F" ? "Women" : "Men";
    var out = [];
    (playedVenues || []).forEach(function (v) {
      var vlow = String(v).toLowerCase().trim();
      var pop = (leaderboard || []).filter(function (e) { return (String(e.gender || "M").toUpperCase() === pg) && String(e.clubs || "").toLowerCase().indexOf(vlow) > -1; });
      var idx = pop.findIndex(function (e) { return mine.indexOf(normName(e.name)) !== -1 || mine.indexOf(normName(e.displayName)) !== -1 || mine.indexOf(normName(e.display)) !== -1; });
      if (idx >= 0 && pop.length >= 3) out.push({ venue: v, rank: idx + 1, total: pop.length, pct: Math.max(1, Math.round((idx + 1) / pop.length * 100)), gender: gWord });
    });
    out.sort(function (a, b) { return a.rank - b.rank || a.pct - b.pct; });
    return out;
  }
  function slug(n) { return String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, ""); }
  function norm(n) { return String(n || "").trim().toLowerCase(); }
  // Placeholder names used for walkovers / byes — never real players.
  function isWalkout(n) { var s = String(n || "").toLowerCase().replace(/[^a-z]/g, ""); return s === "walkout" || s === "walkover" || s === "wo" || s === "bye"; }
  function setHTML(html) { app.innerHTML = html; }
  function toast(msg) {
    var t = d.createElement("div"); t.className = "toast"; t.textContent = msg; d.body.appendChild(t);
    requestAnimationFrame(function () { t.classList.add("show"); });
    setTimeout(function () { t.classList.remove("show"); setTimeout(function () { t.remove(); }, 250); }, 1900);
  }
  // Best-performing partner from raw matches: pick the teammate with the best
  // win record together (min 2 matches). meNames = [canonical, displayName].
  function bestPartner(matches, meNames) {
    var mine = (meNames || []).map(norm).filter(Boolean);
    function isMe(n) { return mine.indexOf(norm(n)) !== -1; }
    var tally = {};
    (matches || []).forEach(function (m) {
      var t1 = [m.p1t1, m.p2t1], t2 = [m.p1t2, m.p2t2];
      var inT1 = t1.some(isMe), inT2 = t2.some(isMe);
      if (inT1 && inT2) return; // self-match artifact — skip
      var team = inT1 ? t1 : (inT2 ? t2 : null); if (!team) return;
      var won = inT1 ? (m.scoreT1 > m.scoreT2) : (m.scoreT2 > m.scoreT1);
      var partner = team.filter(function (n) { return n && !isMe(n); })[0]; if (!partner) return;
      var k = norm(partner); if (!tally[k]) tally[k] = { name: partner, w: 0, l: 0 };
      if (won) tally[k].w++; else tally[k].l++;
    });
    var arr = Object.keys(tally).map(function (k) { return tally[k]; }).filter(function (p) { return (p.w + p.l) >= 2; });
    arr.sort(function (a, b) { return (b.w - b.l) - (a.w - a.l) || b.w - a.w; });
    return arr[0] || null;
  }
  // Per-match results (newest first) from raw venue matches. meNames = [canonical, display].
  function matchResults(matches, meNames) {
    var mine = (meNames || []).map(norm).filter(Boolean);
    function isMe(n) { return mine.indexOf(norm(n)) !== -1; }
    var out = [];
    (matches || []).forEach(function (m) {
      var t1 = [m.p1t1, m.p2t1], t2 = [m.p1t2, m.p2t2];
      var inT1 = t1.some(isMe), inT2 = t2.some(isMe); if (!inT1 && !inT2) return;
      if (inT1 && inT2) return; // self-match artifact (duplicate name on both teams) — skip
      var team = inT1 ? t1 : t2, opp = inT1 ? t2 : t1;
      var sf = inT1 ? m.scoreT1 : m.scoreT2, sa = inT1 ? m.scoreT2 : m.scoreT1;
      var res = (sf === sa) ? "D" : (sf > sa ? "W" : "L");
      var partner = team.filter(function (n) { return n && !isMe(n); })[0] || "";
      var opps = opp.filter(function (n) { return n && !isMe(n); }).join(" & "); // never list yourself as opponent
      var ts = Date.parse(m.date); if (isNaN(ts)) ts = 0;
      out.push({ res: res, sf: sf, sa: sa, pd: sf - sa, partner: partner, opps: opps, venue: m.venue || "", date: m.date || "", ts: ts });
    });
    out.sort(function (a, b) { return b.ts - a.ts; });
    return out;
  }
  // Minimal ELO sparkline (last N points) as inline SVG, orange line + fade.
  function sparkline(hist) {
    var pts = (hist || []).slice(-24).map(function (h) { return h.elo; }).filter(function (v) { return v != null; });
    if (pts.length < 2) return "";
    var W = 320, H = 66, pad = 6, min = Math.min.apply(null, pts), max = Math.max.apply(null, pts), rng = (max - min) || 1;
    var step = (W - pad * 2) / (pts.length - 1);
    var co = pts.map(function (v, i) { return [pad + i * step, pad + (H - pad * 2) * (1 - (v - min) / rng)]; });
    var line = co.map(function (c, i) { return (i ? "L" : "M") + c[0].toFixed(1) + " " + c[1].toFixed(1); }).join(" ");
    var area = line + " L" + co[co.length - 1][0].toFixed(1) + " " + (H - pad) + " L" + co[0][0].toFixed(1) + " " + (H - pad) + " Z";
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' +
      '<defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--or)" stop-opacity=".35"/><stop offset="1" stop-color="var(--or)" stop-opacity="0"/></linearGradient></defs>' +
      '<path d="' + area + '" fill="url(#sg)"/>' +
      '<path d="' + line + '" fill="none" stroke="var(--or)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  }
  /* ---------- achievement badges (ported from the web passport) ---------- */
  var BADGE_DEFS = [
    { id: "giant_slayer", cat: "Combat", emoji: "⚔️", name: "Giant Slayer", rarity: "uncommon", criteria: "Beat a team averaging 200+ ELO above yours.", compute: function (d) { return d.matchesRaw.some(function (m) { return m._myWin && ((m._oppElo1 + m._oppElo2) / 2 - (m._myElo1 + m._myElo2) / 2) >= 200; }); } },
    { id: "dragon_slayer", cat: "Combat", emoji: "🐉", name: "Dragon Slayer", rarity: "rare", criteria: "Beat a team averaging 400+ ELO above yours.", compute: function (d) { return d.matchesRaw.some(function (m) { return m._myWin && ((m._oppElo1 + m._oppElo2) / 2 - (m._myElo1 + m._myElo2) / 2) >= 400; }); } },
    { id: "flawless", cat: "Combat", emoji: "🎯", name: "Flawless", rarity: "uncommon", criteria: "Win a match with the opponent on 0.", compute: function (d) { return d.matchesRaw.some(function (m) { return m._myWin && m._oppScore === 0; }); } },
    { id: "unstoppable", cat: "Combat", emoji: "🔥", name: "Unstoppable", rarity: "rare", criteria: "Win 5 matches in a row.", progress: function (d) { return { val: d.bestStreak, max: 5 }; }, compute: function (d) { return d.bestStreak >= 5; } },
    { id: "iron_wall", cat: "Combat", emoji: "🛡️", name: "Iron Wall", rarity: "uncommon", criteria: "Win holding opponents to 2 or fewer.", compute: function (d) { return d.matchesRaw.some(function (m) { return m._myWin && m._oppScore <= 2; }); } },
    { id: "summit", cat: "Journey", emoji: "🏔️", name: "Summit", rarity: "common", criteria: "Reach a new personal-best ELO.", compute: function (d) { return d.history.length && d.stats.currentElo === Math.max.apply(null, d.history.map(function (h) { return h.elo || 0; }).concat([d.stats.currentElo])); } },
    { id: "on_the_rise", cat: "Journey", emoji: "📈", name: "On The Rise", rarity: "uncommon", criteria: "Gain 150+ ELO in the last 30 days.", progress: function (d) { return { val: Math.max(0, d.eloGain30d), max: 150 }; }, compute: function (d) { return d.eloGain30d >= 150; } },
    { id: "fast_track", cat: "Journey", emoji: "⚡", name: "Fast Track", rarity: "rare", criteria: "Gain 200+ ELO in your first 20 matches.", compute: function (d) { if (d.stats.totalMatches < 20) return false; var f = d.history.slice(0, 20); return f.length >= 2 && (f[f.length - 1].elo - f[0].elo) >= 200; } },
    { id: "veteran", cat: "Consistency", emoji: "🎖️", name: "Veteran", rarity: "uncommon", criteria: "Play 100 recorded matches.", progress: function (d) { return { val: d.stats.totalMatches, max: 100 }; }, compute: function (d) { return d.stats.totalMatches >= 100; } },
    { id: "legend", cat: "Consistency", emoji: "🏛️", name: "Legend", rarity: "epic", criteria: "Play 500 recorded matches.", progress: function (d) { return { val: d.stats.totalMatches, max: 500 }; }, compute: function (d) { return d.stats.totalMatches >= 500; } },
    { id: "nomad", cat: "Consistency", emoji: "🌍", name: "Nomad", rarity: "uncommon", criteria: "Play at 3+ different venues.", progress: function (d) { return { val: d.venueCount, max: 3 }; }, compute: function (d) { return d.venueCount >= 3; } },
    { id: "all_rounder", cat: "Consistency", emoji: "🎭", name: "All-Rounder", rarity: "uncommon", criteria: "Play with 10+ different partners.", progress: function (d) { return { val: Object.keys(d.partnerStats).length, max: 10 }; }, compute: function (d) { return Object.keys(d.partnerStats).length >= 10; } },
    { id: "dynamic_duo", cat: "Partnership", emoji: "🤜", name: "Dynamic Duo", rarity: "uncommon", criteria: "80%+ win rate with a partner (10+ together).", compute: function (d) { return Object.keys(d.partnerStats).some(function (k) { var p = d.partnerStats[k]; return p.total >= 10 && p.w / p.total >= 0.8; }); } },
    { id: "team_player", cat: "Partnership", emoji: "🧩", name: "Team Player", rarity: "rare", criteria: "60%+ win rate with 5 partners (5+ each).", compute: function (d) { return Object.keys(d.partnerStats).filter(function (k) { var p = d.partnerStats[k]; return p.total >= 5 && p.w / p.total >= 0.6; }).length >= 5; } },
    { id: "versatile", cat: "Partnership", emoji: "🎪", name: "Versatile", rarity: "uncommon", criteria: "Win with 5 different partners.", progress: function (d) { return { val: Object.keys(d.partnerStats).filter(function (k) { return d.partnerStats[k].w >= 1; }).length, max: 5 }; }, compute: function (d) { return Object.keys(d.partnerStats).filter(function (k) { return d.partnerStats[k].w >= 1; }).length >= 5; } },
    { id: "king_killer", cat: "Special", emoji: "👑", name: "King Killer", rarity: "epic", criteria: "Beat a Silver+ (2100+) opponent team.", compute: function (d) { return d.matchesRaw.some(function (m) { return m._myWin && (m._oppElo1 + m._oppElo2) / 2 >= 2100; }); } },
  ];
  function computeBadges(playerD, matches, eloMap) {
    var s = playerD.stats, history = playerD.history || [];
    var mine = [playerD.player.name, playerD.player.displayName].map(function (x) { return String(x || "").toLowerCase().trim(); }).filter(Boolean);
    function isMe(n) { return mine.indexOf(String(n || "").toLowerCase().trim()) !== -1; }
    function getElo(n) { return (eloMap && eloMap[String(n || "").toLowerCase().trim()]) || 1350; }
    var matchesRaw = (matches || []).map(function (m) {
      var myT1 = isMe(m.p1t1) || isMe(m.p2t1);
      var myScore = myT1 ? (m.scoreT1 || 0) : (m.scoreT2 || 0), oppScore = myT1 ? (m.scoreT2 || 0) : (m.scoreT1 || 0);
      return { p1t1: m.p1t1, p2t1: m.p2t1, p1t2: m.p1t2, p2t2: m.p2t2, venue: m.venue, _myWin: myScore > oppScore, _oppScore: oppScore,
        _myElo1: getElo(myT1 ? m.p1t1 : m.p1t2), _myElo2: getElo(myT1 ? m.p2t1 : m.p2t2), _oppElo1: getElo(myT1 ? m.p1t2 : m.p1t1), _oppElo2: getElo(myT1 ? m.p2t2 : m.p2t1) };
    });
    var partnerStats = {};
    matchesRaw.forEach(function (m) {
      var myT1 = isMe(m.p1t1) || isMe(m.p2t1);
      var partner = myT1 ? (isMe(m.p1t1) ? m.p2t1 : m.p1t1) : (isMe(m.p1t2) ? m.p2t2 : m.p1t2);
      if (!partner || isMe(partner)) return;
      var pk = partner.toLowerCase().trim();
      if (!partnerStats[pk]) partnerStats[pk] = { name: partner, w: 0, l: 0, total: 0 };
      partnerStats[pk].total++; if (m._myWin) partnerStats[pk].w++; else partnerStats[pk].l++;
    });
    var bestStreak = 0, cur = 0;
    matchesRaw.forEach(function (m) { if (m._myWin) { cur++; bestStreak = Math.max(bestStreak, cur); } else cur = 0; });
    var venueCount = (new Set(matchesRaw.map(function (m) { return m.venue || "default"; }))).size;
    var now = Date.now(), recent = history.filter(function (h) { return h.date && (now - Date.parse(h.date)) <= 2592000000; });
    var eloGain30d = recent.length >= 2 ? recent[recent.length - 1].elo - recent[0].elo : (history.length >= 2 ? history[history.length - 1].elo - history[0].elo : 0);
    var ctx = { stats: s, history: history, matchesRaw: matchesRaw, partnerStats: partnerStats, bestStreak: bestStreak, venueCount: venueCount, eloGain30d: eloGain30d };
    var calibrating = (s.totalMatches || 0) < 16;
    return BADGE_DEFS.map(function (def) {
      var earned = false; if (!calibrating) { try { earned = !!def.compute(ctx); } catch (e) {} }
      var prog = null; if (!earned && def.progress) { try { prog = def.progress(ctx); } catch (e) {} }
      return { def: def, earned: earned, progress: prog };
    });
  }
  function showBadge(b) {
    var def = b.def;
    var st = b.earned ? "Earned" : (b.progress ? b.progress.val + " / " + b.progress.max : "Locked");
    var old = d.querySelector(".bsheet-wrap"); if (old) old.remove();
    var el = d.createElement("div"); el.className = "bsheet-wrap";
    el.innerHTML = '<div class="bsheet"><button class="x" aria-label="Close">×</button>' +
      '<div class="bs-emoji' + (b.earned ? "" : " lock") + '">' + def.emoji + '</div>' +
      '<div class="bs-name">' + esc(def.name) + '</div>' +
      '<div class="bs-status ' + (b.earned ? "ok" : "") + '">' + esc(st) + '</div>' +
      '<p class="bs-crit">' + esc(def.criteria) + '</p></div>';
    d.body.appendChild(el);
    function close() { el.remove(); }
    el.onclick = function (e) { if (e.target === el) close(); };
    el.querySelector(".x").onclick = close;
  }
  // Calibrated status check: blue = calibrated, grey = still calibrating.
  function checkBadge(on) {
    var c = on ? "#1D9BF0" : "var(--faint)";
    return '<svg class="chk" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="' + c + '"/><path d="M7.5 12.4l3 3 6-6.4" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  function rowAvatar(photo, nm) {
    return '<span class="rav">' + (photo ? '<img src="' + esc(photo) + '" alt=""/>' : esc(initials(nm))) + '</span>';
  }
  function isIosSafari() {
    var ua = w.navigator.userAgent;
    var ios = /iPad|iPhone|iPod/.test(ua) && !w.MSStream;
    var standalone = w.navigator.standalone === true || w.matchMedia("(display-mode: standalone)").matches;
    return ios && !standalone;
  }

  /* ---------- install prompt (Android / desktop Chrome) ---------- */
  var deferredInstall = null;
  w.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault(); deferredInstall = e; showInstallBar();
  });
  w.addEventListener("appinstalled", function () {
    deferredInstall = null;
    var b = d.querySelector(".installbar"); if (b) b.remove();
  });
  function showInstallBar() {
    if (!deferredInstall || d.querySelector(".installbar")) return;
    try { if (localStorage.getItem("trekkr_installbar") === "off") return; } catch (e) {}
    var el = d.createElement("div");
    el.className = "ioshint installbar";
    el.innerHTML = '<button class="x" aria-label="Close">×</button>' +
      '<h5>Install the Trekkr app</h5>' +
      '<p>Add Trekkr to your home screen for instant access. Free, no Play Store.</p>' +
      '<button class="installgo">Install</button>';
    d.body.appendChild(el);
    el.querySelector(".x").onclick = function () {
      el.remove(); try { localStorage.setItem("trekkr_installbar", "off"); } catch (e) {}
    };
    el.querySelector(".installgo").onclick = function () {
      if (!deferredInstall) { el.remove(); return; }
      deferredInstall.prompt();
      deferredInstall.userChoice.then(function () { deferredInstall = null; el.remove(); });
    };
  }

  /* ---------- splash ---------- */
  function hideSplash() {
    var s = d.getElementById("splash"); if (!s) return;
    s.classList.add("hide");
    setTimeout(function () { if (s.parentNode) s.parentNode.removeChild(s); }, 500);
  }

  /* ---------- boot ---------- */
  // Read a query-string param (e.g. ?claim=Andi from a "claim your profile" email).
  function qparam(k) {
    try { return new URLSearchParams(w.location.search).get(k) || ""; } catch (e) { return ""; }
  }
  function boot() {
    setHTML('<div class="center"><div class="spinner"></div></div>');
    API.bridgeSession().then(function () { return sb.auth.getSession(); }).then(function (r) {
      S.session = r.data.session; S.token = S.session ? S.session.access_token : null;
      // The splash stays as an interactive welcome screen; the user taps Play Now.
      S.view = "welcome";
      // Deep link from a claim-outreach email: ?claim=<player name> opens the
      // Register/claim screen with the name pre-filled (one tap to claim).
      var cp = qparam("claim");
      if (cp) {
        S.claimPrefill = cp;
        S.view = "join";
        try { w.history.replaceState({}, "", w.location.pathname); } catch (e) {}
      }
      // Deep link from a shared WhatsApp invite: ?venue=<slug> opens that venue
      // page (works for guests too — booking then prompts sign-in).
      // Shortcut dari ikon app (tekan lama): /app?tab=rankings | passport | history | profil
      var tp = qparam("tab");
      if (!cp && ["passport", "rankings", "history", "profil"].indexOf(tp) >= 0) {
        S.view = tp;
        try { w.history.replaceState({}, "", w.location.pathname); } catch (e) {}
      }
      var vp = qparam("venue");
      if (vp) {
        S.venueSlug = vp; S.venueTab = "sched"; S.venueGender = "men"; S.view = "venue";
        try { w.history.replaceState({}, "", w.location.pathname); } catch (e) {}
      }
      render();
      hideSplash();
    });
    sb.auth.onAuthStateChange(function (_e, session) {
      // INITIAL_SESSION fires on subscribe and duplicates getSession() above —
      // only sync the token here, never touch the view, or it clobbers a deep
      // link like /app?claim=<name> (which boot routed to the claim screen).
      if (_e === "INITIAL_SESSION") { S.session = session; S.token = session ? session.access_token : null; return; }
      var wasGuest = !S.session;
      S.session = session; S.token = session ? session.access_token : null;
      S.me = null; S.myName = ""; S.card = null;
      if (session && (wasGuest || S.view === "login")) S.view = "passport";
      if (!session) S.view = "welcome";
      render();
    });
  }
  function render() {
    if (S.view === "welcome") return renderWelcome();
    if (S.view === "login") return renderLogin();
    if (S.view === "join") return renderJoin();
    if (S.view === "forgot") return renderForgot();
    renderShell();
  }

  /* ---------- WELCOME ---------- */
  // Real registered-player count (social proof on the welcome screen). Cached.
  var _playerCount = null;
  function showCount(n) {
    var box = d.getElementById("wc-count"), num = d.getElementById("wc-num");
    if (!box || !num || !n) return;
    num.textContent = Number(n).toLocaleString("en-US") + "+";
    box.hidden = false;
  }
  function fillPlayerCount() {
    if (_playerCount != null) { showCount(_playerCount); return; }
    API.getLeaderboard({ limit: 1 }).then(function (r) {
      _playerCount = (r && r.total) || 0;
      showCount(_playerCount);
    }).catch(function () {});
  }
  function renderWelcome() {
    var signedIn = !!S.session;
    setHTML(
      '<div class="welcome">' +
        '<div class="wc-theme">' + themeBtnHTML("wc-theme-btn") + '</div>' +
        '<div class="wc-top">' +
          '<div class="wc-logo"><img src="/trekkr-logo.png" alt="Trekkr" style="height:52px;width:auto;display:block;max-width:86%;height:auto;max-height:52px"></div>' +
          '<p class="wc-tag">Your padel passport — every match builds your journey.</p>' +
        '</div>' +
        '<ul class="wc-list">' +
          '<li><b>Quick Match</b><span>Americano or Mexicano — courts, players &amp; scores in minutes.</span></li>' +
          '<li><b>Live ELO &amp; national rankings</b><span>Your rating moves once opponents confirm the result.</span></li>' +
          '<li><b>League, academy &amp; tournaments</b><span>Trekkr League, Academy and every recorded tournament.</span></li>' +
        '</ul>' +
        '<div class="wc-count" id="wc-count" hidden><b id="wc-num">—</b><span>players already on Trekkr</span></div>' +
        '<div class="wc-cta">' +
          '<a class="btn wc-qm" href="/quick?from=app">Quick Match →</a>' +
          '<button class="btn ghost" id="wc-start">' + (signedIn ? 'My Passport' : 'Sign in') + '</button>' +
          (signedIn ? '' : '<button class="link" id="wc-guest">Browse as guest</button>') +
          '<a class="link wc-admin" href="https://admin.trekkr.online" style="color:var(--faint);font-size:12px;margin-top:6px;text-decoration:none">Venue admin? Sign in →</a>' +
        '</div>' +
      '</div>'
    );
    maybeIosHint();
    wireThemeBtn("wc-theme-btn");
    fillPlayerCount();
    d.getElementById("wc-start").onclick = function () { S.view = S.session ? "passport" : "login"; render(); };
    var g = d.getElementById("wc-guest");
    if (g) g.onclick = function () { S.view = "rankings"; render(); };
  }

  /* ---------- LOGIN ---------- */
  function renderLogin() {
    setHTML(
      '<div class="login-wrap">' +
        '<button class="link" id="lback" style="align-self:flex-start;padding-left:0;margin-bottom:8px">‹ Back</button>' +
        '<div class="brand"><img src="/trekkr-logo.png" alt="Trekkr" style="height:38px;width:auto;display:block;max-width:80%;height:auto;max-height:38px"></div>' +
        '<p class="sub">Sign in to your player account — no password needed.</p>' +
        '<div id="pwless" style="margin-top:14px"></div>' +
        '<div style="text-align:center;margin-top:14px"><button class="link" id="pwToggle">Sign in with password</button></div>' +
        '<div id="pwBox" class="hidden">' +
        '<div class="field"><label class="label">Email</label>' +
          '<input class="input" id="email" type="email" autocomplete="email" placeholder="you@example.com"/></div>' +
        '<div class="field"><label class="label">Password</label>' +
          '<input class="input" id="pass" type="password" autocomplete="current-password" placeholder="Password"/></div>' +
        '<div class="msg err hidden" id="err"></div>' +
        '<button class="btn" id="go">Sign in</button>' +
        '</div>' +
        '<div style="text-align:center;margin-top:16px">' +
          '<button class="link" id="ljoin">No account yet? Register / claim</button><br>' +
          '<button class="link" id="lforgot" style="color:var(--faint)">Forgot password?</button>' +
        '</div>' +
      '</div>'
    );
    maybeIosHint();
    if (w.TrekkrAuth) {
      // Google + magic link / code. Code sign-in finishes here; link sign-in
      // returns through /login and back to /app (bridgeSession picks it up).
      TrekkrAuth.renderBox(d.getElementById("pwless"), { next: "/app", onDone: function () { API.bridgeSession(); } });
    } else { d.getElementById("pwBox").classList.remove("hidden"); }
    d.getElementById("pwToggle").onclick = function () { d.getElementById("pwBox").classList.toggle("hidden"); };
    d.getElementById("lback").onclick = function () { S.view = "rankings"; render(); };
    d.getElementById("ljoin").onclick = function () { S.view = "join"; render(); };
    d.getElementById("lforgot").onclick = function () { S.view = "forgot"; render(); };
    var go = d.getElementById("go");
    async function submit() {
      var email = (d.getElementById("email").value || "").trim();
      var pass = d.getElementById("pass").value || "";
      var err = d.getElementById("err");
      err.classList.add("hidden");
      if (!email || !pass) { err.textContent = "Enter your email and password."; err.classList.remove("hidden"); return; }
      go.disabled = true; go.textContent = "Signing in…";
      var res = await sb.auth.signInWithPassword({ email: email, password: pass });
      if (res.error) {
        err.textContent = /Invalid login/.test(res.error.message) ? "Wrong email or password." : res.error.message;
        err.classList.remove("hidden"); go.disabled = false; go.textContent = "Sign in";
      }
    }
    go.onclick = submit;
    d.getElementById("pass").addEventListener("keydown", function (e) { if (e.key === "Enter") submit(); });
  }

  function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || "")); }

  /* ---------- JOIN (register new / claim existing) ---------- */
  function renderJoin() {
    var jPhoto = "", jSeed = "", jMode = "", jExisting = "", chkTimer = null, lastQ = "";
    setHTML(
      '<div class="login-wrap" style="justify-content:flex-start;padding-top:calc(var(--safe-t) + 20px)">' +
        '<button class="link" id="jback" style="align-self:flex-start;padding-left:0;margin-bottom:8px">‹ Back</button>' +
        '<div class="brand"><img src="/trekkr-logo.png" alt="Trekkr" style="height:38px;width:auto;display:block;max-width:80%;height:auto;max-height:38px"></div>' +
        '<p class="sub">Enter your name — we\'ll check if you\'re already on Trekkr. If so you can <b>claim</b> your profile; if not, <b>register</b> as a new player.</p>' +
        '<div class="field"><label class="label">Full name</label>' +
          '<input class="input" id="jname" placeholder="e.g. Budi Santoso" autocomplete="name"/>' +
          '<div class="msg" id="jhint" style="min-height:16px"></div></div>' +
        '<div id="jdyn"></div>' +
        '<div style="text-align:center;margin-top:18px"><button class="link" id="jsignin">Already have an account? Sign in</button></div>' +
      '</div>'
    );
    maybeIosHint();
    d.getElementById("jback").onclick = function () { S.view = "login"; render(); };
    d.getElementById("jsignin").onclick = function () { S.view = "login"; render(); };
    var nameEl = d.getElementById("jname"), hintEl = d.getElementById("jhint"), dyn = d.getElementById("jdyn");
    function setHint(t, k) { hintEl.textContent = t || ""; hintEl.className = "msg" + (k ? " " + k : ""); hintEl.style.color = k === "ok" ? "var(--grn)" : (k === "err" ? "var(--red)" : "var(--mu)"); }

    nameEl.addEventListener("input", function () {
      clearTimeout(chkTimer); dyn.innerHTML = ""; jMode = "";
      var n = (nameEl.value || "").trim();
      if (n.length < 2) { setHint("", ""); return; }
      setHint("Checking name…", "");
      chkTimer = setTimeout(function () { doCheck(n); }, 450);
    });
    function doCheck(n) {
      lastQ = n;
      API.checkName(n).then(function (r) {
        if ((nameEl.value || "").trim() !== lastQ) return;
        if (r && r.exists) { setHint("", ""); renderClaimForm(r.name || n); }
        else { setHint("✓ New name — register as a new player.", "ok"); renderNewForm(); }
      }).catch(function () { setHint("Couldn't check name, try again.", "err"); });
    }

    function renderClaimForm(name) {
      jMode = "claim"; jExisting = name;
      dyn.innerHTML =
        '<div class="calib" style="margin-top:6px"><b>"' + esc(name) + '"</b> already exists on Trekkr. Claim it to manage your profile — your match history &amp; ELO stay. Claims are reviewed by an admin.</div>' +
        '<div class="field"><label class="label">Email</label><input class="input" id="cEmail" type="email" autocomplete="email" placeholder="you@example.com"/></div>' +
        '<div class="field"><label class="label">Create password</label><input class="input" id="cPass" type="password" autocomplete="new-password" placeholder="Min 6 characters"/></div>' +
        '<div class="msg err hidden" id="cMsg"></div>' +
        '<button class="btn" id="cGo">Submit claim</button>';
      d.getElementById("cGo").onclick = submitClaim;
    }
    async function submitClaim() {
      var email = (d.getElementById("cEmail").value || "").trim(), pass = d.getElementById("cPass").value || "", m = d.getElementById("cMsg");
      m.classList.add("hidden");
      if (!validEmail(email)) { m.textContent = "Enter a valid email."; m.classList.remove("hidden"); return; }
      if (pass.length < 6) { m.textContent = "Password must be at least 6 characters."; m.classList.remove("hidden"); return; }
      var b = d.getElementById("cGo"); b.disabled = true; b.textContent = "Submitting…";
      var res = await API.claimProfile({ player_name: jExisting, email: email, password: pass });
      if (res.ok) { joinDone("claim", jExisting); }
      else { m.textContent = (res.data && res.data.error) || "Couldn't submit claim."; m.classList.remove("hidden"); b.disabled = false; b.textContent = "Submit claim"; }
    }

    function renderNewForm() {
      jMode = "new";
      dyn.innerHTML =
        '<div class="row2" style="display:flex;gap:10px">' +
          '<div class="field" style="flex:1"><label class="label">Gender</label><select class="input" id="nGender"><option value="M">Male</option><option value="F">Female</option></select></div>' +
          '<div class="field" style="flex:1"><label class="label">Region <span style="font-weight:500;color:var(--faint)">(optional)</span></label><input class="input" id="nRegion" placeholder="e.g. Jakarta"/></div>' +
        '</div>' +
        '<div class="field"><label class="label">Padel experience <span style="font-weight:500;color:var(--faint)">(optional — seeds early matchmaking, not your tier)</span></label>' +
          '<div class="seedopts" id="nSeed">' +
            '<button type="button" class="seedopt" data-seed="900">Just starting / learning</button>' +
            '<button type="button" class="seedopt" data-seed="1000">Casual, plays regularly</button>' +
            '<button type="button" class="seedopt" data-seed="1500">Competitive / tournaments</button>' +
            '<button type="button" class="seedopt" data-seed="">Not sure</button>' +
          '</div></div>' +
        '<div class="field"><label class="label">Instagram <span style="font-weight:500;color:var(--faint)">(optional)</span></label><input class="input" id="nIg" placeholder="username"/></div>' +
        '<div class="field"><label class="label">Email</label><input class="input" id="nEmail" type="email" autocomplete="email" placeholder="you@example.com"/></div>' +
        '<div class="field"><label class="label">Create password</label><input class="input" id="nPass" type="password" autocomplete="new-password" placeholder="Min 6 characters"/></div>' +
        '<div class="field"><label class="label">Photo <span style="font-weight:500;color:var(--faint)">(optional)</span></label><div style="display:flex;align-items:center;gap:14px">' +
          '<div class="ava" id="nPv" style="width:56px;height:56px;border-radius:14px">👤</div>' +
          '<label class="btn ghost" style="width:auto;padding:10px 14px;margin:0">Upload<input type="file" id="nPhoto" accept="image/*" style="display:none"></label></div></div>' +
        '<div class="msg err hidden" id="nMsg"></div>' +
        '<button class="btn" id="nGo">Register</button>';
      d.getElementById("nSeed").addEventListener("click", function (e) {
        var c = e.target.closest(".seedopt"); if (!c) return;
        this.querySelectorAll(".seedopt").forEach(function (o) { o.classList.remove("on"); });
        c.classList.add("on"); jSeed = c.getAttribute("data-seed") || "";
      });
      d.getElementById("nPhoto").addEventListener("change", async function (e) {
        var f = e.target.files && e.target.files[0]; if (!f) return;
        try { jPhoto = await resizePhoto(f); d.getElementById("nPv").innerHTML = '<img src="' + jPhoto + '" alt=""/>'; }
        catch (err) { toast("Please pick an image file"); }
        e.target.value = "";
      });
      d.getElementById("nGo").onclick = submitNew;
    }
    async function submitNew() {
      var name = (nameEl.value || "").trim();
      var email = (d.getElementById("nEmail").value || "").trim(), pass = d.getElementById("nPass").value || "", m = d.getElementById("nMsg");
      m.classList.add("hidden");
      if (name.length < 2) { m.textContent = "Enter your full name."; m.classList.remove("hidden"); return; }
      if (!validEmail(email)) { m.textContent = "Enter a valid email."; m.classList.remove("hidden"); return; }
      if (pass.length < 6) { m.textContent = "Password must be at least 6 characters."; m.classList.remove("hidden"); return; }
      var body = { name: name, email: email, password: pass, gender: d.getElementById("nGender").value || "M", region: (d.getElementById("nRegion").value || "").trim(), ig: (d.getElementById("nIg").value || "").trim().replace(/^@+/, "") };
      if (jPhoto) body.photo = jPhoto;
      if (jSeed) body.seedEstimate = jSeed;
      var b = d.getElementById("nGo"); b.disabled = true; b.textContent = "Registering…";
      var res = await API.registerNew(body);
      if (res.ok) { joinDone("new", email); }
      else if (res.data && res.data.claim) { setHint("", ""); renderClaimForm(name); }
      else { m.textContent = (res.data && res.data.error) || "Couldn't register."; m.classList.remove("hidden"); b.disabled = false; b.textContent = "Register"; }
    }
    // Prefill from a claim-outreach deep link (?claim=<name>): fill the name and
    // trigger the check so the claim form appears automatically.
    if (S.claimPrefill) { nameEl.value = S.claimPrefill; S.claimPrefill = null; }
    if ((nameEl.value || "").trim().length >= 2) nameEl.dispatchEvent(new Event("input"));
  }
  function joinDone(kind, detail) {
    var isNew = kind === "new";
    setHTML('<div class="login-wrap"><div class="emptybig" style="padding-top:0">' +
      '<div class="em">' + (isNew ? "📧" : "⏳") + '</div>' +
      '<h1 class="page" style="margin-top:12px">' + (isNew ? "Check your email" : "Claim submitted") + '</h1>' +
      '<p style="color:var(--mu);font-size:14px;line-height:1.6;max-width:34ch;margin:0 auto">' +
        (isNew
          ? 'We sent a confirmation link to <b>' + esc(detail) + '</b>. Tap it to activate your account, then sign in. Then play at a Trekkr partner venue so your matches count and your rating starts.'
          : 'Your claim for <b>' + esc(detail) + '</b> is pending admin review. Once approved you can sign in with the email &amp; password you just created.') +
      '</p>' +
      '<button class="btn" id="jdone" style="max-width:240px;margin:20px auto 0">Back to sign in</button>' +
      '</div></div>');
    d.getElementById("jdone").onclick = function () { S.view = "login"; render(); };
  }

  /* ---------- FORGOT PASSWORD ---------- */
  function renderForgot() {
    setHTML(
      '<div class="login-wrap">' +
        '<button class="link" id="fback" style="align-self:flex-start;padding-left:0;margin-bottom:8px">‹ Back</button>' +
        '<div class="brand">Reset password</div>' +
        '<p class="sub">Enter your account email and we\'ll send a reset link.</p>' +
        '<div class="field"><label class="label">Email</label><input class="input" id="fEmail" type="email" autocomplete="email" placeholder="you@example.com"/></div>' +
        '<div class="msg hidden" id="fMsg"></div>' +
        '<button class="btn" id="fGo">Send reset link</button>' +
      '</div>'
    );
    d.getElementById("fback").onclick = function () { S.view = "login"; render(); };
    var go = d.getElementById("fGo");
    go.onclick = async function () {
      var email = (d.getElementById("fEmail").value || "").trim(), m = d.getElementById("fMsg");
      m.classList.add("hidden");
      if (!validEmail(email)) { m.textContent = "Enter a valid email."; m.className = "msg err"; return; }
      go.disabled = true; go.textContent = "Sending…";
      try { await API.forgotPassword(email); } catch (e) {}
      m.textContent = "If that email is registered, a reset link is on its way. Check your inbox (and spam).";
      m.className = "msg"; m.style.color = "var(--grn)"; m.classList.remove("hidden");
      go.disabled = false; go.textContent = "Send reset link";
    };
  }

  /* ---------- SHELL ---------- */
  function renderShell() {
    var header = S.session ? "" :
      '<div class="appheader"><span class="ah-brand"><img src="/trekkr-logo.png" alt="Trekkr" style="height:24px;width:auto;display:block"></span>' +
      '<div class="ah-right">' + themeBtnHTML("ah-theme") +
      '<button class="ah-signin" id="ah-signin">Sign in</button></div></div>';
    setHTML(header + '<div id="view"></div>' + tabbarHTML());
    var si = d.getElementById("ah-signin");
    if (si) si.onclick = function () { S.view = "login"; render(); };
    wireThemeBtn("ah-theme");
    bindTabs();
    renderView();
  }
  var TAB_ICONS = {
    // Passport → ID card
    passport: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><circle cx="8" cy="10.8" r="2"/><path d="M5.4 16c.5-1.4 1.5-2.1 2.6-2.1s2.1.7 2.6 2.1"/><line x1="14" y1="10" x2="19" y2="10"/><line x1="14" y1="13.5" x2="18" y2="13.5"/></svg>',
    // Rankings → trophy
    rankings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10v4.5a5 5 0 0 1-10 0V4z"/><path d="M7 6H4.6a2.4 2.4 0 0 0 3 2.6"/><path d="M17 6h2.4a2.4 2.4 0 0 1-3 2.6"/><path d="M9.5 16.5h5l.6 3.5h-6.2z"/><line x1="12" y1="13.4" x2="12" y2="16.5"/></svg>',
    // Play → racket
    main: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="10.2" cy="8.8" rx="6" ry="6.6"/><path d="M6.5 13.4 3.7 20.3"/><path d="M8.7 18.7 5.9 21"/><path d="M6.6 8.7 13.8 6M6.9 11.4l6.6-2.6M9.6 5.2l3.8 6.4" stroke-width="1"/></svg>',
    // Quick Match → bolt
    quick: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 2.5 5 13.5h6l-1 8 8.5-11h-6z"/></svg>',
    // History → clock/log
    history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.4"/><path d="M12 7.4V12l3 1.8"/></svg>',
    // Profile → person
    profil: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.6"/><path d="M4.8 20c.4-3.6 3.4-6 7.2-6s6.8 2.4 7.2 6"/></svg>',
  };
  function tabbarHTML() {
    // Konsep baru: Quick Match jadi tombol utama di tengah tab bar.
    var tabs = [["passport", "Passport"], ["rankings", "Rankings"], ["quick", "Quick Match"], ["history", "History"], ["profil", "Profile"]];
    var active = S.view;
    if (S.view === "ranked-info") active = (S.prev === "passport") ? "passport" : "profil";
    if (S.view === "player") active = "rankings";
    if (S.view === "venue") active = "main";
    if (S.view === "edit") active = "profil";
    return '<nav class="tabbar">' + tabs.map(function (t) {
      if (t[0] === "quick") return '<a class="tab tab-qm" href="/quick?from=app" data-tab="quick"><span class="ic">' + TAB_ICONS.quick + '</span>' + t[1] + '</a>';
      return '<button class="tab' + (t[0] === active ? " on" : "") + '" data-tab="' + t[0] + '"><span class="ic">' + TAB_ICONS[t[0]] + '</span>' + t[1] + '</button>';
    }).join("") + '</nav>';
  }
  function bindTabs() {
    Array.prototype.forEach.call(d.querySelectorAll("button.tab"), function (b) {
      b.onclick = function () { S.view = b.getAttribute("data-tab"); refreshTabbar(); renderView(); w.scrollTo(0, 0); };
    });
  }
  function refreshTabbar() { var old = d.querySelector(".tabbar"); if (old) old.outerHTML = tabbarHTML(); bindTabs(); }
  function viewEl() { return d.getElementById("view"); }
  function renderView() {
    if (S.view === "passport") return S.session ? renderPassport() : renderSignIn("your passport");
    if (S.view === "rankings") return renderRankings();
    if (S.view === "main") return renderMain();
    if (S.view === "venue") return renderVenue();
    if (S.view === "history") return S.session ? renderHistory() : renderSignIn("your match history");
    if (S.view === "profil") return S.session ? renderProfil() : renderSignIn("your profile");
    if (S.view === "ranked-info") return renderRankedInfo();
    if (S.view === "player") return renderPlayerProfile();
    if (S.view === "edit") return S.session ? renderEditProfile() : renderSignIn("your profile");
  }
  function renderSignIn(what) {
    viewEl().innerHTML = '<div class="screen"><div class="emptybig"><div class="em">🎾</div>' +
      '<h1 class="page" style="margin-top:14px">Sign in</h1>' +
      '<p style="color:var(--mu);font-size:14px;line-height:1.6;max-width:32ch;margin:0 auto">Sign in to see ' + esc(what) + '. You can browse Rankings &amp; Play without an account.</p>' +
      '<button class="btn" id="signin" style="max-width:240px;margin:18px auto 0">Sign in / Register</button></div></div>';
    d.getElementById("signin").onclick = function () { S.view = "login"; render(); };
  }

  async function ensureMe() {
    if (!S.token) { S.me = { player: null }; S.myName = ""; return S.me; }
    if (!S.me) S.me = await API.accountMe(S.token);
    S.myName = (S.me && S.me.player && S.me.player.name) || "";
    return S.me;
  }
  // Divisions use fixed ELO bands now (no percentile cutoffs to fetch); kept so callers stay unchanged.
  async function ensureCut() { if (!S.cut) S.cut = {}; return S.cut; }

  /* ---------- PASSPORT ---------- */
  async function renderPassport() {
    viewEl().innerHTML = '<div class="center"><div class="spinner"></div></div>';
    try {
      var me = await ensureMe();
      if (!me.player || !me.player.name) return passportNoPlayer(me);
      var name = me.player.name;
      var r = await Promise.all([
        API.getPlayer(name).catch(function () { return {}; }),
        ensureCut(),
        API.getPlayerMatches(name).catch(function () { return { matches: [] }; }),
        API.getLeaderboard({ limit: 5000 }).catch(function () { return { leaderboard: [] }; }),
      ]);
      var det = r[0] || {}, cut = r[1];
      var st = det.stats || {};                 // {currentElo,unrated,totalMatches,totalW,totalL,winRate,streak}
      var pd = det.player || {};                // profile fields
      var hist = det.history || [];             // [{elo,delta,w,l,timestamp}]
      var matchesArr = (r[2] && r[2].matches) || [];

      var realName = name;
      var display = publicAlias(name, pd.displayName || me.player.displayName);   // public alias (used by share card too)
      var showReal = normName(realName) !== normName(display);
      var gender = pd.gender || me.player.gender || "M";
      var photo = pd.photoUrl || me.player.photo_url || me.player.photoUrl || "";
      var region = pd.region || me.player.region || "";
      var club = ((pd.clubs || me.player.clubs || "").split(",")[0] || "").trim();

      var elo = st.currentElo != null ? st.currentElo : (hist.length ? hist[hist.length - 1].elo : (me.player.elo != null ? me.player.elo : null));
      var unrated = (st.unrated != null ? !!st.unrated : (hist.length === 0)) || elo == null;
      var wins = st.totalW != null ? st.totalW : null;
      var losses = st.totalL != null ? st.totalL : null;
      var matches = st.totalMatches != null ? st.totalMatches : hist.reduce(function (a, h) { return a + (h.w || 0) + (h.l || 0); }, 0);
      var winRate = st.winRate != null ? st.winRate : (matches ? Math.round((wins || 0) / matches * 100) : 0);
      var streak = st.streak && st.streak !== "0" ? st.streak : "—";
      var last = hist.length ? hist[hist.length - 1] : null;
      var dir = last && last.delta > 0 ? "up" : (last && last.delta < 0 ? "down" : "flat");
      var tier = unrated ? null : API.tierName(elo, cut);          // Liga division
      var stier = skillTier(elo || 0);                             // skill ladder Bronze→Platinum
      var bp = bestPartner(matchesArr, [name, display]);
      var resultsAll = matchResults(matchesArr, [name, display]);
      // Reconcile the headline stats with the matches ACTUALLY on record, so the
      // Matches count / W-L / win-rate (and the achievements/share card that read
      // them) never exceed or disagree with the match list shown below. ELO/tier
      // still come from the rating ledger; only the match tally is re-derived.
      (function () {
        var recW = resultsAll.filter(function (x) { return x.res === "W"; }).length;
        var recL = resultsAll.filter(function (x) { return x.res === "L"; }).length;
        matches = resultsAll.length; wins = recW; losses = recL;
        winRate = (recW + recL) ? Math.round(recW / (recW + recL) * 100) : 0;
      })();
      var results = resultsAll.slice(0, 6);

      // Venue ranks (vs same gender), last session, highlights — mirror the web passport.
      var leaderboard = (r[3] && r[3].leaderboard) || [];
      var playedVenues = (r[2] && r[2].playedVenues) || [];
      var venueRanks = unrated ? [] : computeVenueRanks(leaderboard, playedVenues, [name, display, pd.displayName], gender);
      var eloReal = hist.filter(function (h) { return h && h.sessionId !== "INITIAL" && ((h.w || 0) + (h.l || 0)) > 0; });
      var lastSession = null;
      if (eloReal.length && resultsAll.length) {
        var le = eloReal[eloReal.length - 1], r0 = resultsAll[0], ld = r0.date, lv = r0.venue || "";
        var games = resultsAll.filter(function (x) { return x.date === ld && (!lv || (x.venue || "") === lv); });
        var lw = games.filter(function (x) { return x.res === "W"; }).length, ll = games.filter(function (x) { return x.res === "L"; }).length;
        var bw = null; games.forEach(function (g) { if (g.res === "W") { var m = g.sf - g.sa; if (!bw || m > bw.m) bw = { m: m, g: g }; } });
        lastSession = { venue: lv, date: ld, delta: Number(le.delta || 0), w: lw, l: ll, games: games, bestWin: bw ? bw.g : null };
      }
      var peakElo = hist.length ? Math.max.apply(null, hist.map(function (h) { return Number(h.elo) || 0; })) : elo;
      var biggestJump = eloReal.length ? Math.max.apply(null, eloReal.map(function (h) { return Number(h.delta) || 0; })) : 0;
      var chrono = resultsAll.slice().reverse(), rl = 0, longest = 0;
      chrono.forEach(function (x) { if (x.res === "W") { rl++; if (rl > longest) longest = rl; } else rl = 0; });

      // Achievement badges (earned ones surfaced first).
      var eloMap = {};
      leaderboard.forEach(function (p) { if (p && p.name) eloMap[String(p.name).toLowerCase().trim()] = Number(p.elo) || 0; });
      var histForBadges = hist.map(function (h) { return { elo: h.elo, date: h.timestamp }; });
      var badges = computeBadges({ player: { name: name, displayName: display }, stats: { currentElo: elo, totalMatches: matches, winRate: winRate }, history: histForBadges }, matchesArr, eloMap);
      badges.sort(function (a, b) { return (b.earned ? 1 : 0) - (a.earned ? 1 : 0); });
      var earnedCount = badges.filter(function (b) { return b.earned; }).length;

      S.card = { display: display, name: name, elo: elo, tier: (unrated ? null : (tierEmoji(stier.name) + " " + stier.name)), wins: wins, losses: losses, matches: matches, unrated: unrated, photo: photo, region: region, slug: slug(name), partner: bp, rank: venueRanks[0] || null, dir: dir };

      var triHTML = (!unrated && dir !== "flat") ? '<i class="pptri ' + dir + '">' + (dir === "up" ? "▲" : "▼") + '</i>' : "";
      var heroInner = unrated
        ? '<p class="lbl">ELO Rating</p><p class="num" style="font-size:34px">Unrated</p><p style="margin:6px 0 0;font-size:12.5px;opacity:.92">Your rating appears after your first PlayRank match</p>'
        : '<p class="lbl">ELO Rating</p><p class="num">' + elo + '</p>' +
          '<span class="tier">' + tierEmoji(stier.name) + ' ' + esc(stier.name) + '</span>' +
          (last && last.delta ? '<span class="delta">' + (last.delta >= 0 ? "▲ +" : "▼ ") + Math.abs(last.delta) + '</span>' : "");

      // Where you stand — skill-tier ladder progress + per-venue rank.
      function vrankRow(rk) {
        return '<div class="vrank"><span class="vr-pos' + (rk.rank <= 3 ? " g" : "") + '">#' + rk.rank + '<small>/' + rk.total + '</small></span>' +
          '<span class="vr-body"><b>' + esc(rk.venue) + '</b><span>Top ' + rk.pct + '% · ' + rk.gender + '</span></span>' +
          (rk.rank <= 3 ? '<span class="vr-m">' + (rk.rank === 1 ? "🥇" : rk.rank === 2 ? "🥈" : "🥉") + '</span>' : "") + '</div>';
      }
      var stand = unrated ? "" : ('<div class="stand2"><div class="stand2-top">' +
        '<div class="s2-tier">' + esc(stier.name) + '<span>Skill tier' + (matches < 16 ? " · calibrating" : " · calibrated") + '</span></div>' +
        '<div class="s2-elo"><b>' + elo + triHTML + '</b><span>ELO</span></div></div>' +
        '<div class="s2-bar"><span style="width:' + stier.progress + '%"></span></div>' +
        '<div class="s2-next">' + (stier.next ? ('<b>' + stier.ptsAway + ' pts</b> to ' + esc(stier.next) + ' · ' + stier.progress + '%') : "Top tier reached 🏆") + '</div>' +
        (tier ? '<div class="s2-next" style="margin-top:3px">Division: <b>' + esc(tier) + '</b></div>' : "") +
        (venueRanks.length ? ('<div class="s2-div"></div><div class="s2-rh">Your standing · vs ' + venueRanks[0].gender + '</div>' + venueRanks.map(vrankRow).join("")) : "") +
        '</div>');

      // Last session (grey card) — rule-based insight, current venue rank.
      var lsHTML = "";
      if (lastSession && lastSession.games.length) {
        var ls = lastSession, dl = ls.delta, dcls = dl > 0 ? "up" : (dl < 0 ? "dn" : ""), dsign = dl > 0 ? "▲ +" : (dl < 0 ? "▼ " : "");
        var rn = venueRanks.filter(function (x) { return normName(x.venue) === normName(ls.venue); })[0] || venueRanks[0] || null;
        var ip = [];
        if (dl > 0) ip.push("Climbed <b>+" + dl + " ELO</b>"); else if (dl < 0) ip.push("Dropped <b>" + dl + " ELO</b>"); else ip.push("Held your ELO");
        if (ls.l === 0 && ls.w > 0) ip.push("won all " + ls.w); else if (ls.w > ls.l) ip.push("took " + ls.w + " of " + ls.games.length); else ip.push(ls.w + "W–" + ls.l + "L");
        if (ls.bestWin && (ls.bestWin.sf - ls.bestWin.sa) >= 1) ip.push("best win <b>" + ls.bestWin.sf + "–" + ls.bestWin.sa + "</b> vs " + esc(ls.bestWin.opps));
        lsHTML = '<div class="lsx"><div class="lsx-h">🎾 Your last session</div>' +
          '<div class="lsx-title">' + (ls.venue ? esc(ls.venue) + " · " : "") + esc(fmtDate(ls.date)) + '</div>' +
          '<div class="lsx-chips"><span class="lsx-chip ' + dcls + '">' + dsign + dl + ' ELO</span><span class="lsx-chip">' + ls.w + "W · " + ls.l + 'L</span>' +
          (rn ? '<span class="lsx-chip or">Rank #' + rn.rank + " at " + esc(rn.venue) + '</span>' : "") + '</div>' +
          '<div class="lsx-insight">' + ip.join(" · ") + '.</div></div>';
      }

      var calib = (!unrated && matches < 16)
        ? '<div class="calib"><b>Calibrating:</b> ' + Math.max(0, 15 - matches) + ' more matches until your tier is set. Your ELO moves faster during this window.</div>'
        : "";

      var statGrid = '<div class="statrow4">' +
        '<div class="stat"><b>' + (matches != null ? matches : "–") + '</b><span>Matches</span></div>' +
        '<div class="stat hl"><b>' + (matches ? winRate + "%" : "–") + '</b><span>Win Rate</span></div>' +
        '<div class="stat"><b>' + (wins != null ? wins : "–") + "/" + (losses != null ? losses : "–") + '</b><span>W / L</span></div>' +
        '<div class="stat"><b>' + esc(streak) + '</b><span>Streak</span></div></div>';

      var highlights = unrated ? "" : ('<div class="hix">' +
        '<div class="hix-card"><i>📈</i><b>' + (peakElo || elo) + '</b><span>Peak ELO</span></div>' +
        '<div class="hix-card"><i>🔥</i><b>' + longest + 'W</b><span>Best streak</span></div>' +
        '<div class="hix-card"><i>⚡</i><b>+' + (biggestJump > 0 ? biggestJump : 0) + '</b><span>Biggest jump</span></div></div>');

      var recentHTML = results.length
        ? '<div class="sec">Recent matches</div>' + results.map(function (x) {
            return '<div class="mrow"><span class="mres ' + x.res + '">' + x.res + '</span>' +
              '<div class="mmid"><b>' + (x.partner ? "with " + esc(x.partner) : "vs " + esc(x.opps || "—")) + '</b>' +
              '<span>' + esc(x.date ? fmtDate(x.ts || x.date) : "—") + (x.opps && x.partner ? " · vs " + esc(x.opps) : "") + '</span></div>' +
              '<span class="msc">' + x.sf + '–' + x.sa + '</span></div>';
          }).join("")
        : (hist.length ? '<div class="sec">Recent ELO</div>' + hist.slice(-6).reverse().map(function (h) {
            var up = (h.delta || 0) >= 0;
            return '<div class="hitem"><span class="d">' + esc(fmtDate(h.timestamp)) + '</span><span class="e">' + h.elo + '</span>' +
              '<span class="' + (up ? "up" : "dn") + '">' + (up ? "▲ +" : "▼ ") + Math.abs(h.delta || 0) + '</span></div>';
          }).join("") : "");

      var spark = (!unrated && hist.length > 1) ? '<div class="sec">ELO progress</div><div class="sparkcard">' + sparkline(hist) + '</div>' : "";

      var badgesHTML = '<div class="sec">Badges <span class="badgecount">' + earnedCount + '/' + badges.length + '</span></div>' +
        '<div class="badgegrid">' + badges.map(function (b, i) {
          return '<button class="badge' + (b.earned ? " earned" : "") + '" data-bi="' + i + '"><span class="be">' + b.def.emoji + '</span><span class="bn">' + esc(b.def.name) + '</span></button>';
        }).join("") + '</div>';

      viewEl().innerHTML =
        '<div class="screen">' +
          '<div class="p-top"><div>' +
            (showReal ? '<div class="p-real">Real name: <b>' + esc(realName) + '</b></div>' : '<div class="p-hi">Passport</div>') +
            '<div class="p-name">' + esc(display) + '</div>' +
            (region || club ? '<div class="p-meta">' + esc([region, club].filter(Boolean).join(" · ")) + '</div>' : "") + '</div>' +
            '<div class="p-actions">' + themeBtnHTML("pp-theme") +
              '<button class="ava" id="pp-av" aria-label="Edit profile" style="padding:0;border:none">' + (photo ? '<img src="' + esc(photo) + '" alt=""/>' : esc(initials(display))) + '</button>' +
            '</div></div>' +
          '<div class="hero">' + heroInner + '</div>' +
          stand + calib + lsHTML + statGrid + highlights +
          (bp ? '<div class="sec">Best partner</div><div class="hitem"><span class="d"><b style="color:var(--ink)">' + esc(bp.name) + '</b></span><span class="up">' + bp.w + '–' + bp.l + '</span></div>' : "") +
          badgesHTML +
          spark +
          '<div class="actrow"><button class="btn" id="share">Share Card</button>' +
            '<button class="btn ghost soon" id="challenge" style="flex:0 0 auto;width:auto;padding:15px 16px">Challenge</button></div>' +
          recentHTML +
          '<button class="link" id="howto" style="display:block;margin:18px auto 0">How to get ranked ›</button>' +
        '</div>';

      wireThemeBtn("pp-theme");
      Array.prototype.forEach.call(d.querySelectorAll(".badge"), function (b) { b.onclick = function () { showBadge(badges[+b.getAttribute("data-bi")]); }; });
      d.getElementById("pp-av").onclick = function () { S.view = "edit"; refreshTabbar(); renderView(); w.scrollTo(0, 0); };
      d.getElementById("challenge").onclick = function () { toast("Challenge players — coming soon 🔜"); };
      d.getElementById("share").onclick = shareCard;
      d.getElementById("howto").onclick = function () { S.prev = "passport"; S.view = "ranked-info"; refreshTabbar(); renderView(); w.scrollTo(0, 0); };
    } catch (e) {
      viewEl().innerHTML = errorBox("Couldn't load your passport.", renderPassport);
    }
  }
  /* ---------- HISTORY (all matches + ELO history) ---------- */
  async function renderHistory() {
    viewEl().innerHTML = '<div class="center" style="min-height:40vh"><div class="spinner"></div></div>';
    try {
      var me = await ensureMe();
      if (!me.player || !me.player.name) return passportNoPlayer(me);
      var name = me.player.name;
      var r = await Promise.all([
        API.getPlayer(name).catch(function () { return {}; }),
        API.getPlayerMatches(name).catch(function () { return { matches: [] }; }),
        ensureCut(),
      ]);
      var det = r[0] || {}, matchesArr = (r[1] && r[1].matches) || [], cut = r[2];
      var st = det.stats || {}, pd = det.player || {}, hist = det.history || [];
      var display = pd.displayName || me.player.displayName || name;
      var elo = st.currentElo != null ? st.currentElo : (hist.length ? hist[hist.length - 1].elo : null);
      var unrated = (st.unrated != null ? !!st.unrated : (hist.length === 0)) || elo == null;
      var tier = unrated ? null : API.tierName(elo, cut);
      var results = matchResults(matchesArr, [name, display]); // all matches, newest first

      var totalM = results.length;
      var wCount = results.filter(function (x) { return x.res === "W"; }).length;
      var lCount = results.filter(function (x) { return x.res === "L"; }).length;
      var pdNet = results.reduce(function (a, x) { return a + (x.pd || 0); }, 0);
      var winRate = totalM ? Math.round(wCount / totalM * 100) : 0;

      var statRow =
        '<div class="statrow4">' +
          '<div class="stat"><b>' + totalM + '</b><span>Matches</span></div>' +
          '<div class="stat"><b>' + wCount + '–' + lCount + '</b><span>W–L</span></div>' +
          '<div class="stat"><b>' + winRate + '%</b><span>Win rate</span></div>' +
          '<div class="stat hl"><b>' + (pdNet >= 0 ? "+" : "") + pdNet + '</b><span>Point diff</span></div>' +
        '</div>';

      var eloCard =
        '<div class="sparkcard">' +
          '<div style="display:flex;align-items:baseline;justify-content:space-between;margin-bottom:2px">' +
            '<div><span class="p-hi">ELO history</span></div>' +
            '<div style="text-align:right"><b style="font-size:22px;color:var(--or)">' + (elo != null ? elo : "—") + '</b>' +
              (tier ? '<span style="font-size:12px;color:var(--faint);font-weight:700;margin-left:6px">' + esc(tier) + '</span>' : "") + '</div>' +
          '</div>' +
          (sparkline(hist) || '<p style="color:var(--faint);font-size:12.5px;margin:8px 0 2px">Your ELO chart appears after a few matches.</p>') +
        '</div>';

      var eloLog = hist.length
        ? '<div class="sec">ELO by session</div>' + hist.slice().reverse().map(function (h) {
            var up = (h.delta || 0) >= 0;
            return '<div class="hitem"><span class="d">' + esc(fmtDate(h.timestamp)) + '</span>' +
              '<span style="flex:1;font-size:12px;color:var(--faint)">' + (h.w || 0) + 'W–' + (h.l || 0) + 'L</span>' +
              '<span class="e">' + h.elo + '</span>' +
              '<span class="' + (up ? "up" : "dn") + '" style="min-width:52px;text-align:right">' + (up ? "▲ +" : "▼ ") + Math.abs(h.delta || 0) + '</span></div>';
          }).join("")
        : "";

      var matchList = results.length
        ? '<div class="sec">All matches · ' + totalM + '</div>' + results.map(function (x) {
            var meta = [x.date ? fmtDate(x.ts || x.date) : "", x.venue].filter(Boolean).join(" · ");
            var line = (x.partner ? "with " + esc(x.partner) + " · " : "") + "vs " + esc(x.opps || "—");
            var pdTxt = '<span class="' + ((x.pd || 0) >= 0 ? "up" : "dn") + '">' + ((x.pd || 0) >= 0 ? "+" : "") + (x.pd || 0) + '</span>';
            return '<div class="mrow"><span class="mres ' + x.res + '">' + x.res + '</span>' +
              '<div class="mmid"><b>' + line + '</b><span>' + esc(meta) + '</span></div>' +
              '<div style="text-align:right"><span class="msc">' + x.sf + '–' + x.sa + '</span>' +
              '<div style="font-size:11px;font-weight:700;margin-top:1px">' + pdTxt + ' pts</div></div></div>';
          }).join("")
        : '<div class="plain"><h3>No matches yet</h3><p>Play a PlayRank session at a partner venue — your matches and ELO will show up here.</p></div>';

      viewEl().innerHTML = '<div class="screen"><h1 class="page">History</h1>' +
        '<p class="lede">Every match you\'ve played, with results and your ELO over time.</p>' +
        statRow + eloCard + eloLog + matchList + '</div>';
    } catch (e) {
      viewEl().innerHTML = errorBox("Couldn't load your history.", renderHistory);
    }
  }
  function passportNoPlayer(me) {
    var claim = me && me.claim;
    if (claim && String(claim.status || "").toLowerCase() === "pending") {
      viewEl().innerHTML = '<div class="screen"><div class="emptybig"><div class="em">⏳</div>' +
        '<h1 class="page" style="margin-top:14px">Claim pending</h1>' +
        '<p style="color:var(--mu);font-size:14px;line-height:1.6;max-width:34ch;margin:0 auto">Your claim for <b>' + esc(claim.player_name || "") + '</b> is being reviewed by an admin. You\'ll be linked to your passport once it\'s approved.</p>' +
        '</div></div>';
      return;
    }
    viewEl().innerHTML = '<div class="screen"><div class="emptybig"><div class="em">🔗</div>' +
      '<h1 class="page" style="margin-top:14px">Not linked yet</h1>' +
      '<p style="color:var(--mu);font-size:14px;line-height:1.6;max-width:34ch;margin:0 auto">This account (' + esc(me.email || "") + ') isn\'t linked to a player profile yet. Register or claim your profile — it only takes a minute.</p>' +
      '<button class="btn" id="pnp-join" style="max-width:240px;margin:18px auto 0">Register / claim profile</button></div></div>';
    var j = d.getElementById("pnp-join"); if (j) j.onclick = function () { S.view = "join"; render(); };
  }

  /* ---------- SHARE — night card (1080×1920) ---------- */
  function loadImg(src) {
    return new Promise(function (res, rej) { var im = new Image(); im.crossOrigin = "anonymous"; im.onload = function () { res(im); }; im.onerror = rej; im.src = src; });
  }
  function drawNightCard(ctx, W, H, data, img) {
    var PHOTO_H = Math.round(H * 0.54);
    ctx.fillStyle = "#090D14"; ctx.fillRect(0, 0, W, H);
    // top: photo (cover) or initials panel
    if (img) {
      var s = Math.max(W / img.width, PHOTO_H / img.height);
      var dw = img.width * s, dh = img.height * s, dx = (W - dw) / 2, dy = (PHOTO_H - dh) / 2;
      ctx.drawImage(img, dx, dy, dw, dh);
      var g = ctx.createLinearGradient(0, PHOTO_H * 0.35, 0, PHOTO_H);
      g.addColorStop(0, "rgba(9,13,20,0)"); g.addColorStop(1, "#090D14");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, PHOTO_H);
    } else {
      ctx.fillStyle = "#161C27"; ctx.fillRect(0, 0, W, PHOTO_H);
      ctx.fillStyle = "#2A3342"; ctx.font = "700 320px 'Space Grotesk',sans-serif"; ctx.textAlign = "center";
      ctx.fillText(initials(data.display), W / 2, Math.round(PHOTO_H * 0.62));
    }
    // name + url + sub
    ctx.textAlign = "left";
    ctx.fillStyle = "#fff"; ctx.font = "800 74px 'Space Grotesk',sans-serif";
    ctx.fillText(String(data.display).toUpperCase(), 60, PHOTO_H - 96);
    ctx.fillStyle = "#FF5900"; ctx.font = "600 30px 'Plus Jakarta Sans',sans-serif";
    ctx.fillText("trekkr.online/player/" + data.slug, 60, PHOTO_H - 54);
    if (data.region) { ctx.fillStyle = "rgba(255,255,255,0.45)"; ctx.font = "400 30px 'Plus Jakarta Sans',sans-serif"; ctx.fillText(data.region, 60, PHOTO_H - 16); }
    // ELO + tier
    var eloY = PHOTO_H + 150;
    ctx.fillStyle = "rgba(255,255,255,0.35)"; ctx.font = "700 22px 'Plus Jakarta Sans',sans-serif"; ctx.textAlign = "left";
    ctx.fillText("ELO RATING", 60, eloY);
    ctx.fillStyle = "#FF5900"; ctx.font = "800 150px 'JetBrains Mono',monospace";
    ctx.fillText(data.unrated ? "—" : String(data.elo), 60, eloY + 140);
    if (!data.unrated && data.tier) {
      ctx.fillStyle = "rgba(255,255,255,0.35)"; ctx.font = "700 22px 'Plus Jakarta Sans',sans-serif"; ctx.textAlign = "right";
      ctx.fillText("TIER", W - 60, eloY);
      ctx.fillStyle = "#D2F802"; ctx.font = "800 60px 'Space Grotesk',sans-serif";
      ctx.fillText(String(data.tier).split(" · ")[0], W - 60, eloY + 58);
    }
    // stat boxes
    var stats = [["WINS", data.wins], ["LOSSES", data.losses], ["MATCHES", data.matches]];
    var bY = eloY + 260, bGap = 24, bW = (W - 120 - bGap * 2) / 3, bH = 150, bX = 60;
    stats.forEach(function (st, i) {
      var x = bX + i * (bW + bGap);
      ctx.fillStyle = "#161C27"; roundRect(ctx, x, bY, bW, bH, 0); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.font = "800 66px 'JetBrains Mono',monospace"; ctx.textAlign = "center";
      ctx.fillText(st[1] != null ? String(st[1]) : "–", x + bW / 2, bY + 86);
      ctx.fillStyle = "rgba(255,255,255,0.35)"; ctx.font = "700 22px 'Plus Jakarta Sans',sans-serif";
      ctx.fillText(st[0], x + bW / 2, bY + bH - 22);
    });
    // best partner
    if (data.partner) {
      var pY = bY + bH + 56;
      ctx.fillStyle = "#161C27"; roundRect(ctx, 60, pY, W - 120, 150, 0); ctx.fill();
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(255,255,255,0.4)"; ctx.font = "700 22px 'Plus Jakarta Sans',sans-serif";
      ctx.fillText("BEST PARTNER", 96, pY + 46);
      ctx.fillStyle = "#fff"; ctx.font = "800 52px 'Space Grotesk',sans-serif";
      ctx.fillText(String(data.partner.name).toUpperCase(), 96, pY + 108, W - 320);
      ctx.textAlign = "right";
      ctx.fillStyle = "rgba(255,255,255,0.4)"; ctx.font = "700 22px 'Plus Jakarta Sans',sans-serif";
      ctx.fillText("TOGETHER", W - 96, pY + 46);
      ctx.fillStyle = "#D2F802"; ctx.font = "800 44px 'JetBrains Mono',monospace";
      ctx.fillText(data.partner.w + "–" + data.partner.l, W - 96, pY + 104);
    }
    // footer
    ctx.fillStyle = "#fff"; ctx.font = "800 50px 'Space Grotesk',sans-serif"; ctx.textAlign = "left";
    ctx.fillText("TREKKR", 60, H - 56);
    ctx.fillStyle = "rgba(255,255,255,0.55)"; ctx.font = "400 28px 'Plus Jakarta Sans',sans-serif"; ctx.textAlign = "right";
    ctx.fillText("Visit trekkr.online", W - 60, H - 56);
  }
  function roundRect(ctx, x, y, w2, h2, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w2, y, x + w2, y + h2, r); ctx.arcTo(x + w2, y + h2, x, y + h2, r);
    ctx.arcTo(x, y + h2, x, y, r); ctx.arcTo(x, y, x + w2, y, r); ctx.closePath();
  }
  async function shareCard() {
    var data = S.card; if (!data) return;
    toast("Generating card…");
    try { if (d.fonts && d.fonts.ready) await d.fonts.ready; } catch (e) {}
    var img = null;
    if (data.photo) { try { img = await loadImg(data.photo); } catch (e) { img = null; } }
    var W = 1080, H = 1920;
    var canvas = d.createElement("canvas"); canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext("2d");
    function draw(useImg) { drawNightCard(ctx, W, H, data, useImg); }
    draw(img);
    function exportOnce(retryNoPhoto) {
      try {
        canvas.toBlob(function (blob) {
          if (!blob) { if (retryNoPhoto) { draw(null); exportOnce(false); } else toast("Couldn't create card"); return; }
          shareBlob(blob, data);
        }, "image/png");
      } catch (e) {
        // tainted canvas (photo without CORS) → redraw without photo
        if (retryNoPhoto) { draw(null); exportOnce(false); } else toast("Couldn't create card");
      }
    }
    exportOnce(!!img);
  }
  function shareBlob(blob, data) {
    var fname = "trekkr-" + (data.slug || "player") + ".png";
    var file = new File([blob], fname, { type: "image/png" });
    var text = data.unrated ? (data.display + " on Trekkr") : (data.display + " — " + data.elo + " ELO · " + data.tier + " on Trekkr");
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], text: text }).catch(function () {});
    } else {
      var a = d.createElement("a"); a.href = URL.createObjectURL(blob); a.download = fname; d.body.appendChild(a); a.click(); a.remove();
      toast("Card downloaded");
    }
  }

  /* ---------- RANKINGS ---------- */
  async function renderRankings() {
    viewEl().innerHTML = '<div class="screen"><div class="center" style="min-height:40vh"><div class="spinner"></div></div></div>';
    S.rankGender = S.rankGender || "M";
    S.rankMode = S.rankMode || "rated";       // rated | calib
    S.rankFilter = S.rankFilter || "all";
    try {
      var r = await Promise.all([API.getLeaderboard({ limit: 100000 }), ensureCut(), ensureMe().catch(function () { return null; })]);
      var raw = ((r[0] && r[0].leaderboard) || []).filter(function (p) { return !isWalkout(p.name) && !isWalkout(p.displayName); });
      var cut = r[1];
      function tierOf(elo) { return elo >= 2500 ? "OPEN" : elo >= 1800 ? "D3" : elo >= 1200 ? "D2" : "D1"; }
      var g = S.rankGender, mode = S.rankMode, f = S.rankFilter;

      // Gender pool, then split calibrated (16+) vs calibrating (1–15).
      var pool = raw.filter(function (p) { return (String(p.gender || "M").toUpperCase() === "F" ? "F" : "M") === g; });
      var rated = pool.filter(function (p) { return (Number(p.totalMatches) || 0) >= 16; })
        .map(function (p) { return { name: p.name, disp: p.display || p.name, elo: Number(p.elo) || 0, region: p.region, photo: p.photoUrl }; })
        .sort(function (a, b) { return b.elo - a.elo; });
      var calib = pool.filter(function (p) { var m = Number(p.totalMatches) || 0; return m >= 1 && m < 16; })
        .map(function (p) { return { name: p.name, disp: p.display || p.name, elo: Number(p.elo) || 0, region: p.region, photo: p.photoUrl, m: Number(p.totalMatches) || 0 }; })
        .sort(function (a, b) { return b.elo - a.elo; });

      var genderSeg = '<div class="seg" id="genderSeg">' +
        '<button data-g="M"' + (g === "M" ? ' class="on"' : "") + '>Men</button>' +
        '<button data-g="F"' + (g === "F" ? ' class="on"' : "") + '>Women</button></div>';
      var poolSeg = '<div class="seg" id="poolSeg" style="margin-top:8px">' +
        '<button data-m="rated"' + (mode === "rated" ? ' class="on"' : "") + '>Calibrated <span class="segn">' + rated.length + '</span></button>' +
        '<button data-m="calib"' + (mode === "calib" ? ' class="on"' : "") + '>Calibrating <span class="segn">' + calib.length + '</span></button></div>';
      var chips = [["all", "All"], ["D1", "Div 1"], ["D2", "Div 2"], ["D3", "Div 3"], ["OPEN", "Open"]].map(function (c) {
        return '<button class="chip' + (f === c[0] ? " on" : "") + '" data-f="' + c[0] + '">' + c[1] + '</button>';
      }).join("");

      var body;
      if (mode === "rated") {
        var rows = rated.filter(function (p) { return f === "all" || tierOf(p.elo) === f; }).map(function (p, i) {
          var rank = i + 1;   // rank within the active tier (All = national)
          var mine = S.myName && norm(p.name) === norm(S.myName);
          return '<div class="rrow' + (rank <= 3 ? " top" : "") + (mine ? " me" : "") + '" data-name="' + esc(p.name) + '" role="button">' +
            '<span class="rk">' + rank + '</span>' + rowAvatar(p.photo, p.disp || p.name) +
            '<span class="who"><span class="nm"><span class="nmtxt">' + esc(p.disp || p.name) + (mine ? " · you" : "") + '</span>' + checkBadge(true) + '</span>' +
            (p.region ? '<span class="mt">' + esc(p.region) + '</span>' : "") + '</span>' +
            '<span class="el">' + p.elo + '</span><span class="rchev">›</span></div>';
        }).join("");
        body = rows || '<div class="emptybig"><div class="em">🏆</div><p>No calibrated players in this filter yet.</p></div>';
      } else {
        var crows = calib.filter(function (p) { return f === "all" || tierOf(p.elo) === f; }).map(function (p) {
          var mine = S.myName && norm(p.name) === norm(S.myName);
          return '<div class="rrow' + (mine ? " me" : "") + '" data-name="' + esc(p.name) + '" role="button">' +
            '<span class="rk">·</span>' + rowAvatar(p.photo, p.disp || p.name) +
            '<span class="who"><span class="nm"><span class="nmtxt">' + esc(p.disp || p.name) + (mine ? " · you" : "") + '</span>' + checkBadge(false) + '</span>' +
            '<span class="mt">' + (p.region ? esc(p.region) + " · " : "") + p.m + '/16 matches</span></span>' +
            '<span class="el prov-el">' + p.elo + '</span><span class="rchev">›</span></div>';
        }).join("");
        body = crows
          ? '<div class="rsub" style="margin:2px 4px 10px">Rating firms up after 16 matches — grey check until then.</div>' + crows
          : '<div class="emptybig"><div class="em">⏳</div><p>No players calibrating in this filter.</p></div>';
      }

      viewEl().innerHTML = '<div class="screen">' +
        '<div class="rtitle">Rankings</div><div class="rsub">' + (g === "F" ? "Women" : "Men") + ' · national</div>' +
        genderSeg + poolSeg +
        '<div class="chips" style="margin-top:12px">' + chips + '</div>' +
        body +
        '</div>';

      Array.prototype.forEach.call(d.querySelectorAll("#genderSeg button"), function (b) { b.onclick = function () { S.rankGender = b.getAttribute("data-g"); renderRankings(); }; });
      Array.prototype.forEach.call(d.querySelectorAll("#poolSeg button"), function (b) { b.onclick = function () { S.rankMode = b.getAttribute("data-m"); renderRankings(); }; });
      Array.prototype.forEach.call(d.querySelectorAll(".chip"), function (c) { c.onclick = function () { S.rankFilter = c.getAttribute("data-f"); renderRankings(); }; });
      Array.prototype.forEach.call(d.querySelectorAll(".rrow"), function (rw) {
        rw.onclick = function () { S.playerView = rw.getAttribute("data-name"); S.view = "player"; refreshTabbar(); renderView(); w.scrollTo(0, 0); };
      });
    } catch (e) { viewEl().innerHTML = errorBox("Couldn't load rankings.", renderRankings); }
  }

  /* ---------- PLAYER mini-profile (read-only) ---------- */
  async function renderPlayerProfile() {
    var name = S.playerView;
    viewEl().innerHTML = '<div class="screen"><button class="link" id="back" style="padding-left:0">‹ Back</button><div class="center" style="min-height:36vh"><div class="spinner"></div></div></div>';
    d.getElementById("back").onclick = function () { S.view = "rankings"; refreshTabbar(); renderView(); };
    try {
      var r = await Promise.all([
        API.getPlayer(name).catch(function () { return {}; }),
        ensureCut(),
        API.getPlayerMatches(name).catch(function () { return { matches: [] }; }),
      ]);
      var det = r[0] || {}, cut = r[1];
      var st = det.stats || {}, pd = det.player || {}, hist = det.history || [];
      var elo = st.currentElo != null ? st.currentElo : (hist.length ? hist[hist.length - 1].elo : null);
      var unrated = (st.unrated != null ? !!st.unrated : (hist.length === 0)) || elo == null;
      // Match tally from the matches actually on record (consistent with the passport),
      // not the ELO ledger — so the same player never shows two different match counts.
      var _res = matchResults((r[2] && r[2].matches) || [], [name, pd.displayName || name]);
      var wins = _res.filter(function (x) { return x.res === "W"; }).length;
      var losses = _res.filter(function (x) { return x.res === "L"; }).length;
      var matches = _res.length;
      var recent = hist.slice(-6).reverse();
      var display = pd.displayName || name;
      var photo = pd.photoUrl || "";
      var region = pd.region || "";
      var gender = String(pd.gender || "").toUpperCase() === "F" ? "Female" : (pd.gender ? "Male" : "");
      var ig = String(pd.ig || "").replace(/^@+/, "");
      var calibrated = !unrated && matches >= 16;
      var mine = S.myName && norm(name) === norm(S.myName);

      function infoRow(label, val) { return '<div class="inforow"><span class="il">' + label + '</span><span class="iv">' + val + '</span></div>'; }
      var info = "";
      if (region) info += infoRow("Region", esc(region));
      if (gender) info += infoRow("Gender", esc(gender));
      if (ig) info += infoRow("Instagram", '<a href="https://instagram.com/' + esc(ig) + '" target="_blank" rel="noopener" style="color:var(--or);font-weight:700;text-decoration:none">@' + esc(ig) + '</a>');

      viewEl().innerHTML = '<div class="screen">' +
        '<button class="link" id="back" style="padding-left:0">‹ Back</button>' +
        '<div class="p-top"><div><div class="p-hi">Player</div>' +
          '<div class="p-name" style="display:flex;align-items:center;gap:7px">' + esc(display) + (mine ? " · you" : "") + (unrated ? "" : checkBadge(calibrated)) + '</div>' +
          (region ? '<div class="p-meta">' + esc(region) + '</div>' : "") + '</div>' +
          '<div class="ava" style="width:52px;height:52px;font-size:19px">' + (photo ? '<img src="' + esc(photo) + '" alt=""/>' : esc(initials(display))) + '</div></div>' +
        '<div class="hero">' + (unrated
          ? '<p class="lbl">ELO Rating</p><p class="num" style="font-size:34px">Unrated</p>'
          : '<p class="lbl">ELO Rating</p><p class="num">' + elo + '</p><span class="tier">🏆 ' + esc(API.tierName(elo, cut)) + '</span>') + '</div>' +
        '<div class="statrow"><div class="stat"><b>' + (wins != null ? wins : "–") + '</b><span>Wins</span></div>' +
          '<div class="stat"><b>' + (losses != null ? losses : "–") + '</b><span>Losses</span></div>' +
          '<div class="stat"><b>' + (matches != null ? matches : "–") + '</b><span>Matches</span></div></div>' +
        (info ? '<div class="sec">About</div><div class="plain" style="padding:6px 14px">' + info + '</div>' : "") +
        (mine ? "" : '<button class="btn ghost soon" id="challenge" style="margin-top:6px">Challenge ' + esc(display.split(" ")[0]) + '</button>') +
        (recent.length ? '<div class="sec">Recent ELO</div>' + recent.map(function (h) {
          var up = (h.delta || 0) >= 0;
          return '<div class="hitem"><span class="d">' + esc(fmtDate(h.timestamp)) + '</span><span class="e">' + h.elo + '</span><span class="' + (up ? "up" : "dn") + '">' + (up ? "▲ +" : "▼ ") + Math.abs(h.delta || 0) + '</span></div>';
        }).join("") : "") +
        '</div>';
      d.getElementById("back").onclick = function () { S.view = "rankings"; refreshTabbar(); renderView(); };
      var ch = d.getElementById("challenge"); if (ch) ch.onclick = function () { toast("Challenge players — coming soon 🔜"); };
    } catch (e) {
      viewEl().innerHTML = errorBox("Couldn't load this player.", function () { renderPlayerProfile(); });
    }
  }

  /* ---------- PLAY (sessions + events) ---------- */
  // Trekkr Championship / Series figures — mirrors /wave1/config.js (single source
  // of truth). Loaded live when available; this is the offline fallback.
  var LIGA_FALLBACK = {
    championship: { date: "2026-12-13", city: "Jakarta", prizePool: 30000000,
      prizes: [{ tier: "T1", label: "Open", amount: 15000000 }, { tier: "T2", label: "Contender", amount: 10000000 }, { tier: "T3", label: "Rising", amount: 5000000 }] },
    series: { prizePool: 9000000, minEntered: 2, dates: [
      { iso: "2026-09-14", label: "14 Sep", name: "Series #1", venue: "The Field" },
      { iso: "2026-10-12", label: "12 Oct", name: "Series #2", venue: "The Field" },
      { iso: "2026-11-09", label: "9 Nov", name: "Series #3", venue: "The Field" }] },
    qualifying: { close: "2026-11-30", topN: 16 },
  };
  var _liga = null;
  // Prefer the server-managed Liga config (superadmin → Liga), so prize pools,
  // dates & venues match the web. Fall back to the static wave1 config.js, then
  // the inlined LIGA_FALLBACK, if the API is unavailable.
  function ligaStaticFallback() {
    if (w.TREKKR) { _liga = w.TREKKR; return Promise.resolve(_liga); }
    return new Promise(function (res) {
      var s = d.createElement("script"); s.src = "/wave1/config.js";
      s.onload = function () { _liga = w.TREKKR || LIGA_FALLBACK; res(_liga); };
      s.onerror = function () { _liga = LIGA_FALLBACK; res(_liga); };
      d.head.appendChild(s);
    });
  }
  function ligaConfig() {
    if (_liga) return Promise.resolve(_liga);
    return fetch(API.base + "/liga/config").then(function (r) { return r.json(); }).then(function (dd) {
      if (!dd || !dd.config) throw 0;
      _liga = Object.assign({}, (w.TREKKR || LIGA_FALLBACK), dd.config);
      return _liga;
    }).catch(function () { return ligaStaticFallback(); });
  }
  function rp(n) { return "Rp" + Number(n || 0).toLocaleString("id-ID"); }
  function daysTo(iso) { var t = Date.parse(iso); if (isNaN(t)) return null; return Math.max(0, Math.ceil((t - Date.now()) / 86400000)); }

  // PlayRank tab = a directory of venues / communities running PlayRank. Filter
  // by region, then see each venue's schedule and open its RECLUB / booking link.
  // Schedule + link come from Venue Admin → Venue Info.
  var _rpVenues = null, _rpRegion = "__ALL__";
  function rpVenueLink(v) {
    var u = String((v.reclubUrl || v.contact || "")).trim();
    if (u && !/^https?:\/\//i.test(u)) { u = /^www\./i.test(u) ? "https://" + u : ""; } // ignore non-URL handles
    return u || String(v.registerUrl || "").trim();
  }
  function rpRegionOf(v) { return (v.region || "").trim() || "Other"; }
  function rpVenueCard(v) {
    var loc = (v.location || "").trim();
    var logo = v.logoUrl
      ? '<span class="rp-logo"><img src="' + esc(v.logoUrl) + '" alt="" referrerpolicy="no-referrer" onerror="this.parentNode.textContent=\'' + esc((v.name || "?").slice(0, 1).toUpperCase()) + '\'"/></span>'
      : '<span class="rp-logo">' + esc((v.name || "?").slice(0, 1).toUpperCase()) + '</span>';
    // Single CTA → this venue's in-app page (schedule, booking, weekly/monthly winners).
    var vslug = String(v.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    var btns = '<div class="rp-btns">' +
      '<button class="btn rp-btn rp-venue-open" data-venue="' + esc(vslug) + '">PlayRank now →</button>' +
      '</div>';
    return '<div class="plain rp-card">' +
      '<div class="rp-head">' + logo +
        '<div class="rp-hb"><h3>' + esc(v.name || "Venue") + (v.featured ? ' <span class="rp-star">★</span>' : "") + '</h3>' +
        (loc ? '<div class="rp-loc">📍 ' + esc(loc) + '</div>' : "") + '</div></div>' +
      btns + '</div>';
  }
  function renderRpList() {
    var box = d.getElementById("rp-list");
    if (!box) return;
    var vs = (_rpVenues || []).filter(function (v) { return !v.hidden && v.name; });
    if (_rpRegion !== "__ALL__") vs = vs.filter(function (v) { return rpRegionOf(v) === _rpRegion; });
    vs.sort(function (a, b) {
      if (!!b.featured !== !!a.featured) return b.featured ? 1 : -1;
      var ao = a.sortOrder == null ? 9999 : a.sortOrder, bo = b.sortOrder == null ? 9999 : b.sortOrder;
      if (ao !== bo) return ao - bo;
      return String(a.name).localeCompare(String(b.name));
    });
    box.innerHTML = vs.length
      ? vs.map(rpVenueCard).join("")
      : '<div class="plain"><h3>No venues in this region yet</h3><p>Try another region, or check back soon — new PlayRank venues are added regularly.</p></div>';
    Array.prototype.forEach.call(box.querySelectorAll(".rp-venue-open"), function (b) {
      b.onclick = function () { S.venueSlug = b.getAttribute("data-venue"); S.venueTab = "sched"; S.venueGender = "men"; S.view = "venue"; refreshTabbar(); renderView(); w.scrollTo(0, 0); };
    });
  }
  async function renderMain() {
    viewEl().innerHTML = '<div class="screen"><h1 class="page">PlayRank</h1><div class="center" style="min-height:36vh"><div class="spinner"></div></div></div>';
    try {
      if (!_rpVenues) {
        var res = await API.getVenues();
        _rpVenues = (res && res.venues) || [];
      }
      var regions = {};
      _rpVenues.forEach(function (v) { if (!v.hidden && v.name) regions[rpRegionOf(v)] = true; });
      var regionList = Object.keys(regions).sort(function (a, b) {
        if (a === "Other") return 1; if (b === "Other") return -1; return a.localeCompare(b);
      });
      if (_rpRegion !== "__ALL__" && regionList.indexOf(_rpRegion) < 0) _rpRegion = "__ALL__";
      var opts = '<option value="__ALL__">All regions</option>' +
        regionList.map(function (rg) { return '<option value="' + esc(rg) + '"' + (rg === _rpRegion ? " selected" : "") + '>' + esc(rg) + '</option>'; }).join("");

      viewEl().innerHTML = '<div class="screen"><h1 class="page">PlayRank</h1>' +
        '<p class="lede">Venues &amp; communities running PlayRank near you. Pick a region to see schedules and book.</p>' +
        '<div class="rp-filter"><label class="rp-flabel">Region</label>' +
          '<div class="rp-select"><select id="rp-region">' + opts + '</select></div></div>' +
        '<div id="rp-list" style="margin-top:12px"></div>' +
        '</div>';
      renderRpList();
      var sel = d.getElementById("rp-region");
      if (sel) sel.onchange = function () { _rpRegion = sel.value; renderRpList(); };
    } catch (e) {
      viewEl().innerHTML = errorBox("Couldn't load PlayRank venues.", renderMain);
    }
  }

  /* ---------- VENUE PAGE (schedule · booking · weekly/monthly winners) ---------- */
  function vAvatar(p, cls) {
    var nm = (p.display || p.name || "?");
    return '<span class="vp-av ' + (cls || "") + '">' + (p.photo
      ? '<img src="' + esc(p.photo) + '" alt="" referrerpolicy="no-referrer" onerror="this.parentNode.textContent=\'' + esc(initials(nm)) + '\'"/>'
      : esc(initials(nm))) + '</span>';
  }
  function vChip(p, waiting) {
    return '<span class="vp-chip' + (waiting ? " wait" : "") + '">' + vAvatar(p) + esc((p.display || p.name || "").split(" ")[0]) + '</span>';
  }
  function vRosterRow(label, arr, waiting) {
    if (!arr || !arr.length) return "";
    var show = arr.slice(0, 5), more = arr.length - show.length;
    return '<div class="vp-rlabel' + (waiting ? " w" : "") + '">' + label + ' <span class="n">· ' + arr.length + '</span></div>' +
      '<div class="vp-people">' + show.map(function (p) { return vChip(p, waiting); }).join("") +
      (more > 0 ? '<span class="vp-more">+' + more + '</span>' : "") + '</div>';
  }
  function vFacts(s) {
    var chips = "";
    // courts + hours → "2c2h"
    var hrs = "";
    try { var st = (String(s.startTime).match(/(\d{1,2}):(\d{2})/)), et = (String(s.endTime).match(/(\d{1,2}):(\d{2})/)); if (st && et) { var h = (+et[1] * 60 + +et[2]) - (+st[1] * 60 + +st[2]); if (h > 0) hrs = Math.round(h / 60) + "h"; } } catch (e) {}
    if (s.courts) chips += '<span class="vp-fact">🎾 ' + s.courts + 'c' + hrs + '</span>';
    if (s.pricePerPlayer) chips += '<span class="vp-fact">' + rp(s.pricePerPlayer) + '</span>';
    if (s.level) chips += '<span class="vp-fact lvl">🏅 ' + esc(s.level) + '</span>';
    if (s.gender) { var g = String(s.gender).toUpperCase(); var cl = (g.charAt(0) === "W" || g.charAt(0) === "F") ? "women" : (g.charAt(0) === "M" ? "men" : ""); chips += '<span class="vp-fact ' + cl + '">' + esc(s.gender) + '</span>'; }
    return chips;
  }
  function vWaSession(s) {
    var v = (S.venue && S.venue.venue) || {}, slug = S.venueSlug || "";
    // Short title: 2C2H12P Men Lower Bronze @Court 2 feb start jam 18:00
    var hrs = 2;
    try { var st = String(s.startTime).match(/(\d{1,2}):(\d{2})/), et = String(s.endTime).match(/(\d{1,2}):(\d{2})/); if (st && et) { var m = (+et[1] * 60 + +et[2]) - (+st[1] * 60 + +st[2]); if (m > 0) hrs = Math.round(m / 60); } } catch (e) {}
    var start = ""; try { start = (String(s.startTime).match(/\d{1,2}:\d{2}/) || [""])[0]; } catch (e) {}
    var day = ""; try { day = new Date(String(s.date).slice(0, 10) + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" }).toLowerCase(); } catch (e) { day = String(s.date || "").slice(0, 10); }
    var head = (s.courts || 0) + "C" + hrs + "H" + (s.capacity || 0) + "P";
    var mid = [s.gender, s.level].filter(Boolean).join(" ");
    var where = (s.courtName || v.name || "");
    // "2C2H12P Men Lower Bronze @Court, 2 feb start jam 18:00"
    var left = [head, mid, where ? "@" + where : ""].filter(Boolean).join(" ");
    var right = [day, start ? "start jam " + start : ""].filter(Boolean).join(" ");
    var title = [left, right].filter(Boolean).join(", ");
    var lines = [title];
    if (s.prizePool) lines.push("Prize: " + s.prizePool);
    if (s.freebies) lines.push("Freebies: " + s.freebies);
    lines.push("https://trekkr.online/app?venue=" + slug);
    return "https://wa.me/?text=" + encodeURIComponent(lines.filter(Boolean).join("\n"));
  }
  function vWaVenue() {
    var v = (S.venue && S.venue.venue) || {}, slug = S.venueSlug || "";
    var txt = "🎾 PlayRank di " + (v.name || "") + "\nLihat jadwal & booking: https://trekkr.online/app?venue=" + slug;
    return "https://wa.me/?text=" + encodeURIComponent(txt);
  }
  function vSessionCard(s) {
    var full = s.spotsLeft <= 0;
    var cta;
    if (s.myStatus === "CONFIRMED") cta = '<button class="vp-b ok" disabled>✓ Confirmed — you\'re in</button>';
    else if (s.myStatus === "WAITING") cta = '<button class="vp-b wait" data-cancel="' + esc(s.myBookingId) + '">Waiting for approval <span class="x">· cancel</span></button>';
    else if (s.myStatus === "PENDING_VERIFY") cta = '<button class="vp-b wait" data-cancel="' + esc(s.myBookingId) + '">Pending verification <span class="x">· cancel</span></button>';
    else {
      var label = full ? "Join waitlist" : "Book";
      cta = '<button class="vp-b book" data-book="' + esc(s.id) + '">' + label + '</button>';
    }
    var day = "";
    try { day = new Date(String(s.date).slice(0, 10) + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); } catch (e) { day = String(s.date || "").slice(0, 10); }
    var time = [s.startTime, s.endTime].filter(Boolean).join(" – ");
    return '<div class="vp-ses">' +
      (s.gameName ? '<div class="vp-gname">' + esc(s.gameName) + '</div>' : '') +
      '<div class="vp-ses-top"><div><div class="vp-day">' + esc(day) + '</div><div class="vp-time">' + esc(time) + '</div></div>' +
      '<div class="vp-spots"><span class="vp-dot' + (full ? " full" : "") + '"></span>' + s.confirmedCount + '/' + (s.capacity || 0) + '<small>' + (full ? "full" : "spots") + '</small></div></div>' +
      ((s.courtName || s.address) ? '<div class="vp-court">📍 ' + (s.mapsUrl ? '<a href="' + esc(s.mapsUrl) + '" target="_blank" rel="noopener">' + esc(s.courtName || s.address) + '</a>' : esc(s.courtName || s.address)) + (s.courtName && s.address ? '<span class="vp-addr">' + esc(s.address) + '</span>' : '') + '</div>' : '') +
      '<div class="vp-facts">' + vFacts(s) + '</div>' +
      ((s.prizePool || s.freebies) ? '<div class="vp-perk">' + (s.prizePool ? '🏆 ' + esc(s.prizePool) : '') + (s.prizePool && s.freebies ? '<br>' : '') + (s.freebies ? '🎁 ' + esc(s.freebies) : '') + '</div>' : '') +
      ((s.joined && s.joined.length) || (s.waiting && s.waiting.length)
        ? '<div class="vp-roster">' + vRosterRow("Joined", s.joined, false) + vRosterRow("Waiting list", s.waiting, true) + '</div>'
        : '') +
      '<div class="vp-cta">' + cta + '</div>' +
      '<a class="vp-share" href="' + vWaSession(s) + '" target="_blank" rel="noopener">↗ Share to WhatsApp</a>' +
      '</div>';
  }
  function vWinnerRows(arr) {
    if (!arr || !arr.length) return '<div class="plain" style="text-align:center;color:var(--mu);font-size:13px;padding:16px">No results in this period yet.</div>';
    return arr.map(function (p, i) {
      return '<div class="vp-rk"><div class="vp-pos' + (i < 3 ? " top" : "") + '">' + (i + 1) + '</div>' + vAvatar(p, "sm") +
        '<div class="vp-rk-b"><div class="vp-rk-n">' + esc(p.display || p.name) + '</div><div class="vp-rk-s">' + p.w + 'W · ' + p.l + 'L · ' + (p.gd >= 0 ? "+" : "") + p.gd + ' games</div></div>' +
        '<div class="vp-rk-p">' + p.w + '<small>wins</small></div></div>';
    }).join("");
  }
  function renderVenueView(data) {
    var v = data.venue || {}, me = data.me || null;
    var tab = S.venueTab || "sched", g = S.venueGender || "men";
    var logo = v.logoUrl
      ? '<span class="vp-logo"><img src="' + esc(v.logoUrl) + '" alt="" referrerpolicy="no-referrer" onerror="this.parentNode.textContent=\'' + esc((v.name || "?").slice(0, 1).toUpperCase()) + '\'"/></span>'
      : '<span class="vp-logo">' + esc((v.name || "?").slice(0, 1).toUpperCase()) + '</span>';

    var pay = "";
    if (v.bankAccount || v.bankName || v.adminWa) {
      var waHref = "";
      if (v.adminWa) { var digits = String(v.adminWa).replace(/[^0-9]/g, ""); if (digits.charAt(0) === "0") digits = "62" + digits.slice(1); waHref = "https://wa.me/" + digits + "?text=" + encodeURIComponent("Halo admin " + (v.name || "") + ", ini bukti pembayaran untuk sesi PlayRank saya."); }
      pay = '<div class="vp-pay">' +
        ((v.bankName || v.bankAccount) ? '<div class="vp-pay-top"><div><div class="vp-pay-l">Transfer to · bank account</div>' +
          (v.bankName ? '<div class="vp-bank">' + esc(v.bankName) + '</div>' : "") +
          (v.bankAccount ? '<div class="vp-num">' + esc(v.bankAccount) + '</div>' : "") +
          (v.bankHolder ? '<div class="vp-holder">a.n. ' + esc(v.bankHolder) + '</div>' : "") +
          '</div>' + (v.bankAccount ? '<button class="vp-copy" data-copy="' + esc(v.bankAccount) + '">Copy</button>' : "") + '</div>' : "") +
        (waHref ? '<a class="vp-wa" href="' + esc(waHref) + '" target="_blank" rel="noopener">WhatsApp admin · kirim bukti bayar</a>' : "") +
        '<div class="vp-pay-note">After booking, transfer the fee and send your payment proof to the venue admin on WhatsApp. The admin confirms your spot once payment is verified.</div>' +
        '</div>';
    }

    var body;
    if (tab === "sched") {
      body = data.sessions && data.sessions.length
        ? data.sessions.map(vSessionCard).join("")
        : '<div class="plain" style="text-align:center;color:var(--mu);padding:22px">No upcoming sessions scheduled yet.</div>';
    } else {
      var board = (data.winners && data.winners[tab === "week" ? "week" : "month"]) || { men: [], women: [] };
      body = '<div class="vp-gseg"><button class="' + (g === "men" ? "on" : "") + '" data-g="men">♂ Men</button><button class="' + (g === "women" ? "on" : "") + '" data-g="women">♀ Women</button></div>' +
        vWinnerRows(g === "men" ? board.men : board.women) +
        '<div class="vp-note">Ranked by wins at this venue' + (tab === "week" ? " this week" : " this month") + ', then game difference.</div>';
    }

    viewEl().innerHTML = '<div class="screen">' +
      '<button class="link" id="vback" style="padding-left:0">‹ PlayRank</button>' +
      '<div class="vp-head">' + logo + '<div style="min-width:0;flex:1"><div class="vp-name">' + esc(v.name || "Venue") + (v.featured ? ' <span class="vp-star">★</span>' : "") + '</div>' +
      (v.location ? '<div class="vp-meta">' + esc(v.location) + (v.region ? " · " + esc(v.region) : "") + '</div>' : "") + '</div>' +
      '<a class="vp-hshare" href="' + vWaVenue() + '" target="_blank" rel="noopener" title="Share to WhatsApp">↗ Share</a></div>' +
      pay +
      '<div class="vp-sec">PlayRank Schedule</div>' +
      '<div class="vp-seg">' +
        '<button class="' + (tab === "sched" ? "on" : "") + '" data-t="sched">Schedule</button>' +
        '<button class="' + (tab === "week" ? "on" : "") + '" data-t="week">Weekly winner</button>' +
        '<button class="' + (tab === "month" ? "on" : "") + '" data-t="month">Monthly winner</button>' +
      '</div>' +
      '<div id="vp-body">' + body + '</div>' +
      '</div>';

    d.getElementById("vback").onclick = function () { S.view = "main"; refreshTabbar(); renderView(); w.scrollTo(0, 0); };
    Array.prototype.forEach.call(d.querySelectorAll(".vp-seg button"), function (b) { b.onclick = function () { S.venueTab = b.getAttribute("data-t"); renderVenueView(data); }; });
    Array.prototype.forEach.call(d.querySelectorAll(".vp-gseg button"), function (b) { b.onclick = function () { S.venueGender = b.getAttribute("data-g"); renderVenueView(data); }; });
    Array.prototype.forEach.call(d.querySelectorAll(".vp-copy"), function (b) { b.onclick = function () { try { navigator.clipboard.writeText(b.getAttribute("data-copy")); } catch (e) {} var t = b.textContent; b.textContent = "Copied ✓"; setTimeout(function () { b.textContent = t; }, 1400); }; });
    Array.prototype.forEach.call(d.querySelectorAll("[data-book]"), function (b) { b.onclick = function () { venueBook(b.getAttribute("data-book")); }; });
    Array.prototype.forEach.call(d.querySelectorAll("[data-cancel]"), function (b) { b.onclick = function () { venueCancel(b.getAttribute("data-cancel")); }; });
  }
  async function venueBook(sessionId) {
    if (!S.session) { toast("Sign in to book a session"); S.view = "login"; render(); return; }
    try {
      var r = await API.bookSession(sessionId, S.token);
      if (r.verifyNeeded) toast("Verify your profile to join — booking held");
      else if (r.already) toast("You're already on this session");
      else toast("You're on the waiting list — send payment proof to the admin");
      renderVenue();
    } catch (e) { toast(e.message || "Couldn't book"); }
  }
  async function venueCancel(bookingId) {
    try { await API.cancelBooking(bookingId, S.token); toast("Booking cancelled"); renderVenue(); }
    catch (e) { toast(e.message || "Couldn't cancel"); }
  }
  async function renderVenue() {
    viewEl().innerHTML = '<div class="screen"><button class="link" id="vback0" style="padding-left:0">‹ PlayRank</button><div class="center" style="min-height:40vh"><div class="spinner"></div></div></div>';
    var back = d.getElementById("vback0"); if (back) back.onclick = function () { S.view = "main"; refreshTabbar(); renderView(); };
    try {
      await ensureMe();
      var data = await API.getVenuePage(S.venueSlug, S.token);
      renderVenueView(data);
    } catch (e) {
      viewEl().innerHTML = errorBox("Couldn't load this venue.", renderVenue);
    }
  }

  /* ---------- PROFILE ---------- */
  async function renderProfil() {
    viewEl().innerHTML = '<div class="screen"><div class="center" style="min-height:30vh"><div class="spinner"></div></div></div>';
    try {
      var me = await ensureMe();
      var name = (me.player && (me.player.displayName || me.player.name)) || "—";
      viewEl().innerHTML = '<div class="screen">' +
        '<h1 class="page">Profile</h1>' +
        '<div class="plain"><h3>' + esc(name) + '</h3><p>' + esc(me.email || "") + '</p></div>' +
        '<button class="plain" id="edit" style="width:100%;text-align:left;border:1px solid var(--line)"><h3>✏️ Edit profile</h3><p>Display name, photo, IG, region &amp; password.</p></button>' +
        '<button class="plain" id="howto" style="width:100%;text-align:left;border:1px solid var(--line)"><h3>🧭 How to get ranked</h3><p>ELO, tiers &amp; how to climb.</p></button>' +
        '<div class="plain" style="display:flex;align-items:center;justify-content:space-between;gap:12px"><div><h3>Appearance</h3><p>Toggle dark / light mode.</p></div>' + themeBtnHTML("pf-theme") + '</div>' +
        '<button class="btn ghost" id="logout" style="margin-top:16px">Sign out</button>' +
        '</div>';
      wireThemeBtn("pf-theme");
      d.getElementById("logout").onclick = function () { sb.auth.signOut(); };
      d.getElementById("edit").onclick = function () { S.view = "edit"; refreshTabbar(); renderView(); w.scrollTo(0, 0); };
      d.getElementById("howto").onclick = function () { S.prev = "profil"; S.view = "ranked-info"; refreshTabbar(); renderView(); w.scrollTo(0, 0); };
    } catch (e) { viewEl().innerHTML = errorBox("Couldn't load your profile.", renderProfil); }
  }

  /* ---------- EDIT PROFILE ---------- */
  function resizePhoto(file) {
    return new Promise(function (res, rej) {
      if (!/^image\//.test(file.type)) return rej(new Error("Not an image"));
      var r = new FileReader();
      r.onload = function () {
        var im = new Image();
        im.onload = function () {
          var M = 512, s = Math.min(1, M / Math.max(im.width, im.height));
          var w2 = Math.round(im.width * s), h2 = Math.round(im.height * s);
          var cv = d.createElement("canvas"); cv.width = w2; cv.height = h2;
          cv.getContext("2d").drawImage(im, 0, 0, w2, h2);
          res(cv.toDataURL("image/jpeg", 0.85));
        };
        im.onerror = rej; im.src = r.result;
      };
      r.onerror = rej; r.readAsDataURL(file);
    });
  }
  async function renderEditProfile() {
    viewEl().innerHTML = '<div class="screen"><button class="link" id="back" style="padding-left:0">‹ Back</button><div class="center" style="min-height:30vh"><div class="spinner"></div></div></div>';
    d.getElementById("back").onclick = function () { S.view = "profil"; refreshTabbar(); renderView(); };
    var newPhoto = null;
    try {
      var me = await ensureMe();
      var p = me.player || {};
      if (!p.name) return renderProfil();
      var curPhoto = p.photo_url || p.photoUrl || "";
      var gM = (String(p.gender || "M").toUpperCase() === "F") ? "" : "selected";
      var gF = (String(p.gender || "M").toUpperCase() === "F") ? "selected" : "";
      var pending = (me && me.pendingName) ? String(me.pendingName) : "";
      var aliasVal = (p.displayName && normName(p.displayName) !== normName(p.name)) ? p.displayName : "";
      viewEl().innerHTML = '<div class="screen">' +
        '<button class="link" id="back" style="padding-left:0">‹ Back</button>' +
        '<h1 class="page" style="margin-top:4px">Edit profile</h1>' +
        '<div class="field"><label class="label">Photo</label><div style="display:flex;align-items:center;gap:14px">' +
          '<div class="ava" id="pv" style="width:62px;height:62px;border-radius:14px">' + (curPhoto ? '<img src="' + esc(curPhoto) + '" alt=""/>' : esc(initials(aliasVal || p.name))) + '</div>' +
          '<label class="btn ghost" style="width:auto;padding:10px 14px;margin:0">Upload<input type="file" id="photo" accept="image/*" style="display:none"></label></div></div>' +

        '<div class="sec" style="margin-top:24px">Full name' + (pending ? '<span class="pendtag">Pending review</span>' : '') + '</div>' +
        '<div class="field"><input class="input" id="fname" value="' + esc(p.name) + '"' + (pending ? ' disabled' : '') + '/></div>' +
        '<div class="fhint">Your full name is your unique Trekkr identity — every match and ELO point is recorded to it. Editing it needs a quick admin review before it takes effect.</div>' +
        (pending
          ? '<div class="msg ok" style="margin-top:10px">Name change pending review — you asked to change it to “' + esc(pending) + '”. Your current name stays until an admin approves.</div>'
          : '<div class="msg err hidden" id="nerr"></div><button class="btn ghost" id="savename" style="margin-top:10px">Request name change</button>') +

        '<div class="sec" style="margin-top:26px">Public profile</div>' +
        '<div class="field"><label class="label">Alias (nickname)</label><input class="input" id="dname" placeholder="e.g. your first name" value="' + esc(aliasVal) + '"/></div>' +
        '<div class="fhint">This is the name shown on the public leaderboard and your passport. Leave it blank to use your first name. Change it anytime — no review needed.</div>' +
        '<div class="field"><label class="label">Instagram</label><input class="input" id="ig" placeholder="username" value="' + esc(String(p.ig || "").replace(/^@+/, "")) + '"/></div>' +
        '<div class="field"><label class="label">Region / City</label><input class="input" id="region" placeholder="e.g. Jakarta" value="' + esc(p.region || "") + '"/></div>' +
        '<div class="field"><label class="label">Gender</label><select class="input" id="gender"><option value="M" ' + gM + '>Male</option><option value="F" ' + gF + '>Female</option></select></div>' +
        '<div class="msg err hidden" id="perr"></div>' +
        '<button class="btn" id="save">Save changes</button>' +
        '<div class="sec" style="margin-top:26px">Change password</div>' +
        '<div class="field"><label class="label">New password</label><input class="input" id="np" type="password" placeholder="Min 6 characters" autocomplete="new-password"/></div>' +
        '<div class="field"><label class="label">Confirm password</label><input class="input" id="np2" type="password" autocomplete="new-password"/></div>' +
        '<div class="msg err hidden" id="pwerr"></div>' +
        '<button class="btn ghost" id="savepw">Update password</button>' +
        '</div>';
      d.getElementById("back").onclick = function () { S.view = "profil"; refreshTabbar(); renderView(); };
      d.getElementById("photo").addEventListener("change", async function (e) {
        var f = e.target.files && e.target.files[0]; if (!f) return;
        try { newPhoto = await resizePhoto(f); d.getElementById("pv").innerHTML = '<img src="' + newPhoto + '" alt=""/>'; }
        catch (err) { toast("Please pick an image file"); }
        e.target.value = "";
      });
      var saveBtn = d.getElementById("save");
      saveBtn.onclick = async function () {
        var err = d.getElementById("perr"); err.classList.add("hidden");
        var updates = {
          display_name: (d.getElementById("dname").value || "").trim(),
          ig: (d.getElementById("ig").value || "").trim().replace(/^@+/, ""),
          region: (d.getElementById("region").value || "").trim(),
          gender: d.getElementById("gender").value || "M",
        };
        if (newPhoto) updates.photo = newPhoto;
        saveBtn.disabled = true; saveBtn.textContent = "Saving…";
        try {
          await API.updateProfile(S.token, updates);
          S.me = null; await ensureMe();
          toast("Profile saved ✓");
          S.view = "profil"; refreshTabbar(); renderView();
        } catch (e2) {
          err.textContent = e2.message || "Couldn't save."; err.classList.remove("hidden");
          saveBtn.disabled = false; saveBtn.textContent = "Save changes";
        }
      };
      var saveName = d.getElementById("savename");
      if (saveName) saveName.onclick = async function () {
        var ne = d.getElementById("nerr"); ne.classList.add("hidden");
        var nn = (d.getElementById("fname").value || "").trim();
        if (nn.length < 2) { ne.textContent = "Please enter your full name."; ne.classList.remove("hidden"); return; }
        if (normName(nn) === normName(p.name)) { ne.textContent = "That's already your name."; ne.classList.remove("hidden"); return; }
        saveName.disabled = true; saveName.textContent = "Sending…";
        try {
          await API.requestNameChange(S.token, nn);
          S.me = null; await ensureMe();
          toast("Sent for review ✓");
          renderEditProfile();
        } catch (e2) {
          ne.textContent = e2.message || "Couldn't send the request."; ne.classList.remove("hidden");
          saveName.disabled = false; saveName.textContent = "Request name change";
        }
      };
      var savePw = d.getElementById("savepw");
      savePw.onclick = async function () {
        var e1 = d.getElementById("pwerr"); e1.classList.add("hidden");
        var np = d.getElementById("np").value || "", np2 = d.getElementById("np2").value || "";
        if (np.length < 6) { e1.textContent = "Password must be at least 6 characters."; e1.classList.remove("hidden"); return; }
        if (np !== np2) { e1.textContent = "Passwords don't match."; e1.classList.remove("hidden"); return; }
        savePw.disabled = true; savePw.textContent = "Updating…";
        try {
          await API.changePassword(S.token, np);
          d.getElementById("np").value = ""; d.getElementById("np2").value = "";
          toast("Password updated ✓");
        } catch (e2) { e1.textContent = e2.message || "Couldn't update password."; e1.classList.remove("hidden"); }
        savePw.disabled = false; savePw.textContent = "Update password";
      };
    } catch (e) {
      viewEl().innerHTML = errorBox("Couldn't load the editor.", function () { renderEditProfile(); });
    }
  }

  /* ---------- HOW TO GET RANKED (education) ---------- */
  async function renderRankedInfo() {
    function row(a, b2) { return '<tr><td>' + a + '</td><td class="r">' + b2 + '</td></tr>'; }
    viewEl().innerHTML = '<div class="screen">' +
      '<button class="link" id="back" style="padding-left:0">‹ Back</button>' +
      '<h1 class="page" style="margin-top:4px">How to get ranked</h1>' +
      '<div class="plain"><h3>3 steps</h3><p>1 · Register or claim your profile.<br>2 · Play at a PlayRank session / partner venue — the host records results and your ELO is computed automatically.<br>3 · After 16+ matches (calibration done), your official rating &amp; Liga division appear.</p></div>' +
      '<div class="plain"><h3>What is ELO?</h3><p>A strength number that goes up/down each match based on your opponents and the score margin. Beating stronger opponents or winning big moves you up more. During calibration (your first 16 matches) it moves faster.</p></div>' +
      '<div class="plain"><h3>Skill ladder — ELO Tier</h3>' +
        '<table class="ttable"><tr><th>Tier</th><th class="r">ELO</th></tr>' +
        row("Beginner", "< 900") + row("Upper Beginner", "900–1199") + row("Lower Bronze", "1200–1499") +
        row("Bronze", "1500–1799") + row("Upper Bronze", "1800–2099") + row("Silver", "2100–2499") +
        row("Gold", "2500–2999") + row("Platinum", "≥ 3000") + '</table></div>' +
      '<div class="plain"><h3>Liga Trekkr divisions</h3>' +
        '<p>The league groups the ladder into divisions with <b>fixed</b> ELO bands. You only play people in your division; keep winning and you get <b>Promoted</b>.</p>' +
        '<table class="ttable" style="margin-top:10px"><tr><th>Division</th><th>ELO</th><th>Tiers</th></tr>' +
        '<tr><td style="font-weight:800">Division 1</td><td>&lt; 1200</td><td>Beginner – Upper Beginner</td></tr>' +
        '<tr><td style="font-weight:800">Division 2</td><td>1200–1799</td><td>Lower Bronze – Bronze</td></tr>' +
        '<tr><td style="font-weight:800">Division 3</td><td>1800–2499</td><td>Upper Bronze – Silver</td></tr>' +
        '<tr><td style="font-weight:800;color:var(--or)">Open</td><td>≥ 2500</td><td>Gold+ (coming soon)</td></tr>' +
        '</table></div>' +
      '</div>';
    d.getElementById("back").onclick = function () { S.view = S.prev || "passport"; refreshTabbar(); renderView(); w.scrollTo(0, 0); };
  }

  /* ---------- shared ---------- */
  function errorBox(msg, retry) {
    setTimeout(function () { var b = d.getElementById("retry"); if (b) b.onclick = retry; }, 0);
    return '<div class="screen"><div class="emptybig"><div class="em">⚠️</div><p>' + esc(msg) + '</p>' +
      '<button class="btn ghost" id="retry" style="max-width:200px;margin:14px auto 0">Try again</button></div></div>';
  }

  /* ---------- iOS install hint ---------- */
  function maybeIosHint() {
    if (!isIosSafari()) return;
    try { if (localStorage.getItem("trekkr_ioshint") === "off") return; } catch (e) {}
    var el = d.createElement("div");
    el.className = "ioshint";
    el.innerHTML = '<button class="x" aria-label="Close">×</button>' +
      '<h5>Install Trekkr on your iPhone</h5>' +
      '<p>Tap <b>Share</b> ⬆️ in Safari → <b>Add to Home Screen</b>. Free, no App Store.</p>';
    d.body.appendChild(el);
    el.querySelector(".x").onclick = function () { el.remove(); try { localStorage.setItem("trekkr_ioshint", "off"); } catch (e) {} };
  }

  boot();
})(window, document);
