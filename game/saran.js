// ---------- pemasukan fasilitas: x.m juta per jam main tiap court, x.b(g) juta per bulan
const FASU=UPS.filter(u=>u.m||u.b);
const fasSesi=g=>FASU.reduce((s,u)=>s+(g.up[u.k]&&u.m||0),0),fasBulan=g=>FASU.filter(u=>g.up[u.k]&&u.b&&u.b(g)>.01).map(u=>[u.k,u.b(g)]),jmlFas=g=>fasBulan(g).reduce((s,x)=>s+x[1],0);
const catatFas=(L,k,v)=>{L.fas+=v;L.fasK[k]=(L.fasK[k]||0)+v};
const jamSebulan=g=>g.courts*((g.jam8===1?20:g.jam8===2?21:LOC[g.loc].tutup)-6)/2;
// perkiraan sebulan pada okupansi o
const kiraFas=(u,g,o)=>(u.m||0)*o*jamSebulan(g)+(u.b?u.b(g):0);
function infoFas(u,g,o){if(!u.m&&!u.b)return'';const punya=g.up[u.k]&&g.fasL&&g.fasL[u.k]!==undefined,v=punya?g.fasL[u.k]:kiraFas(u,g,o),laba=v-u.g;
 return`<span class="fi">${punya?`Bulan lalu masuk ${rp(v)}`:`Perkiraan masuk ${rp(Math.round(v))}/bln`}, gaji ${rp(u.g)}.${punya?'':laba>.5?` Balik modal ±${Math.ceil(u.c/laba)} bulan.`:' Belum menutup gajinya, ramaikan court dulu.'}</span>`}
// ---------- pinjaman kedua: khusus setelah pinjaman awal kembali 25%
const P2={syarat:25,bunga:.0125,tenor:36,pilih:[250,500,750]};
const cicil2=x=>x/P2.tenor+x*P2.bunga,bank2Bln=g=>g.bank2>0?Math.min(g.bank2,g.bank2P)+g.bank2*P2.bunga:0;
const pctAwal=()=>{const L=daftarUtang().filter(x=>x.awalan),a=L.reduce((s,x)=>s+x.awal,0);return a?L.reduce((s,x)=>s+x.kembali,0)/a*100:100};
const syarat2=()=>{const p=pctAwal();return[[`Pinjaman awal kembali ${P2.syarat}% (sekarang ${Math.floor(p)}%)`,p>=P2.syarat,'Berjalan sendiri lewat cicilan. Bayar bank lebih awal kalau mau cepat.'],[`Untung 2 bulan berturut-turut (sekarang ${G.untung||0})`,(G.untung||0)>=2,'Ikuti saran di laporan tiap akhir bulan.'],[`Laba bulan lalu minimal ${rp(2*cicil2(P2.pilih[0]))}`,G.netL>=2*cicil2(P2.pilih[0]),'Bank mau cicilannya paling banyak separuh labamu.']]};
const maks2=()=>!(G.bank2>0)&&syarat2().every(x=>x[1])?P2.pilih.filter(x=>cicil2(x)*2<=G.netL).pop()||0:0;
let yakin2=0;
function ambil2(x){if(mode!=='shop'||x>maks2())return;if(yakin2!==x){yakin2=x;return bukaUtang(1)}yakin2=0;G.cash+=x;G.bank2=G.bank2A=x;G.bank2P=x/P2.tenor;G.bunga2=0;snd('seru');shop();bukaUtang(1)}
function bagian2(){if(G.bank2>0)return'';const m=maks2(),dekat=mode==='shop';
 return`<h3 style="margin-top:20px">Pinjaman kedua</h3>${m?`<p class="us">Bank percaya lagi. Kamu boleh pinjam sampai ${rp(m)} untuk ekspansi.</p><div class="p2">${P2.pilih.map(x=>`<button data-p2="${x}" ${x>m||!dekat?'disabled':''} class="${yakin2===x?'on':''}"><b>${yakin2===x?'Yakin? Ketuk lagi':'Pinjam '+rp(x)}</b><span>${x>m?`Butuh laba ${rp(2*cicil2(x))}/bln`:`Cicilan awal ${rp(cicil2(x))}/bln, ${P2.tenor} bulan`}</span></button>`).join('')}</div><p class="note">Bunga ${num(P2.bunga*100,2)}% per bulan, lebih mahal dari pinjaman awal. Kalau court belum ramai, uang ini cuma memperlambat boncos.${dekat?'':' Diambil di Kantor Juragan, setelah laporan.'}</p>`:`<div class="goal"><small>Bank mau meminjamkan lagi kalau:</small>${daftarSyarat(syarat2())}</div>`}`}
// ---------- saran tiap akhir bulan, dari angka bulan itu; p: seberapa mendesak
function kumpulSaran(b){const L=R.log,n=R.net,S=[],T=(p,t)=>S.push([p,t]),tp=biayaTetap(),ut=R.utang.reduce((s,x)=>s+x[1],0),masuk=R.ti||1,jam=jamSebulan(G),wajar=Math.round(fair()/10)*10,rugi=n<0,ps=R.costs.reduce((s,x)=>s+x[1],0);
 if(rugi&&G.cash<-n*4)T(100,`Kas tinggal cukup ±${Math.max(0,Math.floor(G.cash/-n))} bulan kalau rugi terus. Bulan depan pilih program murah saja dan tunda belanja.`);
 else if(G.cash<2*tp)T(60,`Sisakan kas minimal ${rp(2*tp)}, cukup untuk 2 bulan biaya. Sekarang baru ${rp(G.cash)}.`);
 if(L.prog&&L.prog>masuk*.22&&(rugi||L.prog>Math.max(0,n)))T(rugi?92:45,`Program makan ${rp(L.prog)}, atau ${Math.round(L.prog/masuk*100)}% pemasukan. Bulan depan ambil yang murah dulu.`);
 if(R.occ<R.be){const kr=(R.be-R.occ)*jam*2,s=b[1]<.35?(jalan('academy')?'Siang paling sepi, coba Promo jam sepi.':'Siang paling sepi. Promo jam sepi atau Padel academy bisa mengisinya.'):b[3]<.5?'Malam masih longgar, coba Liga Mingguan Trekkr.':b[0]<.35?'Pagi masih kosong, coba Promo jam sepi.':'Undang komunitas untuk menambah pengunjung.';T(88,`Court terisi ${Math.round(R.occ*100)}%, padahal impas ${Math.round(R.be*100)}%. Kurang ±${Math.max(1,Math.round(kr))} jam main per hari. ${s}`)}
 if(G.price/fair()>1.15)T(85,`Tarif Rp${G.price} rb kemahalan untuk kepuasan sekarang. Yang wajar sekitar Rp${wajar} rb.`);
 else if(G.price/fair()<.88&&R.occ>.7)T(70,`Court sudah ramai tapi tarifmu di bawah wajar. Naik Rp10 rb bisa menambah ±${rp(L.sewa/G.price*9)} per bulan.`);
 if(ut>masuk*.35)T(rugi?72:40,`Cicilan makan ${Math.round(ut/masuk*100)}% pemasukan. ${G.bank>0&&G.cash>3*tp?'Kasmu lega, bayar sebagian utang bank supaya cicilan turun.':'Tahan utang baru dulu.'}`);
 const at=biayaAturan(G);if(at&&(rugi||at>masuk*.12))T(rugi?68:35,`Aturan main yang berbayar makan ${rp(at)} per bulan. Matikan yang paling sedikit disukai pemain.`);
 if(L.rusak>8&&!G.up.udin)T(50,`Perbaikan court habis ${rp(L.rusak)}. Mas Udin memotongnya jadi separuh.`);
 for(const u of FASU)if(G.up[u.k]&&(L.fasK[u.k]||0)<u.g)T(48,`${u.n} baru masuk ${rp(L.fasK[u.k]||0)}, gajinya ${rp(u.g)}. Butuh court yang lebih ramai.`);
 if(jalan('academy')&&L.kelas<PROG.academy.g&&G.murid>8)T(46,`Iuran academy ${rp(L.kelas)} belum menutup gaji coach ${rp(PROG.academy.g)}.`);
 for(const[t,v,c]of R.cab)if(v<0)T(66,`${t} rugi ${rp(-v)}. Coba kebijakan Hemat, atau ganti manajernya.`);
 if(L.tolak>1.2)T(64,G.courts<CFG.maxCourt?`Banyak yang pulang karena court penuh. ${G.cash-courtCost()>=2*tp?'Kasmu cukup, saatnya tambah court.':maks2()>=courtCost()/2?'Pinjaman kedua bisa bantu tambah court.':'Kumpulkan kas buat tambah court, atau naikkan tarif sedikit.'}`:'Banyak yang pulang karena penuh. Naikkan tarif sedikit demi sedikit.');
 if(G.babak===2&&G.kondisi<60)T(76,`Kondisi court tinggal ${Math.round(G.kondisi)}%. Renovasi ${rp(biayaReno())} di Kantor Juragan sebelum pemain kabur.`);
 if(G.babak===2&&!G.tanah&&G.sewaM-G.month<=1&&G.sewaM>=G.month)T(62,`Pemilik tanah sebentar lagi datang menaikkan sewa. Siapkan ${rp(Math.round(sewaG(G)*3))} kalau mau kontrak panjang yang naiknya kecil.`);
 if(G.babak===2&&!G.tanah&&G.cash-hargaTanah()>=2*tp)T(37,`Kasmu cukup untuk membeli tanah. Sewa ${rp(sewaG(G))} per bulan bisa hilang selamanya.`);
 if(R.share<.5)T(56,`Pesaing mengambil ${Math.round(100-R.share*100)}% pengunjung. Lawan lewat kepuasan dan fasilitas, bukan perang harga.`);
 if(L.setia<.85)T(52,`${Math.round(100-L.setia*100)}% member berhenti bulan ini. ${G.papan?'Liga Mingguan Trekkr bikin mereka betah.':'Trekkr Leaderboard dan Liga bikin mereka betah.'}`);
 if(rataPuas()<50)T(58,'Pemain mulai kesal, bulan depan bisa makin sepi. Ketuk deretan wajah saat main untuk melihat sebabnya.');
 if(G.fame<18)T(38,'Orang mulai lupa tempatmu. Undang komunitas atau bikin turnamen.');
 if(!rugi){const u=FASU.filter(u=>!G.up[u.k]&&G.cash-u.c>=2*tp).map(u=>[u,kiraFas(u,G,R.occ)-u.g]).filter(x=>x[1]>3).sort((a,b)=>a[0].c/a[1]-b[0].c/b[1])[0];if(u)T(36,`${u[0].n} bisa menambah ±${rp(Math.round(u[1]))} per bulan. Modalnya ${rp(u[0].c)}.`)}
 if(!S.length||(!rugi&&S.length<2))T(10,rugi?'Bulan ini dekat impas. Tambah sedikit pengunjung sudah cukup.':'Bulan ini sehat. Simpan sebagian laba, jangan langsung dihabiskan.');
 const st=G.cash<0||(rugi&&G.cash<-n*3)?['bahaya','Bahaya boncos']:rugi||G.cash<1.5*tp?['waspada',rugi?'Waspada, bulan ini tekor':'Waspada, kas tipis']:['aman','Aman'];
 return{st,kas:G.cash/Math.max(1,tp),t:S.sort((a,b)=>b[0]-a[0]).slice(0,3).map(x=>x[1])}}
// di layar Rencana bulan sudah berganti: "bulan ini" jadi "bulan lalu", "bulan depan" jadi "bulan ini"
const geserBulan=t=>t.replace(/(b)ulan (ini|depan)/gi,(_,b,x)=>b+'ulan '+(x==='ini'?'lalu':'ini'));
function kotakSaran(s,n=3,judul='Saran biar tidak boncos',geser=0){if(s&&s.t&&geser)s={st:s.st.map(geserBulan),t:s.t.map(geserBulan)};return!s||!s.t?'':`<div class="sr ${s.st[0]}"><h3><span>${judul}</span><b>${s.st[1]}</b></h3><ol>${s.t.slice(0,n).map(t=>`<li>${t}</li>`).join('')}</ol></div>`}
