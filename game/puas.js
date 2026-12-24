// ---------- kepuasan ala SimCity: empat kelompok pemain, selera berbeda, tiap keputusan ada yang suka dan ada yang tidak
// w: porsi peminat per lokasi, harga: seberapa sensitif terhadap tarif, f: tokoh yang mewakili
const GRUP={
 pemula:{n:'Pemula',w:{permukiman:.35,ruko:.25,strategis:.15},harga:75,f:['Anak Kos','Pasutri','Bocil Akademi'],mau:'murah, diajari, tidak diketawain'},
 kompetitif:{n:'Kompetitif',w:{permukiman:.2,ruko:.2,strategis:.25},harga:35,f:['Bapak Kompetitif','Mantan Tenis'],mau:'court bagus, liga, dan peringkat'},
 sosial:{n:'Sosial',w:{permukiman:.3,ruko:.25,strategis:.25},harga:55,f:['Geng Arisan','Selebgram'],mau:'tempat cantik, kopi, dan acara'},
 kantoran:{n:'Kantoran',w:{permukiman:.15,ruko:.3,strategis:.35},harga:25,f:['Anak SCBD','Founder Startup','Tim HRD'],mau:'gampang parkir, tanpa antre, main malam'}};
const GK=Object.keys(GRUP);
// urutan nilai: pemula, kompetitif, sosial, kantoran
const RASA={
 komunitas:[6,-4,13,-6],influ:[2,-9,11,-4],promo:[9,0,6,-2],regular:[-6,15,-3,5],papan:[-3,10,2,5],academy:[14,-4,0,-2],turnamen:[-8,16,4,-10],
 kafe:[3,0,10,6],toko:[3,5,0,1],gym:[0,8,0,4],fisio:[0,8,0,4],wc:[4,1,9,6],tunggu:[4,0,4,6],neon:[1,-3,7,0],udin:[2,3,1,2],prime:[-3,-6,-4,-8],atap:[4,6,4,7],
 handuk:[5,5,6,7],dp:[-6,3,-9,-3],pemula:[11,-5,1,-3],dj:[1,-7,11,-5]};
const NAMA={komunitas:'acara komunitas',influ:'influencer',promo:'promo siang',regular:'Liga Trekkr',papan:'Trekkr Leaderboard',academy:'academy',turnamen:'turnamen',kafe:'coffee shop',toko:'toko alat',gym:'gym',fisio:'fisioterapi',wc:'kamar mandi mewah',tunggu:'ruang tunggu',neon:'neon',udin:'Mas Udin sigap',prime:'harga jam prime',atap:'court beratap',handuk:'air + handuk gratis',dp:'DP hangus',pemula:'jam khusus pemula',dj:'musik DJ',tarif:'tarif',court:'jenis court',parkir:'parkir',antre:'antrean penuh',tutup:'tutup lebih awal',liar:'parkir liar',manja:'makin manja'};
// aturan main: bisa dinyalakan dan dimatikan tiap bulan
const ATURAN={
 handuk:{n:'Air + handuk gratis',b:g=>3*g.courts,d:'Semua senang. Handuknya hilang 14 per minggu.'},
 pemula:{n:'Jam khusus pemula',b:()=>0,d:'Sewa jam 11.00-15.00 turun 15%. Yang jago dilarang "cuma numpang pemanasan".'},
 dj:{n:'Musik DJ malam',b:()=>6,d:'Lagunya remix, volumenya nekat. Warga ikut dengar.'},
 dp:{n:'DP hangus kalau batal',b:()=>0,d:'Pemasukan sewa naik 5%. Alasan "ban bocor" tidak berlaku lagi.'}};
const biayaAturan=g=>Object.keys(ATURAN).reduce((s,k)=>s+(g.atur&&g.atur[k]?ATURAN[k].b(g):0),0);
const puasG=()=>G.puas||(G.puas=Object.fromEntries(GK.map(k=>[k,lim((G.rating-2)/.03,25,88)])));
const rataPuas=()=>{const p=puasG();return GK.reduce((s,k)=>s+GRUP[k].w[G.loc]*p[k],0)};
const sinkron=()=>{G.rating=lim(2+.03*rataPuas(),1,5)};
const semuaPuas=d=>{const p=puasG();for(const k of GK)p[k]=lim(p[k]+d,3,99);sinkron()};
// kelompok yang puas datang lebih sering, yang kecewa menghilang
const minatPuas=()=>{const p=puasG();return GK.reduce((s,k)=>s+GRUP[k].w[G.loc]*lim((p[k]/60)**1.35,.15,1.75),0)};
const bosanK=k=>k==='regular'||!PROG[k]||!PROG[k].w?1:Math.max(.35,1-.22*((G.bosan||{})[k]||0));
// semua alasan satu kelompok senang atau kesal, dengan bobotnya
function faktor(g){const i=GK.indexOf(g),L=[],add=(k,d)=>{if(Math.abs(d)>=1)L.push({k,d})},r=G.price/(fairOf(G)*(.8+G.rating/19)*(.7+.3*hypeOf(G.month)));
 add('tarif',lim((1-r)*GRUP[g].harga,-34,14));add('court',{lokal:[0,-17,-5,-7],tiongkok:[2,2,2,2],spanyol:[3,16,8,9]}[G.jenis][i]);
 add('parkir',[[4,2,6,6],[0,0,0,-1],[-7,-4,-8,-10]][G.parkir][i]);if(G.atap)add('atap',RASA.atap[i]);
 for(const u of UPS)if(G.up[u.k]&&RASA[u.k])add(u.k,RASA[u.k][i]);
 for(const k in ATURAN)if(G.atur&&G.atur[k])add(k,RASA[k][i]);
 const P={...(G.progB||{})};if(G.papan)P.papan=1;for(const k in P){const d=RASA[k][i];add(k,d>0?d*bosanK(k):d)}
 if(G.antre>.05)add('antre',-G.antre*[14,12,12,24][i]*(G.up.tunggu?.45:1));if(tutup()<=20||G.early>0)add('tutup',[-1,-8,-4,-13][i]);if(G.liar==='jatah'||(R&&R.van))add('liar',-5);for(const x of G.kenang||[])add('d_'+x.k,x.d[i]);add('usang',usangPuas(i));add('manja',-Math.min(9,(G.month-1)*.6));
 return L.sort((a,b)=>Math.abs(b.d)-Math.abs(a.d))}
// kesenangan yang ditumpuk makin tipis efeknya, kekesalan dihitung penuh
const targetPuas=g=>{let p=0,m=0;for(const x of faktor(g))x.d>0?p+=x.d:m+=x.d;return lim(54+50*(1-Math.exp(-p/50))+m,4,98)};
function puasMinggu(antre){G.antre=antre;const p=puasG();for(const k of GK)p[k]+=(targetPuas(k)-p[k])*.32;sinkron()}
// ---------- tampilan
const warnaP=h=>h<42?'#e3222b':h<62?'#ffc91f':'#2fbf78';
const wajah=(h,s=30)=>{const m=lim((h-50)/6,-6,6);return`<svg width="${s}" height="${s}" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="${warnaP(h)}" stroke="#14213d" stroke-width="2.6"/><circle cx="11" cy="13" r="2" fill="#14213d"/><circle cx="21" cy="13" r="2" fill="#14213d"/><path d="M9.500 ${21-m*.35}Q16 ${21+m} 22.500 ${21-m*.35}" fill="none" stroke="#14213d" stroke-width="2.600" stroke-linecap="round"/></svg>`};
const sukaTeks=k=>{const r=RASA[k];if(!r)return'';const p=GK.filter((g,i)=>r[i]>=4).map(g=>GRUP[g].n),m=GK.filter((g,i)=>r[i]<=-4).map(g=>GRUP[g].n);return`<span class="sk">${p.length===4?'<i class="ps">Semua suka</i>':p.length?`<i class="ps">Suka: ${p.join(', ')}</i>`:''}${m.length?`<i class="mn">Kesal: ${m.join(', ')}</i>`:''}</span>`};
const alasan=(g,n=2)=>{const L=faktor(g),t=x=>`<i class="${x.d>0?'ps':'mn'}">${x.d>0?'+':'-'} ${NAMA[x.k]}${x.d>0&&bosanK(x.k)<.7?' (mulai bosan)':''}</i>`;return[...L.filter(x=>x.d>0).slice(0,n),...L.filter(x=>x.d<0).slice(0,n)].map(t).join('')};
const daftarPuas=(n=2)=>{const p=puasG();return GK.map(g=>`<div class="gp">${wajah(p[g],38)}<div><b>${GRUP[g].n} <em>${Math.round(p[g])}%</em></b>${n>1?`<small>Maunya ${GRUP[g].mau}.</small>`:''}<span class="sk">${alasan(g,n)||'<i>Biasa saja.</i>'}</span></div></div>`).join('')};
function bukaPuas(){if(paused&&!beku)return;paused=true;const m=$('mbox');m.innerHTML=`<h2>Kata pemain</h2><p>Yang puas datang lebih sering dan mengajak teman. Yang kesal pindah ke sebelah.</p>${daftarPuas()}<button class="btn" id="bt" style="margin-top:14px">Kembali</button>`;$('modal').hidden=false;$('bt').onclick=()=>{$('modal').hidden=true;paused=false;last=0}}
let panelK='';function panelPuas(){const p=puasG(),k=GK.map(g=>Math.round(p[g]/3)).join();if(k===panelK)return;panelK=k;$('puas').innerHTML=GK.map(g=>wajah(p[g],28)).join('')}
const ringkasPuas=r=>{const p=puasG();return`<div class="rp">${GK.map(g=>{const a=Math.round(r[g]),d=a-Math.round(p[g]);return`<div>${wajah(a,32)}<b>${a}%<i class="${d<0?'mn':'ps'}">${d?(d>0?'+':'')+d:''}</i></b><small>${GRUP[g].n}</small></div>`}).join('')}</div>`};
// ---------- celetukan: alasan nyata di balik kepuasan, bukan kalimat acak
const KOMEN={
 tarif:['Tarifnya masuk akal, sisanya buat bakso.','Main sejam, puasanya tiga hari.'],court:['Kacanya bening, saya nabrak dua kali.','Kacanya goyang, saya ikut goyang.'],parkir:['Parkir gratis, akhirnya ada yang tulus.','Parkirnya lebih mahal dari es tehnya.'],
 kafe:['Kopinya enak, mainnya bonus.',''],wc:['Toiletnya lebih bagus dari kos saya.',''],tunggu:['Nunggunya adem, sampai lupa giliran.',''],gym:['Habis padel, angkat beban sekali, foto.',''],fisio:['Lutut saya dan fisionya sudah akrab.',''],toko:['Raket baru, alasan lama.',''],neon:['Neon-nya masuk semua foto saya.','Neon-nya silau pas smash.'],atap:['Hujan deras, tetap main. Mantap.',''],
 antre:['','Antre 40 menit, main 40 menit, pulang emosi.'],regular:['Liga Trekkr minggu depan, saya balas dendam.','Malam dipakai liga terus, kami kapan?'],papan:['Nama saya naik dua peringkat. Sudah saya cetak.','Peringkat saya kelihatan satu gerbang. Malu.'],
 academy:['Coach-nya sabar, padahal saya lawan tembok pun kalah.','Court siang penuh anak kecil. Mereka menang pula.'],turnamen:['Turnamennya gila. Saya kalah, tapi gila.','Seminggu nggak bisa booking gara-gara turnamen.'],komunitas:['Komunitasnya seru, namanya tidak ada yang hafal.','Komunitas datang, playlist-nya ikut datang.'],
 influ:['Saya masuk story orang terkenal, bagian siku.','Mau servis, disuruh minggir. Lagi syuting.'],promo:['Promo siang! Bos, saya ke dokter gigi.','Promonya cuma siang. Kami kerja siang.'],prime:['','Jam pulang kantor malah dimahalin.'],handuk:['Handuknya wangi. Maaf, kebawa pulang.',''],dp:['Sejak ada DP, lawan saya selalu datang.','Telat batal lima menit, DP melayang.'],
 pemula:['Jam pemula itu surga. Semua sama-sama meleset.','Katanya saya terlalu jago buat jam ini. Bagus sih.'],dj:['Smash pas drop, merinding.','Saya teriak "OUT", dikira request lagu.'],tutup:['','Baru panas sudah disuruh pulang.'],liar:['','Bayar parkir dua kali, senyum nol kali.'],manja:['','Dulu ini mewah. Sekarang kok biasa ya.'],udin:['Baut lepas, dua detik beres. Udin memang beda.','']};
function celetuk(){const p=puasG(),g=one(GK),L=faktor(g).filter(x=>(KOMEN[x.k]||[])[x.d>0?0:1]).slice(0,4);const siapa=one(GRUP[g].f);if(!L.length||Math.random()<.25){const f=FOLK.find(x=>x.n===siapa)||one(FOLK);return say(`${f.n}: "${one(f.q)}"`)}const x=one(L);say(`${siapa}: "${KOMEN[x.k][x.d>0?0:1]}"`)}
// kelompok yang main di court dipilih sesuai porsi dan kepuasannya
const pilihGrup=()=>{const p=puasG(),b=GK.map(k=>GRUP[k].w[G.loc]*p[k]);let r=Math.random()*b.reduce((a,x)=>a+x,0);for(let i=0;i<4;i++)if((r-=b[i])<=0)return GK[i];return GK[0]};
const tokoh=g=>Math.max(0,FOLK.findIndex(f=>f.n===one(GRUP[g].f)));
// ---------- drama kepuasan: boikot atau jadi penggemar berat
function dramaPuas(){if(G.puasM&&G.month-G.puasM<4)return false;const p=puasG(),benci=GK.filter(g=>p[g]<34).sort((a,b)=>p[a]-p[b])[0],cinta=one(GK.filter(g=>p[g]>82&&g!==G.puasG));
 if(benci){G.puasM=G.month;const x=faktor(benci).find(f=>f.d<0),N=GRUP[benci].n;ask(`Kelompok ${N} ancam boikot!`,`Mereka bikin grup baru, namanya "Pindah Aja Yuk". Keluhan utamanya: ${x?NAMA[x.k]:'perasaan tidak dianggap'}.`,[['Undang makan, dengarkan (Rp9 jt)',()=>{money(-9);p[benci]=lim(p[benci]+13,3,99);sinkron();return'Didengarkan 3 jam. Masalahnya belum beres, tapi mereka merasa penting.'}],['Bagi voucher main (Rp18 jt)',()=>{money(-18);p[benci]=lim(p[benci]+22,3,99);sinkron();return'Vouchernya habis dalam 6 menit. Yang boikot tinggal ketuanya.'}],['Biarkan, nanti juga balik',()=>{G.member*=.88;nama(-5);p[benci]=lim(p[benci]-6,3,99);sinkron();return'Mereka tidak balik. Mereka check-in di tempat sebelah, dan kamu di-tag.'}]]);return true}
 if(cinta){G.puasM=G.month;G.puasG=cinta;const N=GRUP[cinta].n;ask(`Kelompok ${N} cinta mati`,'Mereka bikin kaus bergambar court-mu. Pakai foto yang jelek, tapi niatnya bagus.',[['Traktir mereka (Rp5 jt)',()=>{money(-5);nama(12);G.member+=6;return'Mereka mengajak teman, sepupu, dan satu mantan. Nama tempatmu melonjak.'}],['Jual kausnya (+Rp7 jt)',()=>{money(7);p[cinta]=lim(p[cinta]-9,3,99);sinkron();return'Laku. Tapi mereka sadar yang dijual itu desain mereka.'}]]);return true}
 return false}
