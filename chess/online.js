/* ==========================================================================
   chess/online.js — sambungan room online (Supabase, tanpa library).
   - Semua data lewat fungsi SQL chess_* (supabase/migrations/23_… dan 24_…).
   - Realtime Broadcast hanya dipakai sebagai "colekan": isinya tidak dipercaya,
     penerima selalu mengambil keadaan resmi dari server. Kalau Realtime mati,
     permainan tetap jalan lewat polling.
   ========================================================================== */
(function (w) {
  "use strict";
  // Kunci anon Supabase memang publik (sama dengan trekkr-auth.js); datanya dijaga RLS + fungsi.
  const URL_ = "https://ftkbankqixnwssfrbqyc.supabase.co";
  const KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ0a2JhbmtxaXhud3NzZnJicXljIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODc3ODg0MDEsImV4cCI6MjEwMzM2NDQwMX0.RWVf6xehxQ9BPSK3ykDW8cikP9O5gvGRINwj9TAMaJQ";

  const wait = ms => new Promise(r => setTimeout(r, ms));

  /* Error punya .server = true bila server menjawab "tidak" (jangan dicoba ulang). */
  async function rpc(fn, args) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 9000);
    let res, data;
    try {
      res = await fetch(URL_ + "/rest/v1/rpc/" + fn, { method: "POST", signal: ctl.signal, headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
      data = await res.json();
    } catch (e) { throw new Error("Tidak bisa terhubung ke server. Cek internetmu, lalu coba lagi."); }
    finally { clearTimeout(timer); }
    if (res.ok) return data;
    const known = data && data.code === "P0001";
    const err = new Error(known ? data.message : "Server online sedang bermasalah. Coba lagi sebentar lagi.");
    err.server = res.status < 500 && res.status !== 429;
    throw err;
  }

  class Room {
    /* onState(keadaan) tiap ada kabar dari server; onLink(true|false) saat sambungan putus/pulih */
    constructor(code, token, onState, onLink) {
      Object.assign(this, { code, token, onState, onLink, live: true, chain: Promise.resolve(), busy: 0, status: "waiting", up: true, joined: false, retry: 3000 });
      this._vis = () => { if (!document.hidden) this.refresh(); };
      document.addEventListener("visibilitychange", this._vis);
      w.addEventListener("online", this._vis);
      this._socket(); this._poll();
    }
    stop() {
      this.live = false; clearTimeout(this.pollT); clearInterval(this.beat); clearTimeout(this.reT);
      document.removeEventListener("visibilitychange", this._vis); w.removeEventListener("online", this._vis);
      if (this.ws) this.ws.close();
    }

    // Permintaan diantre satu per satu supaya jawaban lama tidak menimpa yang baru.
    _run(fn, args) {
      this.busy++;
      const p = this.chain.then(() => rpc(fn, Object.assign({ p_code: this.code, p_token: this.token || null }, args)))
        .finally(() => { this.busy--; });
      this.chain = p.catch(() => {});
      return p.then(s => { this._link(true); this._deliver(s); return s; }, e => { if (!e.server) this._link(false); throw e; });
    }
    _deliver(s) { if (this.live) { this.status = s.status; this.onState(s); } }
    _link(up) { if (this.live && up !== this.up) { this.up = up; this.onLink(up); } }

    refresh() {
      if (!this.live) return;
      if (this.busy) { this.again = true; return; }
      this._run("chess_state").catch(e => { if (e.server && this.live) this.onLink(false, e); }).then(() => { if (this.again) { this.again = false; this.refresh(); } });
    }
    _poll() {
      clearTimeout(this.pollT);
      const ms = this.status === "playing" ? (this.joined ? 6000 : 1300) : (this.joined ? 7000 : 2200);
      this.pollT = setTimeout(() => { this.refresh(); this._poll(); }, ms);
    }

    // Kirim langkah; dicoba terus saat jaringan putus (server mengenali kiriman ulang).
    async move(ply, uci, end, battle) {
      for (let n = 0; this.live; n++) {
        try { const s = await this._run("chess_move", { p_ply: ply, p_uci: uci, p_end: end, p_battle: battle }); this._ping(); return s; }
        catch (e) { if (e.server) throw e; await wait(Math.min(5000, 700 * 2 ** n)); }
      }
    }
    async act(action) { const s = await this._run("chess_act", { p_action: action }); this._ping(); return s; }

    // ── Realtime Broadcast (protokol Phoenix) ───────────────────────────────
    _socket() {
      let ws, ref = 1;
      const topic = "realtime:chibi-chess-" + this.code;
      const again = () => {
        clearInterval(this.beat); this.joined = false;
        if (this.live) { clearTimeout(this.reT); this.reT = setTimeout(() => this._socket(), this.retry); this.retry = Math.min(60000, this.retry * 2); }
      };
      try { ws = this.ws = new WebSocket(URL_.replace("https", "wss") + "/realtime/v1/websocket?apikey=" + KEY + "&vsn=1.0.0"); }
      catch (e) { return again(); }
      const send = (t, event, payload) => { if (ws.readyState === 1) ws.send(JSON.stringify({ topic: t, event, payload, ref: String(ref++), join_ref: "1" })); };
      this._ping = () => send(topic, "broadcast", { type: "broadcast", event: "sync", payload: {} });
      ws.onopen = () => {
        send(topic, "phx_join", { config: { broadcast: { self: false, ack: false }, presence: { key: "" }, postgres_changes: [], private: false } });
        this.beat = setInterval(() => send("phoenix", "heartbeat", {}), 25000);
      };
      ws.onmessage = e => {
        let m; try { m = JSON.parse(e.data); } catch (x) { return; }
        if (m.topic !== topic) return;
        if (m.event === "phx_reply" && !this.joined) {
          if (m.payload && m.payload.status === "ok") { this.joined = true; this.retry = 3000; this._ping(); this.refresh(); } else ws.close();
        } else if (m.event === "broadcast") this.refresh();
        else if (m.event === "phx_error" || m.event === "phx_close") ws.close();
      };
      ws.onclose = again;
    }
    _ping() {}
  }

  w.ChessNet = {
    Room, rpc,
    // player = token akun (rank.js); kosong untuk tamu
    create: (name, base, inc, side, invited, player) => rpc("chess_create", { p_name: name, p_base: base, p_inc: inc, p_side: side, p_invited: invited || null, p_player: player || null }),
    join: (code, name, player) => rpc("chess_join", { p_code: code, p_name: name, p_player: player || null }),
    // Dipakai saat membuka tautan undangan: sinyal HP yang putus sesaat dicoba sekali lagi.
    peek: (code, token) => {
      const get = () => rpc("chess_state", { p_code: code, p_token: token || null });
      return get().catch(e => { if (e.server) throw e; return wait(1200).then(get); });
    },
    invites: id => rpc("chess_invites", { p_id: id }),
  };
})(window);
