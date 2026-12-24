const $=i=>document.getElementById(i),rnd=(a,b)=>a+Math.random()*(b-a),one=a=>a[Math.random()*a.length|0];
const num=(n,d=1)=>n.toLocaleString('id-ID',{maximumFractionDigits:d});
function rp(j){const s=j<0?'-':'';j=Math.abs(j);return s+'Rp'+(j>=1000?num(j/1000,2)+'\u00a0M':num(j,j<10?1:0)+'\u00a0jt')}
const KEY='juragan-padel-v3',store={get(){try{return JSON.parse(localStorage.getItem(KEY))}catch(e){return null}},set(v){try{localStorage.setItem(KEY,JSON.stringify(v))}catch(e){}}};
const fresh=(runs=0)=>({month:0,cash:0,price:250,rating:3.8,warga:10,courts:2,loc:'ruko',jenis:'tiongkok',atap:0,izin:0,parkir:0,up:{},papan:0,kl:[],siapL:[],newsM:0,newsC:0,cab:[],untung:0,raja:0,puas:null,atur:{},progB:{},bosan:{},antre:0,puasM:0,kenang:[],kenal:{},ekor:[],dseen:[],siluman:0,target:0,courtAwal:0,babak:1,babakM:0,newsB:0,kondisi:100,sewaX:1,sewaM:0,tanah:0,megaK:0,megaM:0,megaN:0,megaA:'',pinjam:null,bank2:0,bank2A:0,bank2P:0,bunga2:0,fasL:null,saran:null,blokL:null,occL:0,netL:0,buzz:0,owe:0,oweLeft:0,early:0,runs,life:0,best:0,seen:[],sound:true,bank:0,bankP:0,mertua:0,inv:0,invT:'',invLeft:0,modal:0,liar:'',
 fame:13,member:6,buka:0,siap:[],bukaH:'',murid:0,prog:[],cd:{},pernah:{},influN:0,rival:[],rivN:0,rivNext:2});
let G=Object.assign(fresh(),store.get()||{}),R=null,paused=false,beku=false,mode='title',speed=1;
const save=()=>store.set(G);
// ---------- suara
let ac;function snd(k){if(!G.sound)return;try{ac=ac||new(window.AudioContext||window.webkitAudioContext)();if(ac.state==='suspended')ac.resume();const S={pok:[[520,.05]],in:[[420,.06],[620,.07]],cash:[[880,.07],[1175,.07],[1568,.13]],bad:[[220,.14],[160,.2]],seru:[[660,.07],[880,.07],[1100,.07],[1320,.16]],pel:[[300,.05]],qm:[[440,.08],[660,.08],[990,.08],[1480,.2]]}[k];let t=ac.currentTime;for(const[f,d]of S){const o=ac.createOscillator(),g=ac.createGain();o.type=k==='bad'?'sawtooth':'triangle';o.frequency.value=f;g.gain.setValueAtTime(k==='pok'?.05:.12,t);g.gain.exponentialRampToValueAtTime(.001,t+d);o.connect(g).connect(ac.destination);o.start(t);o.stop(t+d);t+=d*.8}}catch(e){}}
// ---------- angka inti
const lim=(v,a,b)=>Math.max(a,Math.min(b,v));
function money(j){G.cash+=j;if(R&&R.log)R.log.ev+=j;hud()}
function rate(d){semuaPuas(d*30);hud()}
function warga(d){G.warga=lim(G.warga+d,0,100);hud()}
const nama=d=>{G.fame=lim(G.fame+d,0,100)};
const courtCost=()=>G.courts>=CFG.maxCourt?0:Math.round((COURT[G.jenis].c+(G.atap?CFG.atap:0))*(hypeOf(Math.max(1,G.month))<.85?.7:1));
const fairOf=g=>Math.min(LOC[g.loc].daya,COURT[g.jenis].p*LOC[g.loc].x)*(g.up.wc?1.1:1); // tarif wajar dibatasi daya beli lokasi
const fair=()=>fairOf(G)*(.6+G.rating/9.5)*(.7+.3*hypeOf(G.month));
const minatHarga=(p=G.price)=>lim(1.9-.9*p/fair(),.08,1.4);
const nFas=()=>UPS.filter(u=>u.fas&&G.up[u.k]).length;
const jalan=k=>k==='papan'?G.papan:G.prog.find(p=>p.k===k);
// porsi member yang berhenti tiap minggu; Trekkr bikin mereka betah
const kaburan=()=>(G.papan?jalan('regular')?.025:.055:jalan('regular')?.045:.09)*(1.4-pangsa().me*.6)*(5.6-G.rating)/1.6*(ligaCab()?.85:1);
const peak=h=>h<9?1.05:h<15?(G.up.gym?.8:.55):h<17?.95:h<21?1.55:.8;
const tutup=()=>G.jam8===1?20:G.jam8===2?21:LOC[G.loc].tutup;
// ---------- biaya bulanan
const gajiOf=g=>UPS.reduce((s,u)=>s+(g.up[u.k]?u.g:0),0)+(g.liar==='jatah'?6:g.liar==='pegawai'?5:0);
const opsOf=g=>(CFG.ops[0]+CFG.ops[1]*g.courts)*(LOC[g.loc].ops||1);
const parkirPer=g=>PARKIR[g.parkir].v*(g.liar==='pegawai'?1.4:1);
const bankBln=g=>g.bank>0?Math.min(g.bank,g.bankP)+g.bank*.01:0,mertuaBln=g=>Math.min(g.mertua,10),invBln=g=>g.invT==='janji'&&g.invLeft>0?g.inv*1.5/24:0;
const cicil=g=>bankBln(g)+bank2Bln(g)+mertuaBln(g)+invBln(g);
// okupansi impas: berapa persen court harus terisi supaya semua biaya bulanan tertutup
function impas(g,price){const h=(g.jam8===1?20:g.jam8===2?21:LOC[g.loc].tutup)-6,fix=opsOf(g)+biayaRusak(g,.7)+biayaAturan(g)+sewaG(g)+gajiOf(g)+cicil(g)-jmlFas(g),per=fasSesi(g)+parkirPer(g);return fix/(g.courts*h/2*(price*.06*.9+per))}
// ---------- kerusakan court
const kaliRusak=g=>RUSAKX[g.jenis]*(g.up.udin?.5:1),hargaRusak=c=>Math.max(1,Math.round(c.rs[1]*kaliRusak(G)));
const biayaRusak=(g,o)=>o*g.courts*21*peluangRusak(g)*RUSAK.reduce((s,x)=>s+x[1],0)/RUSAK.length*kaliRusak(g); // perkiraan sebulan
function rusakin(c,n){c.st='fix';c.players=[];c.rs=n?RUSAK.find(x=>x[0]===n):one(RUSAK);c.t=G.up.udin?1:7;snd('bad');if(G.up.udin)return;const h=hargaRusak(c);say(`${c.rs[0]}. Perbaikan ${rp(h)}, kalau dibiarkan jadi ${rp(h*1.5)}.`);if(!G.kenal.rusak){G.kenal.rusak=1;hint('Court rusak! Ketuk court-nya sebelum biaya perbaikan naik',5)}}
function perbaiki(c,i,x=1){const h=hargaRusak(c)*x;G.cash-=h;R.log.rusak+=h;R.log.nRusak++;c.st='open';c.t=.25;float(i,'-'+rp(h),'#ff9b8f',18);hud()}
const isPrime=h=>h>=17&&h<21;
// ---------- persaingan: tiap tempat punya daya tarik, pengunjung terbagi sesuai porsinya
const tarikKu=()=>(G.rating/4)**1.6*minatHarga()*COURT[G.jenis].suka*(1+.07*nFas())*(.85+G.fame/200);
const tarikRival=v=>.36*v.q*(1+.1*v.fas)*lim(1.9-.9*(v.price*(v.promo>0?.75:1))/(fairOf(G)*.95),.3,1.5)*(v.promo>0?1.15:1);
function pangsa(){const me=tarikKu(),rv=G.rival.map(tarikRival),t=me+rv.reduce((a,b)=>a+b,0);return{me:me/t,rv:rv.map(x=>x/t)}}
// ---------- kunjungan: sesi/hari dari orang lewat + member, lalu dibagi per jam
function sesi(){const s=pangsa().me,L=LOC[G.loc],pf=minatHarga();
 return{lewat:L.minat*minatPuas()*(.3+G.fame/75)*pf*hypeOf(G.month)*s*PARKIR[G.parkir].suka*(1+(G.buzz||0))*(G.up.neon?1.08:1)*(R&&R.van?.75:1),member:G.member*.034*Math.sqrt(pf)*(G.papan?.72+.28*s:.5+.5*s)}}
function butuh(h){const H=R.close-6,s=sesi(),k=jalan('komunitas');let d=(s.lewat+s.member)*2/H*peak(h)/R.mean;if(h<15&&jalan('promo'))d*=1.75;if(k)d+=.9;if(h>=18&&jalan('regular'))d+=.35+Math.min(.9,G.member/110);if(h<16&&jalan('academy'))d+=Math.min(G.courts*.5,.25+G.murid/28);return d}
// ---------- satu bulan berjalan
function startRound(){hide();G.progB=Object.fromEntries(G.prog.map(p=>[p.k,1]));floats=[];for(const x of G.kl)x.d=0;mode='play';paused=beku=false;const close=Math.min(tutup(),G.early>0?20:24);if(G.early>0)G.early--;
 let m=0,n=0;for(let h=6;h<close;h+=.5){m+=peak(h);n++}
 R={t:0,hour:6,close,mean:m/n,end:CFG.minggu*4,week:0,courts:[...Array(G.courts)].map((_,i)=>({st:'open',players:[],t:.3+i*.35,dur:1})),busy:0,tot:0,crowd:0,walk:[],seed:Math.random()*9|0,rain:0,basah:0,van:0,
  rainAt:!G.atap&&Math.random()<.5?rnd(8,42):1e9,vanAt:G.liar==='usir'&&Math.random()<.6?rnd(6,36):1e9,evAt:G.month>1?rnd(7,20):rnd(14,24),drAt:G.month>1?rnd(27,43):rnd(34,43),sayT:2,
  log:{fasK:{},rusak:0,nRusak:0,sewa:0,fas:0,parkir:0,ev:0,prog:0,masuk:0,kelas:0,n:0,tolak:0,blok:[[0,0],[0,0],[0,0],[0,0]],hasil:[],setia:1}};R.lb=R.lt=0;
 $('spd').textContent=speed+'x';$('pause').textContent='Jeda';$('when').textContent=`Bulan ${G.month}, mgg 1, 06.00`;$('day').firstElementChild.style.transform='scaleX(0)';tray();hud();pasar();
 say(G.month===1?'Pintu dibuka. Orang datang sendiri, tugasmu bikin mereka punya alasan.':`Bulan ${G.month} dimulai. ${one(['Kopi sudah diseduh, kaca sudah dilap.','Mas Udin sudah menyapu, sebagian.','Grup WA sudah ramai dari subuh.'])}`);
 hint(G.month===1?'Pengunjung masuk otomatis. Bulan ini jalankan rencanamu, atur tarif di bawah':'',7);}
const TAGF={academy:[5,5,2,5],regular:[0,3,6,1],turnamen:[3,0,6,5],komunitas:[2,1,7,4]};
function isi(c,i,h){const pay={};let tag='';const T=jalan('turnamen');
 if(T&&T.left<=1)tag='turnamen';else if(h<16&&jalan('academy')&&Math.random()<Math.min(.75,(.25+G.murid/28)/G.courts*1.3))tag='academy';else if(h>=18&&jalan('regular')&&Math.random()<.6)tag='regular';else if(jalan('komunitas')&&Math.random()<.45)tag='komunitas';
 c.g={academy:'pemula',regular:'kompetitif',turnamen:'kompetitif',komunitas:'sosial'}[tag]||pilihGrup();c.tag=tag;c.st='play';c.t=0;c.dur=rnd(1.9,3);c.h=h;const f=TAGF[tag];c.players=[0,1,2,3].map(k=>({f:f?f[k]:tokoh(c.g),show:tag==='academy'?0:Math.random()*4|0}));
 const[a,b]=lot(i),e=ROWS()*LB;R.walk.push({t:0,x:i%2?24:10,y:e+3,a:a+5,b:b+20,f:Math.random()*FOLK.length|0});snd('in')}
function unit(c){const h=c.h;let u=G.price*.06;if(c.tag==='turnamen')u=0;else if(c.tag==='academy')u*=.55;else if(c.tag==='komunitas')u*=.7;else if(h<15&&jalan('promo'))u*=.75;if(G.up.prime&&isPrime(h)&&c.tag!=='turnamen')u*=1.25;if(G.atur.pemula&&h>=11&&h<15)u*=.85;return u}
function step(dt){R.t+=dt;const W=CFG.minggu,H=R.close-6,wk=Math.min(3,R.t/W|0);R.hour=6+H*((R.t%W)/W);const h=R.hour,D=butuh(h),T=jalan('turnamen'),full=T&&T.left<=1;
 if(wk>R.week){R.week=wk;mingguan()}
 for(const p of[...G.prog])if(!tetapP(p.k)&&(p.left-=dt/W)<=0){G.prog=G.prog.filter(x=>x!==p);G.cd[p.k]=PROG[p.k].cd;selesai(p);if(paused)return}
 for(const k in G.cd)if((G.cd[k]-=dt/W)<=0)delete G.cd[k];
 if(R.t>R.rainAt){R.rainAt=1e9;R.rain=2.6;R.basah=4;say('Hujan. Yang main bubar, yang nonton pura-pura mau main.')}if(R.rain>0)R.rain-=dt;if(R.basah>0)R.basah-=dt;
 const tutupHujan=R.basah>0&&!G.atap,f=full?1:lim(D/G.courts,0,.97),b=R.log.blok[h<11?0:h<15?1:h<19?2:3];let noise=0;
 R.courts.forEach((c,i)=>{const siap=c.st!=='seal';R.tot+=dt;b[1]+=dt;
  if(c.st==='play'){if(tutupHujan){bayar(c,i);return}c.t+=dt;R.busy+=dt;b[0]+=dt;noise++;if(Math.random()<dt*.5)snd('pok');if(c.t>=c.dur){bayar(c,i);if(Math.random()<peluangRusak(G))rusakin(c);else if(Math.random()<f)isi(c,i,h)}}
  else if(c.st==='open'){if((c.t-=dt)<=0){c.t=rnd(.5,1.1);if(!tutupHujan&&Math.random()<f)isi(c,i,h)}}
  else if(c.st==='fix'){if((c.t-=dt)<=0){if(G.up.udin)perbaiki(c,i);else{perbaiki(c,i,1.5);rate(-.05);say('Kelamaan rusak, terpaksa panggil tukang darurat. Lebih mahal, dan dia minta kopi.')}}}
  else if((c.t-=dt)<=0)c.st='open'});
 const lebih=full?0:Math.max(0,D-G.courts);R.log.tolak+=lebih*dt*H/2/R.end;R.crowd+=((full?11:jalan('komunitas')?5:1)+Math.min(8,D*1.2+lebih*4)-1-R.crowd)*Math.min(1,dt*1.5);R.lb+=lebih*dt;R.lt+=dt;
 for(const w of R.walk)w.t+=dt*1.5;R.walk=R.walk.filter(w=>w.t<1);
 if(R.t>R.vanAt){R.vanAt=1e9;R.van=4;hint('Tukang parkir liar balik lagi! Ketuk orangnya',4)}
 if(G.loc==='permukiman'&&noise){G.warga=Math.min(100,G.warga+dt*noise**.7*(h>=18?1.9:.35)*(G.up.redam?.35:1)*(G.atur.dj?1.35:1)*(G.atur.senyap?.7:1));if(G.warga>=100)return pakRT()}
 if((R.sayT-=dt)<=0){R.sayT=rnd(4,6.5);celetuk()}
 if(R.t>R.evAt){R.evAt=1e9;return event()}if(T&&((!T.d1&&T.left<=.92)||(T.d1&&!T.d2&&T.left<=.5)))return dramaTurnamen(T);if(R.t>R.drAt){R.drAt=1e9;if(dramaPemain())return}
 if(R.t>=R.end)endRound()}
function bayar(c,i){const H=R.close-6,k=c.t*H/2/R.end,u=unit(c)*k,kf=k*(c.tag==='turnamen'?2:1),per=fasSesi(G)*kf,pk=parkirPer(G)*k,L=R.log;L.sewa+=u;for(const x of FASU)if(G.up[x.k]&&x.m)catatFas(L,x.k,x.m*kf);L.parkir+=pk;L.n+=k*30;G.cash+=u+per+pk;const tot=u+per+pk;if(tot>.5){float(i,'+'+rp(tot),'#ffc91f',17);floats[floats.length-1].h=puasG()[c.g||'pemula'];snd('cash')}c.st='open';c.t=rnd(.05,.25);c.players=[];hud()}
// tiap minggu: rating mendekati mutu, member tumbuh atau kabur, nama memudar
function mingguan(){puasMinggu(R.lt?lim(R.lb/R.lt/G.courts*1.5,0,1):0);R.lb=R.lt=0;G.fame=Math.max(4,G.fame*(G.up.medsos?.955:.915));
 const kunj=sesi().lewat*Math.min(1,R.busy/R.tot+.3),naik=kunj*.22*(G.rating/4)**2,kabur=G.member*kaburan();R.log.setia*=1-kaburan();klasemen();G.member=Math.max(0,G.member+naik-kabur);
 if(jalan('academy')){G.murid=lim(G.murid+(1.2+G.fame/30)*(G.rating/4),0,16*G.courts);G.member+=G.murid*.05}pasar();hud()}
// ---------- klasemen Trekkr: nama dan ELO, skala tier mengikuti Trekkr
const TIERE=e=>e<900?'Beginner':e<1200?'Upper Beginner':e<1500?'Lower Bronze':e<1800?'Bronze':e<2100?'Upper Bronze':e<2500?'Silver':e<3000?'Gold':'Platinum';
function klBaru(){G.kl=[...FOLK].sort(()=>Math.random()-.5).slice(0,6).map((f,i)=>({n:f.n,e:Math.round(1640-i*62+rnd(-20,20)),d:0})).sort((a,b)=>b.e-a.e)}
function klasemen(){const liga=jalan('regular');if(!G.kl.length||!(G.papan||liga))return;const top=G.kl[0].n;for(const x of G.kl)if(liga||Math.random()<.5){const d=Math.round(rnd(6,liga?38:22))*(Math.random()<.5-(x.e-1500)/1600?1:-1),e=Math.round(lim(x.e+d,700,3600));x.d+=e-x.e;x.e=e}G.kl.sort((a,b)=>b.e-a.e);
 if(mode==='play'&&(liga||Math.random()<.4))say(G.kl[0].n!==top?`${G.kl[0].n} menyalip ${top} di leaderboard Trekkr. Grup WA langsung panas.`:one([`${top} masih #1. Sudah tiga hari pakai jaket sendiri bertulisan "Number One".`,`${G.kl[5].n} di posisi buncit. Katanya raketnya belum "nyatu".`]))}
const tabelKl=(n=5)=>`<div class="kl">${G.kl.slice(0,n).map((x,i)=>`<i>${i+1}</i><span class="${i?'':'n1'}">${x.n}</span><i>${x.k?KOTA[x.k].n:TIERE(x.e)}</i><b class="${x.d<0?'dn':'up'}">${x.d?(x.d>0?'+':'')+x.d:'='}</b>`).join('')}</div>`;
function bukaPapan(){paused=true;const m=$('mbox'),p=PROG.papan;m.innerHTML=`<h2>Trekkr Leaderboard</h2><p>${p.d}</p><div class="tk" style="margin:0 5px 18px 0"><h3>${p.p[0]}</h3>${tabelKl(6)}<p>${p.p[1]}</p><a href="${p.p[2]}" target="_blank" rel="noopener">${p.p[3]}</a></div><button class="btn alt" id="bt">Kembali</button>`;$('modal').hidden=false;$('bt').onclick=()=>{$('modal').hidden=true;paused=false;last=0}}
// ---------- program
const slot=()=>CFG.tim+(G.up.manajer?1:0),pakai=()=>G.prog.filter(p=>!tetapP(p.k)).length;
// arus kas bulan berjalan; dipakai panel bawah dan laporan akhir bulan supaya angkanya selalu sama
// tutup: iuran, gym, dan DP sudah dicatat ke R.log (dipanggil dari endRound)
function neraca(tutup){const L=R.log,ac=jalan('academy'),fb=tutup?[]:fasBulan(G),gym=fb.reduce((s,x)=>s+x[1],0),kelas=tutup?L.kelas:ac?G.murid*.35:0,dp=tutup?L.dp||0:G.atur.dp?L.sewa*.05:0,row=[],utang=[],jml=a=>a.reduce((s,x)=>s+x[1],0);
 const masuk=[['Sewa court',L.sewa],...FASU.map(u=>[u.n,(L.fasK[u.k]||0)+(fb.find(x=>x[0]===u.k)||[0,0])[1]]),['DP hangus',dp],['Iuran academy',kelas],['Turnamen',L.masuk],['Parkir',L.parkir]].filter(x=>x[1]>0);
 row.push(...(G.tanah?[]:[['Sewa lahan',sewaG(G)]]),['Listrik, staf, kebersihan',opsOf(G)]);const gj=gajiOf(G)+(ac?PROG.academy.g:0);if(gj)row.push(['Fasilitas + karyawan',gj]);const ba=biayaAturan(G);if(ba)row.push(['Aturan main',ba]);row.push(['Pajak hiburan 10%',L.sewa*.1]);
 const op=jml(masuk)+L.ev-L.prog-L.rusak-jml(row),kas=G.cash+(tutup?0:gym+kelas+dp),bb=bankBln(G),mb=mertuaBln(G),ib=invBln(G);
 if(bb)utang.push(['Cicilan bank',bb]);if(bank2Bln(G))utang.push(['Cicilan pinjaman kedua',bank2Bln(G)]);if(mb)utang.push(['Cicil ke mertua',mb]);if(ib)utang.push(['Janji ke investor',ib]);else if(G.invT==='bagi'&&op>0)utang.push([`Bagi hasil investor ${G.inv/1000*30}%`,op*G.inv/1000*.3]);if(G.owe)utang.push(['Cicilan grup WA',G.owe]);if(kas<0)utang.push(['Bunga paylater',-kas*.05]);
 const ti=jml(masuk)+Math.max(0,L.ev),to=jml(row)+jml(utang)+L.prog+L.rusak+Math.max(0,-L.ev);return{masuk,row,utang,op,ti,to,net:ti-to}}
const barisKas=(a,b,m)=>`<div class="${m?'m':''}"><span>${a}</span><span>${m?'-':''}${rp(b)}</span></div>`;
const sisaProg=(p,k)=>k==='academy'?Math.round(G.murid)+' murid':k==='turnamen'?(p.left>1?'Promosi':'Tanding!'):`Sisa ${Math.ceil(p.left)} mgg`;
let trayKey='';const kunci=()=>G.prog.map(p=>p.k+sisaProg(p,p.k)).join();
function tray(){if(!R)return;const kol=(j,id,a)=>`<div><h4>${j}<b id="${id}"></b></h4>${a.map((t,i)=>`<p><span>${t}</span><span id="${id+i}"></span></p>`).join('')}</div>`;
 $('queue').innerHTML=`<button id="kas" aria-label="Rincian arus kas"><span class="kj">Arus kas bulan ${G.month}<b id="kn"></b></span><span class="kb"><i id="kbar"></i></span><span class="kk">${kol('Masuk','ki',['Sewa court','Fasilitas, parkir','Lain-lain'])}${kol('Keluar','ko',['Operasional','Cicilan','Program, drama'])}</span></button><div class="pj">${G.prog.map(p=>`<button data-k="${p.k}" style="--c:${PROG[p.k].col}"><b>${PROG[p.k].s}</b><span>${sisaProg(p,p.k)}</span></button>`).join('')||'<p>Tanpa program. Pilih lagi di awal bulan depan.</p>'}</div>`;trayKey=kunci();arusKas()}
function arusKas(){if(!R||!$('kas'))return;const n=neraca(),L=R.log,v=(k,l)=>l.filter(x=>k.includes(x[0])).reduce((s,x)=>s+x[1],0),t=(i,x)=>$(i).textContent=rp(x<.05?0:x),court=v(['Sewa court'],n.masuk),fas=v([...FASU.map(u=>u.n),'Parkir'],n.masuk),ops=n.row.reduce((s,x)=>s+x[1],0)+L.rusak,ut=n.utang.reduce((s,x)=>s+x[1],0),ok=n.net>=0;
 t('ki',n.ti);t('ki0',court);t('ki1',fas);t('ki2',n.ti-court-fas);t('ko',n.to);t('ko0',ops);t('ko1',ut);t('ko2',n.to-ops-ut);
 $('kn').textContent=ok?'Untung '+rp(n.net):'Kurang '+rp(-n.net);$('kas').className=ok?'ok':'';$('kbar').style.transform=`scaleX(${lim(n.ti/n.to,0,1)})`;
 if(ok&&!R.impas&&R.t>2){R.impas=1;snd('seru');hint('Biaya bulan ini sudah tertutup. Mulai sekarang untung!',4)}}
function bukaKas(){if(!R)return;paused=true;const n=neraca(),L=R.log,r=barisKas,m=$('mbox');
 m.innerHTML=`<h2>Arus kas bulan ${G.month}</h2><p>Kas ${rp(G.cash)} di atas belum dipotong tagihan. Semua tagihan ditarik di akhir bulan, kecuali biaya program dan perbaikan court yang sudah dibayar di depan.</p><div class="struk" style="margin:0 0 14px"><h4>Uang masuk</h4>${n.masuk.map(x=>r(x[0],x[1])).join('')||r('Belum ada',0)}${L.ev>.01?r('Kejadian bulan ini',L.ev):''}<h4>Uang keluar</h4>${L.prog?r('Biaya program',L.prog,1):''}${L.rusak?r(`Perbaikan court (${L.nRusak}x)`,L.rusak,1):''}${L.ev<-.01?r('Kejadian bulan ini',-L.ev,1):''}${[...n.row,...n.utang].map(x=>r(x[0],x[1],1)).join('')}<div class="tot"><span>${n.net<0?'Masih kurang':'Sudah untung'}</span><span>${rp(Math.abs(n.net))}</span></div></div>${G.cab.length?'<p class="note">Hasil cabang baru dihitung di akhir bulan.</p>':''}<button class="btn alt" id="ku">Rincian utang dan cara ekspansi</button><button class="btn" id="bt">Kembali</button>`;
 $('modal').hidden=false;m.scrollTop=0;$('ku').onclick=()=>bukaUtang(2);$('bt').onclick=()=>{$('modal').hidden=true;paused=false;last=0}}
const promoBox=p=>p?`<div class="tk" style="margin:4px 5px 18px 0"><h3>${p[0]}</h3><p style="margin:5px 0 11px;font-size:14px">${p[1]}</p><a href="${p[2]}" target="_blank" rel="noopener">${p[3]}</a>${p[4]?`<a href="${p[4][0]}" target="_blank" rel="noopener" class="dua">${p[4][1]}</a>`:''}</div>`:'';
function buka(k){const p=PROG[k],run=jalan(k),m=$('mbox');if(!run)return;paused=true;
 m.innerHTML=`<h2>${p.n}</h2><p>${p.d}</p><div class="struk" style="margin:0 0 14px"><div><span>Efek</span><b style="text-align:right">${p.e}</b></div><div><span>Status</span><b>${sisaProg(run,k)}</b></div></div>${promoBox(p.p)}<button class="btn alt" id="bt">Kembali</button>`;$('modal').hidden=false;m.scrollTop=0;
 $('bt').onclick=()=>{$('modal').hidden=true;paused=false;last=0}}
function mulai(k){const p=PROG[k],c=hargaBuka(k);G.cash-=c;R.log.prog+=c;G.progB[k]=1;if(k==='papan'){G.papan=1;if(!G.kl.length)klBaru();say('Leaderboard menyala. Bapak Kompetitif langsung minta match ulang.');return}G.prog.push({k,left:p.w||1,w:p.w||1});G.pernah[k]=1;snd('qm');
 if(k==='academy'){G.murid=6;say('Coach datang. Aksennya Madrid, KTP-nya Bekasi.')}if(k==='regular'){if(!G.kl.length)klBaru();say('Liga Trekkr dimulai. Yang ngaku Beginner langsung keringat dingin.')}
 if(k==='komunitas'){nama(5);say('Komunitas datang 40 orang. Yang sudah transfer 11.')}if(k==='promo')say('Promo siang jalan. Mendadak banyak yang izin ke dokter gigi.');if(k==='turnamen'){nama(6);say('Undian pakai roda putar. Rodanya tetap diprotes.')}if(k==='influ')say('Influencer tiba bersama 3 asisten dan 1 ring light.')}
function selesai(p){const L=R.log.hasil,k=p.k;
 if(k==='komunitas'){const n=Math.round(rnd(7,14)*G.rating/4);G.member+=n;L.push(`Komunitas: +${n} member`);say(`Komunitas pulang. ${n} orang jadi member, sisanya janji "nanti dikabarin".`)}
 if(k==='promo')say('Promo siang selesai. Dokter gigi kembali sepi.');
 if(k==='regular'){rate(.05);L.push('Liga Trekkr: juaranya '+G.kl[0].n);say(`Musim liga selesai. ${G.kl[0].n} juara, klasemennya dilaminating sendiri.`)}
 if(k==='influ'){const r=Math.random(),q=.82**G.influN;G.influN++;const d=r<.5?rnd(18,27)*q:r<.85?rnd(7,12)*q:2;nama(d);const t=r<.5?'VIRAL! Videonya masuk FYP, ibumu ikut share.':r<.85?'Lumayan. 3.000 like, separuhnya dari Bangladesh.':'Zonk. Dia malah posting restoran sebelah. Kamu kebagian blur.';L.push('Influencer: '+(r<.5?'viral':r<.85?'lumayan':'zonk'));hint(t,5);say(t);snd(r<.85?'seru':'bad')}
 if(k==='turnamen')juara();pasar();tray()}
function juara(){const T=[...TIM].sort(()=>Math.random()-.5).slice(0,4),a=one([0,1]),b=one([2,3]),w=one([a,b]),ps=Math.round(lim(8+G.member/9+G.fame/9,8,32)),daftar=ps*.6,spon=Math.random()<.35+G.fame/160?rnd(25,45)*(.6+G.fame/110):0,ngibul=!!G.siluman;G.siluman=0;if(ngibul)T[w]='Tim Masih Belajar';G.cash+=daftar+spon;R.log.masuk+=daftar+spon;nama(17);G.member+=ps*.5;rate(ngibul?-.15:.15);R.log.hasil.push(`Turnamen: ${ps} pasangan${spon?', dapat sponsor':', tanpa sponsor'}`);snd('seru');
 paused=true;$('mbox').innerHTML=`<h2>Juara: ${T[w]}!</h2><div class="brk"><div>${T.map((t,i)=>`<span class="${i===a||i===b?'win':''}">${t}</span>`).join('')}</div><div><span class="${w===a?'win':''}">${T[a]}</span><span class="${w===b?'win':''}">${T[b]}</span></div><div><span class="win">${T[w]}</span></div></div>
 <p>${ngibul?'Si siluman juara kelas Beginner. Pidatonya: "Jujur, saya juga kaget."':spon?'Sponsor puas, spanduknya masuk semua foto. Termasuk foto toilet.':'Seru, tapi sponsor belum tertarik. Naikkan nama tempatmu dulu.'}</p>${promoBox(['Mau bikin turnamen beneran?',ngibul?'Ya pakai turnamenpadel.com. Mau tahu level asli pemain sebelum kena siluman? Cek di Trekkr.':'Ya pakai turnamenpadel.com. Undian, jadwal, dan skor live beres. Goodie bag tetap urusanmu.',PROG.turnamen.p[2],PROG.turnamen.p[3],ngibul?[PROG.papan.p[2],PROG.papan.p[3]]:0])}<div class="struk" style="margin:0 0 14px"><div><span>Pendaftaran ${ps} pasangan</span><b>${rp(daftar)}</b></div><div><span>Sponsor</span><b>${spon?rp(spon):'-'}</b></div></div><button class="btn" id="bt">Tutup acara</button>`;$('mbox').scrollTop=0;$('modal').hidden=false;$('bt').onclick=()=>{$('modal').hidden=true;paused=false;last=0;tray()}}
// ---------- pesaing
function rivalMove(){if(G.rival.length<3&&G.month>=G.rivNext){const b=RIVAL.filter(x=>!G.rival.some(v=>v.n===x.n))[G.rivN%2===0?0:RIVAL.length-G.rival.length>1?1:0]||RIVAL[0],v={...b,price:Math.round(fairOf(G)*b.x/5)*5,fas:b.q>1.1?2:0,promo:G.rivN===0?0:1,hp:rnd(8,13)};G.rival.push(v);G.rivN++;G.rivNext=G.month+5;pasar();
  return ask('Pesaing baru: '+v.n,`${v.d} Tarifnya Rp${v.price} rb/jam, tarifmu Rp${G.price} rb. Pengunjung mulai membandingkan.`,[['Sambut dengan program',()=>{nama(4);return'Kamu kirim karangan bunga. Tulisannya "Selamat, semoga kuat".'}],['Intip diam-diam (Rp1 jt)',()=>{money(-1);return`Kopinya enak, kacanya ${v.q>1.1?'lebih bening dari punyamu':'agak goyang'}. Fasilitas: ${v.fas||'belum ada'}.`}]])}
 for(const v of G.rival){if(v.promo>0)v.promo--;v.hp+=hypeOf(G.month)-1.45-(pangsa().me>.6?.7:0)-(v.promo>0?.9:0);
  if(v.hp<=0){const c=Math.round(120+60*v.q),mm=Math.round(35+30*v.q);G.rival=G.rival.filter(x=>x!==v);G.rivNext=Math.max(G.rivNext,G.month+3);pasar();return ask(v.n+' dijual rugi',`Spanduknya: "DIJUAL CEPAT, BU, PAK, SIAPA SAJA." Pemiliknya menawarkan daftar member dan peralatannya Rp${c} jt.`,[[`Ambil alih (${rp(c)})`,()=>{if(G.cash<c)return'Uangmu kurang. Peralatannya dibeli tukang mochi.';money(-c);G.member+=mm;nama(8);return`+${mm} member pindah ke kamu, plus satu kulkas yang bunyinya aneh.`}],['Biarkan, kirim doa',()=>{nama(5);return'Sebagian pelanggannya menyebar. Satu jadi pelatihmu, satu jadi saingan baru nanti.'}]])}}
 const kecil=G.rival.filter(v=>!v.mega);if(!kecil.length||Math.random()>.55)return;const v=one(kecil),k=Math.random();
 if(k<.5){v.promo=2;pasar();return ask(v.s+' banting harga!',`Tarifnya jadi Rp${Math.round(v.price*.75)} rb. Spanduknya menutupi pohon.`,[['Ikut turunkan tarif 15%',()=>{G.price=Math.max(100,Math.round(G.price*.85/5)*5);return`Tarifmu jadi Rp${G.price} rb. Perang harga resmi dimulai, yang menang pelanggan.`}],['Balas nilai lebih: air + handuk gratis (Rp12 jt)',()=>{money(-12);rate(.15);nama(5);return'Handuknya hilang 14, tapi pelanggan merasa dihargai.'}],['Diam, percaya kualitas',()=>G.rating>=4.2?'Rating-mu tinggi. Sebagian besar pelanggan tetap setia.':'Kualitas juga butuh bukti. Beberapa pelanggan "cuma mau coba sebelah".']])}
 if(k<.8){v.fas++;v.q+=.05;pasar();const f=one(['kolam es','sauna','kafe tiga lantai','robot pelempar bola','mushola ber-AC paling dingin se-kota']);return ask(v.s+' tambah fasilitas','Sekarang mereka punya '+f+'. Story pelangganmu tiba-tiba geotag-nya di sana.',[['Bikin konten tandingan (Rp8 jt)',()=>{money(-8);nama(12);return'Kontenmu: "Kami tidak punya itu, tapi kami punya kamu." Ditonton 40 ribu orang.'}],['Catat buat nanti',()=>'Masuk catatan. Fasilitas bisa ditambah di Kantor Juragan.']])}
 if(jalan('academy')){return ask('Coach-mu digoda '+v.s,'"Di sana ditawari dua kali lipat, Bos. Plus parkir gratis."',[['Kasih bonus Rp15 jt',()=>{money(-15);return'Coach bertahan. Aksen Spanyolnya makin kental.'}],['Ikhlaskan',()=>{G.murid*=.4;G.member*=.95;return'Coach pindah membawa separuh murid dan semua kerucut latihan.'}]])}}
function pasar(){const s=pangsa();$('pasar').innerHTML=`<div style="width:${s.me*100}%;background:#1667c7">Kamu ${Math.round(s.me*100)}%</div>`+G.rival.map((v,i)=>`<div style="width:${s.rv[i]*100}%;background:${v.col}">${v.s}</div>`).join('')}
// ---------- kejadian
function ask(t,b,opts,ad){paused=true;const m=$('mbox');m.innerHTML=(ad?'<canvas class="ad" aria-hidden="true"></canvas>':'')+'<h2></h2><p></p>';m.querySelector('h2').textContent=t;m.querySelector('p').textContent=b;opts.forEach(([l,f],i)=>{const e=document.createElement('button');e.className='btn ch'+(i?' alt':'');e.textContent=l;e.onclick=()=>{const c0=G.cash,p0={...puasG()},res=f();if(res==null)return;const d=G.cash-c0;m.innerHTML='<h2></h2><p></p>'+hasilPuas(p0)+'<button class="btn">Lanjut</button>';m.children[0].textContent=d>.01?'+'+rp(d):d<-.01?rp(d):'Oke, Juragan';m.children[1].textContent=res;m.querySelector('.btn').onclick=()=>{$('modal').hidden=true;paused=false;last=0;pasar();tray();if(mode==='plan')rencana();if(R&&R.t>=R.end)endRound()}};m.append(e)});$('modal').hidden=false;if(ad)panggung(m.firstChild,ad)}
function event(){if(G.month===1){const e=one(BUKA_EV);return ask(e.t,e.b,e.o)}if(dramaPuas())return;const f=EVENTS.find(e=>e.first&&e.when());if(f&&Math.random()<.75)return ask(f.t,f.b,f.o);if(!G.izin&&G.month>=3&&Math.random()<.45)return sidak();let p=EVENTS.filter(e=>!e.first&&!G.seen.includes(e.k)&&(!e.when||e.when()));if(!p.length){G.seen=[];p=EVENTS.filter(e=>!e.first&&(!e.when||e.when()))}const e=one(p);G.seen.push(e.k);ask(e.t,e.b,e.o)}
function sidak(){const c=CFG.izin;ask('Sidak! Mana izinnya?','Petugas datang bawa stiker segel ukuran jumbo. Kamu bawa senyum. Senyum tidak termasuk dokumen PBG.',[[`Urus izin sekarang (${rp(c+25)}, termasuk denda)`,()=>{if(G.cash<c+25)return'Uangmu kurang, jadi petugasnya menunggu. '+seal(7);money(-c-25);G.izin=1;return'Izin beres. Kamu sekarang spesies langka: lapangan yang berizin.'}],['Pasrah disegel sementara',()=>seal(11)]])}
function seal(s){R.courts.forEach(c=>{c.st='seal';c.t=s;c.players=[]});rate(-.1);nama(-6);return'Semua court disegel hampir seminggu. Stikernya lumayan estetik.'}
function pakRT(){const n=10+G.courts*6;ask('Pak RT datang, bawa 11 warga','"Bunyi pok-pok-pok itu masuk ke mimpi istri saya. Di mimpinya pun dia kalah."',[[`Kompensasi + bingkisan (${rp(n)})`,()=>{money(-n);G.warga=25;return'Warga pulang bawa bingkisan. Dua orang malah daftar member.'}],['Janji tutup jam 20.00 bulan depan',()=>{G.early=1;G.warga=30;return'Warga tenang. Jam paling ramai kamu juga ikut tenang.'}]])}
// ---------- akhir bulan
function endRound(){R.courts.forEach((c,i)=>{if(c.st==='play')bayar(c,i);else if(c.st==='fix')perbaiki(c,i)});mingguan();const L=R.log;
 R.occ=R.busy/R.tot;R.be=impas(G,G.price);for(const[k,v]of fasBulan(G)){catatFas(L,k,v);G.cash+=v}G.fasL={};for(const u of FASU)if(G.up[u.k])G.fasL[u.k]=L.fasK[u.k]||0;if(jalan('academy')){L.kelas=G.murid*.35;G.cash+=L.kelas}
 if(G.atur.dp){L.dp=L.sewa*.05;G.cash+=L.dp}const{row,utang,ti,to}=neraca(1),sisa0=totalUtang().sisa;G.pinjam.bunga+=G.bank*.01;G.pinjam.bagi+=(utang.find(x=>x[0].startsWith('Bagi hasil'))||[0,0])[1];
 if(bankBln(G))G.bank=Math.max(0,G.bank-G.bankP);if(G.bank2>0){G.bunga2+=G.bank2*P2.bunga;G.bank2=G.bank2-G.bank2P<.05?0:G.bank2-G.bank2P}G.mertua-=mertuaBln(G);if(invBln(G)&&--G.invLeft<=0){G.inv=0;G.invT=''}if(G.owe){if(!G.oweLeft)G.oweLeft=5;if(--G.oweLeft<=0){G.owe=0;G.oweLeft=0}}
 ausBulan();const cab=bulanCab(),hc=cab.reduce((s,x)=>s+x[1],0),keluar=[...row,...utang].reduce((s,x)=>s+x[1],0),net=ti-to+hc;G.cash+=hc-keluar;R.balik=sisa0-totalUtang().sisa;R.cab=cab;G.untung=net>0?(G.untung||0)+1:0;R.costs=[...(L.prog?[['Biaya program',L.prog]]:[]),...(L.rusak?[[`Perbaikan court (${L.nRusak}x)`,L.rusak]]:[]),...row];R.utang=utang;R.share=pangsa().me;
 G.life+=net;G.best=Math.max(G.best,net);R.net=net;if(G.month===1){const v=nilaiBuka(R.occ,R.be),b=BUKA[v];R.buka=b;G.bukaH=v;nama(b.f);rate(b.r);G.member+=b.m}G.occL=R.occ;G.netL=net;G.blokL=L.blok.map(x=>x[1]?x[0]/x[1]:0);G.month++;G.warga=Math.max(0,G.warga-22);G.buzz=(G.buzz||0)*.4;G.influN*=.8;G.kenang=G.kenang.filter(x=>--x.n>0);for(const k in PROG)if(PROG[k].w)G.bosan[k]=G.progB[k]?(G.bosan[k]||0)+1:Math.max(0,(G.bosan[k]||0)-2);
 mode='report';R.ti=ti;G.saran=G.cash>CFG.debtLimit?kumpulSaran(G.blokL):null;R.capai=G.cash>CFG.debtLimit?cekTarget():[];if(G.cash>CFG.debtLimit)save();hud();hint('');G.cash<=CFG.debtLimit?bust():report()}
const RANK=()=>G.raja?'Raja Padel Nasional':G.cab.some(v=>!v.buka)?'Juragan Antarkota':G.courts>=6&&!cicil(G)?'Sultan Padel':G.life>1500?'Juragan Padel':G.life>600?'Bos Lapangan':G.life>150?'Pengusaha Muda':'Pejuang Cicilan';
function report(){const L=R.log,n=R.net,h=one(HEAD[n<0?'rugi':n<20*G.courts?'biasa':n<60*G.courts?'bagus':'gila']),row=barisKas,b=L.blok.map(x=>x[1]?x[0]/x[1]:0),bonus=Math.max(3,Math.round(L.sewa*.06));
 $('report').innerHTML=`<div class="top"><div><small>Laporan bulan ${G.month-1}, pangkat ${RANK()}</small><h2>${h}</h2></div></div><div class="body">
 ${R.buka?`<div class="goal" style="margin-bottom:18px"><h3>${R.buka.n}!</h3><p style="margin-top:5px;font-size:15px">${R.buka.d}</p><p style="margin-top:7px;font-weight:900;color:var(--yel)">Nama ${R.buka.f>0?"+":""}${R.buka.f}${R.buka.m?`, member +${R.buka.m}`:""}${R.buka.r?`, kepuasan ${R.buka.r>0?"+":""}${Math.round(R.buka.r*30)}`:""}</p></div>`:""}${kartuTarget(R.capai)}
 <h3>Court terisi ${Math.round(R.occ*100)}% waktu buka</h3><div class="occ"><i data-t="Kamu" style="left:${lim(R.occ*100,5,96)}%"></i><i class="be" data-t="Impas ${Math.round(R.be*100)}%" style="left:${lim(R.be*100,10,90)}%"></i></div>
 <div class="blok">${['Pagi','Siang','Sore','Malam'].map((t,i)=>`<span><div><i class="${b[i]<.35?'lo':''}" style="height:${b[i]*100}%"></i><em>${Math.round(b[i]*100)}%</em></div>${t}</span>`).join('')}</div>
${kotakSaran(G.saran)}
 <h3 style="margin-top:20px">Kata pemain</h3><div style="margin:0 0 18px">${daftarPuas(1)}</div>
 <div class="struk"><h4>Uang masuk</h4>${row(R.cab.length?'Sewa court pusat':'Sewa court',L.sewa)}${FASU.map(u=>L.fasK[u.k]?row(u.n,L.fasK[u.k]):'').join('')}${L.dp?row('DP hangus',L.dp):''}${L.kelas?row('Iuran academy',L.kelas):''}${L.masuk?row('Turnamen',L.masuk):''}${L.parkir?row('Parkir',L.parkir):''}${L.ev>.01?row('Kejadian bulan ini',L.ev):''}<h4>Uang keluar</h4>${L.ev<-.01?row('Kejadian bulan ini',-L.ev,1):''}${R.costs.map(x=>row(x[0],x[1],1)).join('')}${R.utang.map(x=>row(x[0],x[1],1)).join('')}${R.cab.length?'<h4>Hasil bersih cabang</h4>'+R.cab.map(x=>x[1]<0?row(x[0],-x[1],1):row(x[0],x[1])).join(''):''}<div class="tot"><span>${n<0?'Tekor':'Sisa buat kamu'}</span><span>${rp(n)}</span></div></div>
 ${kartuUtang(R.balik)}
 ${L.hasil.length?`<p class="note">${L.hasil.join('. ')}.</p>`:''}
 <div class="tk"><h3>Bonus sponsor: +${rp(bonus)}</h3><p>Tonton 5 detik, bonusnya masuk kas. Tidak wajib.</p><button id="ad">Lihat sponsor</button></div>
 ${G.kl.length&&(G.papan||jalan('regular')||L.hasil.some(x=>x.startsWith('Liga')))?`<div class="tk"><h3>Trekkr: ${Math.round(L.setia*100)}% member balik lagi</h3>${tabelKl()}<p>${G.papan?'Peringkat bikin mereka balik buat menyalip.':'Pasang Leaderboard permanen biar mereka tetap betah tanpa liga.'} Liga dan rankingnya pakai Trekkr.</p><a href="${PROG.papan.p[2]}" target="_blank" rel="noopener">${PROG.papan.p[3]}</a></div>`:`<p class="note" style="margin-bottom:14px">Member yang balik lagi: <b>${Math.round(L.setia*100)}%</b>. ${L.setia<.85?'Leaderboard dan Liga Trekkr bisa bikin mereka betah.':''}</p>`}
 <button class="btn alt" id="copy">Salin hasil buat pamer</button></div><div class="foot"><button class="btn" id="toShop">Ke Kantor Juragan</button></div>`;
 show('report');pasangUtang($('report'));$('toShop').onclick=shop;$('ad').onclick=()=>sponsor(()=>{G.cash+=bonus;G.life+=bonus;save();hud();const a=$('ad');a.disabled=true;a.textContent='Bonus masuk. Terima kasih!';snd('cash')});
 $('copy').onclick=e=>copy(e.target,`Juragan Padel, bulan ${G.month-1}: ${G.courts} court terisi ${Math.round(R.occ*100)}%, ${n<0?'tekor':'cuan'} ${rp(Math.abs(n))}, ${Math.round(G.member)} member. Pangkat: ${RANK()}. Kamu bisa lebih kaya? https://trekkr.online/game`)}
function copy(b,t){const ok=()=>{b.textContent='Tersalin! Tempel di grup padel'},no=()=>{b.textContent=t;b.style.userSelect='text'};try{navigator.clipboard.writeText(t).then(ok,no)}catch(e){no()}}
function sponsor(done){const m=$('mbox');let s=5;m.innerHTML=`<div class="tk" style="margin:0 5px 5px 0"><h3>Main bareng tanpa ribut skor</h3><p>Pakai Trekkr Quick Match: bikin Americano atau Mexicano langsung di browser, dan ELO tiap pemain ikut dihitung. Cek ke sini.</p><a href="https://trekkr.online/quick?ref=juragan-padel" target="_blank" rel="noopener">Cek Quick Match</a><button id="cls" disabled></button></div>`;$('modal').hidden=false;const b=$('cls'),tick=()=>{b.textContent=s>0?`Bonus dalam ${s} detik`:'Ambil bonus';b.disabled=s>0;if(s-->0)setTimeout(tick,1000)};tick();b.onclick=()=>{$('modal').hidden=true;done()}}
function bust(){const o=G,S=o.bank+o.bank2>0&&o.bank+o.bank2>=o.inv?['Court disita bank.','Orang bank yang dulu cuma mau ngopi sekarang pegang kuncinya.']:o.inv>0?['Kamu dikudeta investor.','Tempatnya resmi berganti nama jadi Padel Verse. Kamu dapat 1 kaus.']:['Balik kerja kantoran.','Lapangan dibeli orang yang yakin padel nggak akan pernah jenuh. HRD menyambutmu dengan senyum.'],txt=`Lapangan padelku DIJUAL RUGI di bulan ${o.month-1}. ${o.courts} court, minus ${rp(-o.cash)}. Ada yang minat? Nego sampai jadi. https://trekkr.online/game`;
 $('report').innerHTML=`<div class="top"><div><small>Bulan ${o.month-1}</small><h2>${S[0]}</h2></div></div><div class="body"><p style="font-size:17px">${S[1]}</p><div class="struk"><div><span>Bertahan</span><span>${o.month-1} bulan</span></div><div><span>Court terakhir</span><span>${o.courts}</span></div><div class="tot"><span>Kas</span><span>${rp(o.cash)}</span></div></div><p class="note">Pengalaman pahit ada harganya: tabungan awal berikutnya lebih besar Rp50 jt.</p><br><button class="btn alt" id="copy">Salin iklan jual lapangan</button></div><div class="foot"><button class="btn" id="again">Bangkit lagi</button></div>`;
 G=fresh(o.runs+1);G.sound=o.sound;G.dseen=o.dseen;save();show('report');$('copy').onclick=e=>copy(e.target,txt);$('again').onclick=()=>{D=null;buildPage()}}
// ---------- modal & rencana bangun
let D=null;
const PRE={aman:{nm:'Aman',mobil:1,mertua:1,bank:750,inv:0,t:'bagi'},imbang:{nm:'Seimbang',mobil:1,mertua:0,bank:1250,inv:1000,t:'bagi'},nekat:{nm:'Nekat',mobil:1,mertua:1,bank:2500,inv:2000,t:'janji'}};
const tabung=()=>500+Math.min(G.runs,6)*50,dana=()=>tabung()+(D.mobil?200:0)+(D.mertua?400:0)+D.bank+D.inv;
const asG=()=>Object.assign(fresh(),{loc:D.loc,jenis:D.jenis,courts:D.n,up:D.up,parkir:D.parkir,bank:D.bank,bankP:D.bank/48,mertua:D.mertua?400:0,inv:D.inv,invT:D.inv?D.t:'',invLeft:24});
const MAKSDANA=()=>tabung()+200+400+2500+2000;
const siapD=()=>{if(!D){D={loc:'ruko',jenis:'tiongkok',n:2,atap:0,izin:1,parkir:1,up:{}};Object.assign(D,PRE.aman,{pre:'aman'})}};
const biaya=()=>COURT[D.jenis].c*D.n+(D.atap?CFG.atap*D.n:0)+CFG.dasar+(D.izin?CFG.izin:0)+sewaLahan(D.loc,D.n)*CFG.deposit+UPS.reduce((s,u)=>s+(D.up[u.k]?u.c:0),0);
// langkah 1: pilih mau membangun apa; ke: bagian yang dituju saat kembali dari halaman modal
function buildPage(ke){siapD();mode='plan';snap(buildPage);const g=Object.assign(asG(),{bank:0,mertua:0,inv:0,invT:''}),harga=Math.round(fairOf(g)/10)*10,be=impas(g,harga),b=biaya(),lebih=b-MAKSDANA(),kurang=D.modal?b-dana():0;
 const pk=(k,o,cur,f)=>`<div class="pk">${Object.entries(o).map(([i,x])=>`<button data-k="${k}" data-v="${i}" class="${String(cur)===i?'on':''}"><b>${x.n}</b><em>${f(x)}</em><span>${x.d}</span></button>`).join('')}</div>`;
 const mahal=COURT[D.jenis].p*LOC[D.loc].x>LOC[D.loc].daya;
 $('plan').innerHTML=`<div class="top"><div><small>Langkah 1 dari 3</small><h2>Mau bangun apa?</h2></div></div><div class="body">
 <p class="note" style="margin-bottom:14px">Pilih dulu impianmu. Uangnya dicari di langkah berikutnya, dan pilihan ini masih bisa diubah.</p>
 <h3 id="s-loc">Lokasi</h3>${pk('loc',LOC,D.loc,x=>'sewa '+rp(luas(D.n)*x.s/12000)+'/bln')}
 <h3 id="s-jenis">Jenis lapangan</h3>${pk('jenis',COURT,D.jenis,x=>rp(x.c)+'/court')}
 ${mahal?'<p class="note" style="margin:-8px 0 16px;color:var(--red)">Warga sekitar nggak kuat bayar tarif court semewah ini. Pilih lokasi lebih elite atau court lebih murah.</p>':''}
 <h3 id="s-n">Jumlah court</h3><div class="price"><button id="cm" aria-label="Kurangi court">-</button><div><b>${D.n} court</b><span class="note">peminat awal di sini cukup untuk ±${Math.max(2,Math.round(LOC[D.loc].minat/3.4))} court</span></div><button id="cp" aria-label="Tambah court">+</button></div><br>
 <h3 id="s-fas">Pelengkap</h3><div class="pk">
 <button data-t="atap" class="${D.atap?'on':''}"><b>Atap semua court</b><em>${rp(CFG.atap*D.n)}</em><span>Bebas drama hujan.</span></button>
 <button data-t="izin" class="${D.izin?'on':''}"><b>Izin PBG + SLF</b><em>${rp(CFG.izin)}</em><span>Tanpa ini hemat, tapi siap-siap disegel.</span></button></div>
 <h3>Fasilitas</h3><div class="pk">${UPS.filter(u=>u.fas).map(u=>`<button data-u="${u.k}" class="${D.up[u.k]?'on':''}"><b>${u.n}</b><em>${rp(u.c)}</em><span>${u.d}</span>${infoFas(u,g,.55)}</button>`).join('')}</div>
 <h3>Parkir</h3><div class="pk h3">${PARKIR.map((p,i)=>`<button data-k="parkir" data-v="${i}" class="${D.parkir===i?'on':''}"><b>${p.n}</b><em>${['Ramai','Standar','Sepi'][i]}</em></button>`).join('')}</div>
 </div><div class="foot"><div class="sum"><div>Biaya bangun<b class="${lebih>0?'bad':''}">${rp(b)}</b></div><div>${D.modal?(kurang>0?`Uangmu kurang<b class="bad">${rp(kurang)}</b>`:`Uangmu sisa<b>${rp(-kurang)}</b>`):`Biaya jalan<b>${rp(sewaLahan(D.loc,D.n)+opsOf(g)+gajiOf(g))}/bln</b>`}</div><div style="grid-column:1/-1">${lebih>0?`Kemahalan. Semua sumber uang digabung cuma ${rp(MAKSDANA())}.`:`Sebelum cicilan, court harus terisi <b style="display:inline">${Math.round(be*100)}%</b> biar nggak tekor`}</div></div>
 <button class="btn" id="nx" style="margin:0" ${lebih>0?'disabled':''}>${lebih>0?'Kurangi '+rp(lebih)+' dulu':D.modal?'Kembali ke modal':'Lanjut cari uangnya'}</button></div>`;
 keep('plan');if(ke&&$('s-'+ke))$('s-'+ke).scrollIntoView({block:'start'});const q=(s,f)=>$('plan').querySelectorAll(s).forEach(b=>b.onclick=()=>{f(b.dataset);buildPage()});
 q('[data-k]',d=>D[d.k]=isNaN(d.v)?d.v:+d.v);q('[data-t]',d=>D[d.t]=D[d.t]?0:1);q('[data-u]',d=>{D.up={...D.up};D.up[d.u]?delete D.up[d.u]:D.up[d.u]=1});
 $('cm').onclick=()=>{D.n=Math.max(2,D.n-1);buildPage()};$('cp').onclick=()=>{D.n=Math.min(CFG.maxCourt,D.n+1);buildPage()};$('nx').onclick=()=>modalPage()}
// cara menghemat: berapa paling banyak yang bisa dipotong dari tiap bagian
function hematD(){const b=biaya(),coba=x=>{const o=D;D={...D,...x};const v=b-biaya();D=o;return v},mak=L=>Math.max(0,...L.map(coba)),fas=UPS.reduce((s,u)=>s+(D.up[u.k]?u.c:0),0)+(D.atap?CFG.atap*D.n:0);
 return[['jenis','Jenis lapangan',mak(Object.keys(COURT).map(k=>({jenis:k})))],['n','Jumlah court',mak([{n:2}])],['loc','Lokasi',mak(Object.keys(LOC).map(k=>({loc:k})))],['fas','Pelengkap dan fasilitas',fas]].filter(x=>x[2]>.5)}
// langkah 2: kumpulkan uang sampai cukup untuk bangunan yang dipilih
function modalPage(){siapD();D.modal=1;mode='plan';snap(modalPage);
 const src=(on,k,n,v,d,x='')=>`<div class="src ${on?'on':''}"><b>${n}</b><em>${v}</em><span>${d}</span>${x}</div>`,mini=(k,o,cur)=>`<div class="mini">${o.map(([v,l])=>`<button data-k="${k}" data-v="${v}" class="${String(cur)===String(v)?'on':''}">${l}</button>`).join('')}</div>`;
 const g=asG(),b=biaya(),ada=dana(),sisa=ada-b,harga=Math.round(fairOf(g)/10)*10,be=impas(g,harga),ris=be<.4?'Aman':be<.6?'Menantang':be<.8?'Nekat':'Cari penyakit',tipis=sisa>=0&&sisa<60;
 $('plan').innerHTML=`<div class="top"><div><small>Langkah 2 dari 3</small><h2>Kumpulkan uangnya</h2></div></div><div class="body">
 <div class="goal" style="margin:0 0 16px"><small>${D.n} court ${COURT[D.jenis].n}, ${LOC[D.loc].n}</small><h3 style="display:flex;justify-content:space-between;gap:10px"><span>Butuh ${rp(b)}</span><span style="flex:none;color:${sisa<0?'#ff9b8f':'#5fe39a'}">${sisa<0?'Kurang '+rp(-sisa):'Cukup'}</span></h3><div class="bar"><i style="width:${lim(ada/b*100,0,100)}%;background:${sisa<0?'var(--yel)':'#2fbf78'}"></i></div>
 ${sisa<0?`<p style="margin:10px 0 8px;font-size:14px;font-weight:800">Cari uang lagi di bawah, atau kecilkan bangunannya:</p><div class="hm">${hematD().map(([k,n,v])=>`<button data-ke="${k}"><b>${n}</b><span>hemat sampai ${rp(v)}</span></button>`).join('')}</div>`:''}</div>
 <h3>Paket cepat</h3><div class="pk h3">${Object.entries(PRE).map(([k,p])=>{const o=D;D={...D,...p};const t=dana();D=o;return`<button data-pre="${k}" class="${D.pre===k?'on':''}"><b>${p.nm}</b><em>${rp(t)}</em><span style="font-weight:800;color:${t<b?'var(--red)':'#0a7a43'}">${t<b?'Kurang':'Cukup'}</span></button>`}).join('')}</div>
 <h3>Atau racik sendiri</h3><div class="pk">
 ${src(1,'','Tabungan',rp(tabung()),'Hasil bertahun-tahun nggak ngopi.')}
 ${src(D.mobil,'','Jual mobil','+Rp200 jt','Tanpa cicilan. Survei lokasi naik ojol.',mini('mobil',[[0,'Jangan'],[1,'Jual']],D.mobil))}
 ${src(D.mertua,'','Pinjam mertua','+Rp400 jt','Cicil Rp10 jt/bulan, tanpa bunga. Bunganya berupa pertanyaan.',mini('mertua',[[0,'Jangan'],[1,'Pinjam']],D.mertua))}
 ${src(D.bank,'','Pinjam bank',D.bank?'cicil '+rp(bankBln(g))+'/bln':'-','Bunga 1%/bulan dari sisa utang, 48 bulan.',mini('bank',[[0,'0'],[750,'750 jt'],[1250,'1,25 M'],[2500,'2,5 M']],D.bank))}
 ${src(D.inv,'','Cari investor',!D.inv?'-':D.t==='janji'?'bayar '+rp(invBln(g))+'/bln':'ambil '+D.inv/1000*30+'% laba',D.t==='janji'?'Janji manis: balik 1,5x dalam 24 bulan, untung atau rugi.':'Bagi hasil: kalau rugi, kamu nggak setor.',mini('inv',[[0,'0'],[1000,'1 M'],[2000,'2 M']],D.inv)+(D.inv?mini('t',[['bagi','Bagi hasil'],['janji','Janji 1,5x']],D.t):''))}
 </div></div><div class="foot"><div class="sum"><div>Terkumpul<b>${rp(ada)}</b></div><div>${sisa<0?'Kurang':'Sisa buat pembukaan'}<b class="${sisa<60?'bad':''}">${rp(Math.abs(sisa))}</b></div><div style="grid-column:1/-1">${sisa<0?'Uangnya belum cukup buat bangunan ini. Cari lagi, atau ubah bangunannya.':tipis?'Sisa kas tipis, bulan pertama biasanya belum untung.':`Cicilan ${rp(cicil(g))}/bln. Court harus terisi <b style="display:inline" class="${be>=.6?'bad':''}">${Math.round(be*100)}%</b> (${ris})`}</div></div>
 <div style="display:grid;grid-template-columns:auto 1fr;gap:10px"><button class="btn alt" id="bk" style="margin:0;padding-left:16px;padding-right:16px">Ubah bangunan</button><button class="btn" id="ok2" style="margin:0" ${sisa<0?'disabled':''}>${sisa<0?'Uang kurang':'Bangun!'}</button></div></div>`;
 keep('plan');
 $('plan').querySelectorAll('[data-pre]').forEach(b=>b.onclick=()=>{Object.assign(D,PRE[b.dataset.pre],{pre:b.dataset.pre});modalPage()});$('plan').querySelectorAll('[data-ke]').forEach(b=>b.onclick=()=>buildPage(b.dataset.ke));
 $('plan').querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>{const v=b.dataset.v;D[b.dataset.k]=isNaN(v)?v:+v;D.pre='';modalPage()});$('bk').onclick=()=>buildPage();
 $('ok2').onclick=()=>{if(sisa<0)return;const o=G;G=asG();G.runs=o.runs;G.sound=o.sound;G.dseen=o.dseen;G.courtAwal=D.n;G.up={...D.up};G.atap=D.atap;G.izin=D.izin;G.cash=sisa;G.modal=dana();G.pinjam={bank:D.bank,mertua:G.mertua,inv:D.inv,t:D.t,bunga:0,bagi:0,sejak:1};G.price=Math.round(harga/10)*10;G.month=1;save();proyek()}}
function proyek(){const M=[['Tiga bulan kemudian...','Kaca sempat terpasang terbalik. Mandor pulang kampung dua kali. Entah bagaimana, lapangannya jadi.'],['Akhirnya jadi juga','Tukang bilang "minggu depan beres" selama sebelas minggu. Minggu ke-12 dia benar.']],m=one(M);hide();mode='title';hud();ask(m[0],m[1],[['Susun rencana pembukaan',()=>{rencana();bukaTujuan(1);return null}]])}
// ---------- rencana bulanan: program dipilih sebelum bulan dibuka
const hargaBuka=k=>G.month===1&&PROG[k].cb||PROG[k].c,tetapP=k=>!PROG[k].w;
const rataPuncak=c=>{let m=0,n=0;for(let h=6;h<c;h+=.5){m+=peak(h);n++}return m/n};
// ramalan: okupansi sebulan dan member yang bertahan, dengan program yang dipilih
function ramal(L){const simpan=[G,R],c=Math.min(tutup(),G.early>0?20:24),lama=G.prog;G={...G,up:{...G.up},puas:{...puasG()},progB:Object.fromEntries([...lama.map(p=>p.k),...L].map(k=>[k,1]))};const tm=G.member,tf=G.fame;let sewa=0;R={close:c,mean:rataPuncak(c)};if(L.includes('komunitas'))G.fame+=5;if(L.includes('turnamen'))G.fame+=6;if(L.includes('academy'))G.murid=6;if(L.includes('papan'))G.papan=1;let tot=0,setia=1;
 for(let w=0;w<4;w++){G.prog=[...lama.filter(p=>tetapP(p.k)||p.left>w).map(p=>({k:p.k,left:p.left-w})),...L.filter(k=>k!=='papan'&&(tetapP(k)||w<PROG[k].w)).map(k=>({k,left:PROG[k].w-w}))];let s=0,n=0,u=0,lb=0;const T=jalan('turnamen'),penuh=T&&T.left<=1,km=jalan('komunitas'),ac=jalan('academy');
  for(let h=6;h<c;h+=.5){const D=penuh?0:butuh(h),f=penuh?1:lim(D/G.courts,0,.97),q=2.45*f/(2.45*f+.8*(1-f));s+=q;n++;lb+=Math.max(0,D-G.courts);if(!penuh)u+=q*(h<15&&jalan('promo')?.77:1)*(km?.87:1)*(ac&&h<16?.85:1)*(G.atur.pemula&&h>=11&&h<15?.85:1)*(G.up.prime&&isPrime(h)?1.25:1)}tot+=s/n;sewa+=u/n;puasMinggu(lim(lb/n/G.courts*1.5,0,1));
  if(w===0&&L.includes('influ'))G.fame+=16*.82**G.influN;if(w===1&&L.includes('komunitas'))G.member+=10;if(penuh){G.fame+=17;G.member+=5}setia*=1-kaburan();G.fame*=G.up.medsos?.955:.915;G.member+=sesi().lewat*.2;if(jalan('academy'))G.murid+=2}
 const o=tot/4,jam=G.courts*(c-6)/2,per=fasSesi(G)+parkirPer(G),sw=sewa/4*jam*G.price*.06,ps=lim(8+tm/9+tf/9,8,32),
  op=sw*(.9+(G.atur.dp?.05:0))+per*o*jam+jmlFas(G)+(jalan('academy')?G.murid*.35-PROG.academy.g:0)+(G.progB.turnamen?ps*.6+Math.min(1,.35+tf/140)*35*(.6+tf/110):0)-sewaG(G)-opsOf(G)-biayaRusak(G,o)-gajiOf(G)-biayaAturan(G)-L.reduce((s,k)=>s+hargaBuka(k),0),
  net=op-cicil(G)-(G.invT==='bagi'&&op>0?op*G.inv/1000*.3:0)-(G.owe||0)+G.cab.reduce((s,v)=>s+(v.buka?0:v.net||0),0),p=G.puas,K=rataPuas();
 [G,R]=simpan;return{o,setia,p,K,net}}
const nilaiBuka=(o,be)=>o>=Math.max(.75,be+.1)?'pecah':o>=be?'lumayan':'krik';
const biayaTetap=()=>biayaAturan(G)+sewaG(G)+opsOf(G)+gajiOf(G)+cicil(G)+(jalan('academy')?PROG.academy.g:0);
function tolak(k,L){const p=PROG[k];if(jalan(k))return tetapP(k)?'Aktif':'Masih jalan';if(G.month>1&&p.m&&G.member<p.m)return`Butuh ${p.m} member`;if(G.cd[k])return'Jeda '+Math.ceil(G.cd[k])+' mgg';if(!tetapP(k)&&pakai()+L.filter(x=>!tetapP(x)).length>=slot())return'Tim penuh';if(hargaBuka(k)>G.cash-L.reduce((s,x)=>s+hargaBuka(x),0))return'Uang kurang';return''}
function rencana(){mode='plan';R=null;if(G.month>1){if(G.newsB!==G.month){G.newsB=G.month;gambarRencana();babak();if($('modal').hidden)rencana();return}if(G.newsM!==G.month){G.newsM=G.month;gambarRencana();rivalMove();if($('modal').hidden)rencana();return}
  if(G.newsC!==G.month){G.newsC=G.month;if(G.cab.length){gambarRencana();kabarCab();return}}}gambarRencana()}
function gambarRencana(){snap(gambarRencana);const M1=G.month===1;
 const L=G.siap,c=L.reduce((s,k)=>s+hargaBuka(k),0),kas=G.cash-c,be=impas(G,G.price),ra=ramal(L),{o,setia,K,net}=ra,tetap=biayaTetap()+(L.includes('academy')?PROG.academy.g:0),kurang=o<be;
 const tip=kas<tetap?`Awas: sisa kas ${rp(kas)}, padahal biaya tetap ${rp(tetap)} tiap bulan.`:K>=66&&net<0?'Pemain senang, dompetmu tidak. Awas boncos.':net>0&&K<52?'Untung sekarang, tapi pemain mulai kesal. Bulan depan bisa sepi.':o>.93?'Court bakal penuh. Program tambahan cuma bikin antrean ngomel.':kurang?'Masih di bawah garis impas. Tambah program, atau siap nombok.':!L.length&&!pakai()?'Tanpa program, promosimu cuma doa dan status WA.':net<0?'Court cukup ramai, tapi biaya programmu memakan untungnya.':'Di atas garis impas. Sisanya tergantung pesaing dan cuaca.';
 const kartu=k=>{const p=PROG[k],on=L.includes(k),x=on?'':tolak(k,L),jln=!!jalan(k);return`<button data-b="${k}" class="${on||jln?'on':''}" aria-pressed="${on||jln}" ${x?'disabled':''}><b>${p.n}</b><em>${x||rp(hargaBuka(k))}</em><span>${p.e}${p.g?`, gaji ${rp(p.g)}/bln`:M1&&p.cb?', plus subsidi peserta umum':''}${bosanK(k)<.8?'. Pemain mulai bosan':''}</span>${sukaTeks(k)}</button>`};
 const B=G.blokL,ul=G.siapL.reduce((a,k)=>(tolak(k,a)||a.push(k),a),[]),min=B?Math.min(...B):0;
 $('plan').innerHTML=`<div class="top"><div><small>${M1?'Langkah 3 dari 3':'Sebelum buka bulan '+G.month}</small><h2>${M1?'Pembukaan':'Rencana'}</h2></div><b>${rp(G.cash)}</b></div><div class="stik">${ringkasPuas(ra.p)}</div><div class="body">
 ${targetIni()?`<p class="tr">Target: ${targetIni().d}<b>${targetIni().s(targetIni().v())}</b></p>`:''}${M1?'':kotakSaran(G.saran,2,'Saran bulan ini',1)}
 ${B?`<p class="note">Court terisi bulan lalu. Isi jam yang paling sepi.</p><div class="lalu">${['Pagi','Siang','Sore','Malam'].map((t,i)=>`<span class="${B[i]===min&&min<.8?'lo':''}">${t}<b>${Math.round(B[i]*100)}%</b></span>`).join('')}</div>`:''}
 <h3>Program bulan ini, maksimal ${slot()}</h3>${M1?'<p class="note">Program hanya bisa dipilih di awal bulan, jadi pilih yang pas dengan kasmu.</p>':ul.length&&!L.length?`<button class="btn alt" id="ulang" style="margin:8px 0 2px">Ulangi rencana bulan lalu</button>`:''}<div class="pk">${['komunitas','influ','promo','regular','turnamen'].map(kartu).join('')}</div>
 <h3>Pasang permanen</h3><div class="pk">${['papan','academy'].map(kartu).join('')}${jalan('academy')?'<button id="bubar"><b>Bubarkan academy</b><em>Hemat '+rp(PROG.academy.g)+'/bln</em><span>Muridnya pergi, pemain sedikit kecewa.</span></button>':''}</div>
 <h3>Aturan main</h3><div class="pk">${Object.entries(ATURAN).filter(([k,a])=>!a.dr||G.kenal[k]).map(([k,a])=>`<button data-at="${k}" class="${G.atur[k]?'on':''}" aria-pressed="${!!G.atur[k]}"><b>${a.n}</b><em>${a.b(G)?rp(a.b(G))+'/bln':'Gratis'}</em><span>${a.d}</span>${sukaTeks(k)}</button>`).join('')}</div>
 ${rencanaCab()}
 <h3>Tarif per jam</h3><div class="price" style="margin-bottom:16px"><button id="rm" aria-label="Turunkan tarif">-</button><div><b>Rp${G.price} rb</b><span class="note">${labelHarga()}${G.rival.length?', pesaing termurah Rp'+Math.min(...G.rival.map(v=>Math.round(v.price*(v.promo>0?.75:1))))+' rb':''}</span></div><button id="rt" aria-label="Naikkan tarif">+</button></div>
 </div><div class="foot"><div class="sum s4"><div>Program<b>${rp(c)}</b></div><div>Terisi<b class="${kurang?'bad':''}">±${Math.round(o*20)*5}%</b><span class="note">impas ${Math.round(be*100)}%</span></div><div>Puas<b class="${K<50?'bad':''}">±${Math.round(K)}%</b><span class="note">balik lagi ${Math.round(setia*100)}%</span></div><div>${net<0?'Tekor':'Sisa'}<b class="${net<0?'bad':''}">±${rp(Math.abs(Math.round(net/5)*5))}</b><span class="note">bulan ini</span></div><div style="grid-column:1/-1;font-weight:800">${tip}</div></div>
 <button class="btn" id="buka" style="margin:0">${M1?'Gunting pita':'Buka bulan '+G.month}${L.length?`, ${L.length} program`:M1?' tanpa program':''}</button></div>`;
 keep('plan');save();$('plan').querySelectorAll('[data-b]').forEach(b=>b.onclick=()=>{const k=b.dataset.b;G.siap=L.includes(k)?L.filter(x=>x!==k):[...L,k];snd('pok');rencana()});
 $('plan').querySelectorAll('[data-at]').forEach(b=>b.onclick=()=>{const k=b.dataset.at;G.atur[k]=G.atur[k]?0:1;snd('pok');rencana()});pasangKeb();if($('bubar'))$('bubar').onclick=()=>{const b=$('bubar');if(!b.dataset.y){b.dataset.y=1;b.querySelector('b').textContent='Yakin? Ketuk lagi';return}G.prog=G.prog.filter(q=>q.k!=='academy');G.murid=0;rate(-.1);snd('bad');rencana()};const tf=v=>{G.price=lim(G.price+v,100,700);snd('pok');rencana()};$('rm').onclick=()=>tf(-10);$('rt').onclick=()=>tf(10);if($('ulang'))$('ulang').onclick=()=>{G.siap=ul;snd('pok');rencana()};
 $('buka').onclick=()=>{G.buka=1;startRound();for(const k of L)mulai(k);G.siapL=L.filter(k=>!tetapP(k));G.siap=[];if(M1)say(L.length?'Pita digunting. Rombongan pertama langsung cari spot foto.':'Pita digunting. Tepuk tangan dari Mas Udin, sendirian.');tray();hud();pasar()}}
const keepT={f:null,y:0};
function snap(f){const b=$('plan').querySelector('.body');keepT.y=b&&!$('plan').hidden&&keepT.f===f?b.scrollTop:0;keepT.f=f}
function keep(id){const y=keepT.y;show(id);$(id).querySelector('.body').scrollTop=y}
// ---------- kantor
const labelHarga=()=>{const f=G.price/fair();return f<.8?'Kemurahan':f<1.08?'Pas':f<1.3?'Agak mahal':'Kemahalan'};
function shop(){mode='shop';R=null;const h=hypeOf(G.month),cc=courtCost(),be=impas(G,G.price),s=pangsa(),top=$('shop').querySelector('.body')?.scrollTop||0;
 $('shop').innerHTML=`<div class="top"><div><small>Bulan ${G.month}, pangkat ${RANK()}</small><h2>Kantor Juragan</h2></div><b>${rp(G.cash)}</b></div><div class="body">${kartuTarget()}${kartuUtang()}<h3>Ekspansi</h3>
 <p class="note" style="font-size:15px">Garis impas: court terisi <b>${Math.round(be*100)}%</b>. Tren padel: <b>${hypeName(h)}</b>${h<.85?'. Banyak yang jual rugi, harga court diskon 30%!':'.'}</p>
 ${G.courts<CFG.maxCourt?`<div class="goal"><h3>Court ${G.courts+1}: ${rp(cc)}</h3><div class="bar"><i style="width:${lim(G.cash/cc*100,0,100)}%"></i></div><ul class="cek"><li class="${G.occL>=.75?'ya':''}">Court ramai: terisi ${Math.round(G.occL*100)}%, sebaiknya 75%</li><li class="${G.netL>0?'ya':''}">Bulan lalu untung</li><li class="${G.cash-cc>=2*biayaTetap()?'ya':''}">Sisa kas cukup 2 bulan (${rp(2*biayaTetap())})</li></ul><p style="font-size:14px;margin-top:8px;font-weight:800;color:var(--yel)">${G.cash>=cc&&G.occL>=.75&&G.netL>0&&G.cash-cc>=2*biayaTetap()?'Waktunya ekspansi!':'Tiga centang hijau berarti aman ekspansi.'} Garis impas jadi ${Math.round(impas({...G,courts:G.courts+1},G.price)*100)}%.</p><button class="btn yel" id="bc" style="margin-top:12px">${G.cash>=cc?'Bangun sekarang':'Kurang '+rp(cc-G.cash)}</button>${maks2()?`<button class="btn alt" data-utang>Pinjam bank sampai ${rp(maks2())}</button>`:''}</div>`:'<div class="goal"><h3>Pusat penuh, enam court. Saatnya melirik kota lain.</h3></div>'}
 ${bagianCab()}${kartuBabak()}
 <h3>Peta persaingan</h3><div style="margin:4px 0 18px"><div class="riv" style="--c:#1667c7"><b>Kamu, ${Math.round(s.me*100)}% pengunjung</b><em>Rp${G.price} rb</em><span>Pemain puas ${Math.round(rataPuas())}%, ${nFas()} fasilitas, ${Math.round(G.member)} member. Tarif: ${labelHarga().toLowerCase()}.</span></div>${G.rival.map((v,i)=>`<div class="riv" style="--c:${v.col}"><b>${v.n}, ${Math.round(s.rv[i]*100)}%</b><em>Rp${Math.round(v.price*(v.promo>0?.75:1))} rb</em><span>${v.promo>0?'Lagi banting harga. ':''}${v.fas} fasilitas. ${v.hp<3?'Kabarnya mulai telat bayar listrik.':v.d}</span></div>`).join('')||'<p class="note" style="padding-top:9px">Belum ada pesaing. Nikmati selagi bisa.</p>'}</div>
 <h3>Parkir</h3><div class="pk h3">${PARKIR.map((p,i)=>`<button data-p="${i}" class="${G.parkir===i?'on':''}"><b>${p.n}</b><em>${['Ramai','Standar','Sepi'][i]}</em></button>`).join('')}</div>
 <h3>Fasilitas dan orang</h3>${UPS.map(u=>`<div class="it"><div><b>${u.n}</b><p>${u.d}</p>${infoFas(u,G,G.occL||.5)}${sukaTeks(u.k)}</div><button data-u="${u.k}" ${G.up[u.k]||G.cash<u.c?'disabled':''}>${G.up[u.k]?'Punya':rp(u.c)}</button></div>`).join('')}
 </div><div class="foot"><button class="btn" id="go">Susun rencana bulan ${G.month}</button></div>`;
 show('shop');$('shop').querySelector('.body').scrollTop=top;hud();save();pasangCab();pasangBabak();$('go').onclick=()=>{G.siap=[];rencana()};
 $('shop').querySelectorAll('[data-p]').forEach(b=>b.onclick=()=>{G.parkir=+b.dataset.p;shop()});pasangUtang($('shop'));
 if($('bc'))$('bc').onclick=()=>{if(G.cash<cc)return;G.cash-=cc;G.kondisi=(G.kondisi*G.courts+100)/(G.courts+1);G.courts++;nama(6);snd('seru');shop()};
 $('shop').querySelectorAll('[data-u]').forEach(b=>b.onclick=()=>{const u=UPS.find(x=>x.k===b.dataset.u);if(G.up[u.k]||G.cash<u.c)return;G.cash-=u.c;G.up[u.k]=1;snd('cash');shop()})}
// ---------- tampilan
function hide(){$('app').className='';for(const i of['title','plan','shop','report','modal'])$(i).hidden=true}
function show(i){hide();$(i).hidden=false;if(i!=='shop')$(i).querySelector('.body')?.scrollTo(0,0)}
function hud(){$('cash').textContent=rp(G.cash);$('cash').style.color=G.cash<0?'#ff8b8b':'';$('ok').textContent=(R&&R.tot?Math.round(R.busy/R.tot*100):0)+'%';$('rate').textContent=Math.round(rataPuas())+'%';panelPuas();panelTarget();panelUtang();$('mb').textContent=Math.round(G.member);$('wchip').hidden=G.loc!=='permukiman'||mode!=='play';const w=$('wg');w.style.width=G.warga+'%';w.style.background=G.warga>65?'#e3222b':G.warga>40?'#ffc91f':'#2fbf78';$('tv').textContent='Rp'+G.price+' rb';$('tl').textContent=labelHarga()}
let hintT=0;function hint(t,s=0){$('hint').textContent=t;hintT=s}
const say=t=>{$('say').textContent=t};
$('queue').addEventListener('click',e=>{if(!R||mode!=='play')return;const b=e.target.closest('[data-k]');if(b)buka(b.dataset.k);else if(e.target.closest('#kas'))bukaKas()});
cv.addEventListener('pointerdown',e=>{if(mode!=='play'||!R||paused)return;const r=cv.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
 if(R.van){const p=P(...VAN());if(Math.abs(x-p[0])<38&&y<p[1]+14&&y>p[1]-U*6-16){snd('pel');if(--R.van<=0){R.van=0;say('Tukang parkir liar mundur teratur. Terus, terus, op!')}return}}
 if(G.papan){const[a,b]=PAPAN(),p=P(a+2.8,b,4.5);if(Math.abs(x-p[0])<30&&Math.abs(y-p[1])<U*4+14)return bukaPapan()}
 const i=hitCourt(x,y);if(i<0)return;const c=R.courts[i];if(!c)return hint('Kavling dijual. Beli di Kantor Juragan akhir bulan',2.5);if(c.st==='fix'){perbaiki(c,i);snd('pel')}});
const tarif=v=>{G.price=lim(G.price+v,100,700);hud();pasar();snd('pok')};$('tm').onclick=()=>tarif(-10);$('tp').onclick=()=>tarif(10);
$('puas').onclick=bukaPuas;$('tgt').onclick=()=>bukaTujuan();$('dompet').onclick=()=>{if(mode==='play')bukaUtang()};$('spd').onclick=()=>{speed=speed===1?2:speed===2?3:1;$('spd').textContent=speed+'x'};
$('mute').onclick=()=>{G.sound=!G.sound;$('mute').textContent=G.sound?'Suara':'Senyap'};$('mute').textContent=G.sound?'Suara':'Senyap';
function jeda(v){if(mode!=='play')return;beku=v;$('pause').textContent=beku?'Lanjut':'Jeda';hint(beku?'Dijeda. Tarif tetap bisa diatur':'')}
$('pause').onclick=()=>jeda(!beku);document.addEventListener('visibilitychange',()=>{if(document.hidden)jeda(true)});
$('cont').hidden=!(store.get()&&G.month>0);$('cont').onclick=()=>G.month===1&&!G.buka?rencana():shop();$('new').textContent=$('cont').hidden?'Mulai bisnis':'Mulai dari nol';
let sure=false;$('new').onclick=()=>{if(!$('cont').hidden&&!sure){sure=true;$('new').textContent='Yakin? Ketuk lagi untuk hapus progres';return}const s=G.dseen;G=fresh(G.runs);G.dseen=s;D=null;buildPage()};
if(!$('cont').hidden)$('new').classList.add('alt');
let last=0,hudT=0;function loop(t){const dt=last?Math.min(.05,(t-last)/1000):0;last=t;
 if(mode==='play'&&R&&!paused){if(!beku)for(let i=0;i<speed&&mode==='play'&&!paused;i++)step(dt);if(hintT>0&&(hintT-=dt)<=0)hint('');
  if(mode==='play'){const h=Math.floor(R.hour);$('when').textContent=`Bulan ${G.month}, mgg ${R.week+1}, ${String(h).padStart(2,'0')}.00`;$('day').firstElementChild.style.transform=`scaleX(${Math.min(1,R.t/R.end)})`;
   if((hudT+=dt)>.4){hudT=0;hud();pasar();if(kunci()!==trayKey)tray();arusKas()}}}
 if(mode==='play'||mode==='title'||mode==='lihat')adegan(beku||paused?0:dt||.016);requestAnimationFrame(loop)}
new ResizeObserver(fit).observe($('stage'));fit();hud();pasar();$('when').textContent=`Bulan ${G.month}`;requestAnimationFrame(loop);
