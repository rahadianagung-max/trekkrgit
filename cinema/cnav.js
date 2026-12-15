/* Cinema Trekkr — bilah navigasi bersama untuk halaman turunan
   (/prediksi, /prediksi/<pasar>, /prediksi/admin, /cinema/simulasi, mockup).
   Pakai: <div id="c-nav" data-back="/prediksi"></div> + <script src="/cinema/cnav.js" defer></script>
   data-back = tujuan "← Kembali" jika pengunjung datang langsung (bukan dari halaman Trekkr). */
(function (d, w) {
  "use strict";
  var el = d.getElementById("c-nav");
  if (!el) return;
  var path = w.location.pathname.replace(/\/index\.html$/, "/");
  var back = el.getAttribute("data-back") || "/cinema";
  var LINKS = [
    ["Beranda", "/cinema", function (p) { return p === "/cinema" || p === "/cinema/"; }],
    ["Prediksi", "/prediksi", function (p) { return /^\/prediksi(\/|$)/.test(p); }],
    ["Fantasy Investor", "/cinema/investor", function (p) { return /^\/cinema\/investor/.test(p) || /slate\.html$/.test(p); }],
    ["Simulasi", "/cinema/simulasi/", function (p) { return /^\/cinema\/simulasi/.test(p); }],
    ["Data", "/cinema#pasar", function () { return false; }],
  ];
  var css = ".cnav{background:#090D14;color:#fff;font:600 14px/1.2 'Plus Jakarta Sans',Archivo,system-ui,sans-serif;position:relative;z-index:30}" +
    ".cnav-in{max-width:1280px;margin:0 auto;padding:0 16px;display:flex;align-items:center;gap:6px;min-height:52px;overflow-x:auto;scrollbar-width:none}" +
    ".cnav-in::-webkit-scrollbar{display:none}" +
    ".cnav button{flex:none;display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 12px 0 10px;border:2px solid #fff;background:transparent;color:#fff;font:inherit;font-weight:800;cursor:pointer}" +
    ".cnav button:hover{background:#fff;color:#090D14}" +
    ".cnav .cnav-brand{flex:none;font-weight:800;letter-spacing:.02em;margin:0 10px 0 8px;color:#fff;text-decoration:none;white-space:nowrap}" +
    ".cnav .cnav-brand b{color:#FF5900}" +
    ".cnav a.lk{flex:none;color:#CBD5E1;text-decoration:none;padding:16px 10px;white-space:nowrap;border-bottom:3px solid transparent}" +
    ".cnav a.lk:hover{color:#fff}.cnav a.lk[aria-current=page]{color:#fff;border-bottom-color:#FF5900}" +
    ".cnav button:focus-visible,.cnav a:focus-visible{outline:3px solid #FF5900;outline-offset:2px}" +
    "@media(max-width:600px){.cnav .cnav-brand{display:none}.cnav a.lk{padding:16px 8px}}";
  var st = d.createElement("style"); st.textContent = css; d.head.appendChild(st);

  el.className = "cnav";
  el.setAttribute("role", "navigation");
  el.setAttribute("aria-label", "Cinema Trekkr");
  el.innerHTML = '<div class="cnav-in"><button type="button" id="cnavBack" aria-label="Kembali ke halaman sebelumnya">← Kembali</button>' +
    '<a class="cnav-brand" href="/cinema">Cinema<b>//</b>Trekkr</a>' +
    LINKS.map(function (l) { return '<a class="lk" href="' + l[1] + '"' + (l[2](path) ? ' aria-current="page"' : "") + ">" + l[0] + "</a>"; }).join("") +
    "</div>";

  d.getElementById("cnavBack").onclick = function () {
    var ref = d.referrer, same = false;
    try { same = !!ref && new URL(ref).origin === w.location.origin && ref !== w.location.href; } catch (e) {}
    if (same && w.history.length > 1) w.history.back();
    else w.location.href = back;
  };
})(document, window);
