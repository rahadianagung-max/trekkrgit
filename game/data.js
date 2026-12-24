// Semua isi & angka game ada di sini. Uang dalam satuan juta rupiah.
const CFG={minggu:13,debtLimit:-150,maxCourt:6,tim:2, // minggu: detik per minggu, 1 bulan = 4 minggu; tim: program barengan
 dasar:200,atap:300,izin:75,deposit:3,ops:[25,14]}; // ops: tetap + per court, per bulan
// sewa: ribu/m2/tahun, tutup: jam, minat: sesi/hari, daya: tarif tertinggi yang wajar (ribu/jam), bising: kecepatan warga marah
const LOC={
 permukiman:{n:'Permukiman',s:155,tutup:22,minat:8.5,x:1.05,daya:240,bising:1,ops:.72,d:'Sewa dan upah murah, tetangga galak. Tutup jam 10 malam.'},
 ruko:{n:'Kawasan ruko',s:500,tutup:24,minat:9.5,x:1.06,daya:320,bising:.3,d:'Serba tengah. Buka sampai jam 12 malam.'},
 strategis:{n:'Lokasi strategis',s:850,tutup:24,minat:14,x:1.25,daya:480,bising:.15,d:'Ramai dan elite. Sewanya bikin sesak napas.'}};
const COURT={ // c: juta per court, p: tarif wajar ribu/jam, rusak: peluang rusak tiap selesai main, mutu: rating alami
 lokal:{n:'Rakitan lokal',c:400,mutu:3.5,p:200,rusak:.045,suka:.85,d:'Dilas Pak Slamet. Kadang bautnya sisa tiga. Paling sering rusak.'},
 tiongkok:{n:'Impor Tiongkok',c:500,mutu:4,p:250,rusak:.014,suka:1,d:'Harga waras. Manualnya hasil terjemahan otomatis.'},
 spanyol:{n:'Impor Spanyol',c:1000,mutu:4.5,p:350,rusak:.003,suka:1.2,d:'Paling disukai. Jarang rusak, tapi sekali rusak mahal.'}};
// kerusakan court: nama dan biaya dasar (juta), dikali RUSAKX sesuai jenis court; makin sering muncul di daftar, makin sering terjadi
const RUSAK=[['Baut lepas',2],['Baut lepas',2],['Net sobek',3],['Net sobek',3],['Lampu mati',4],['Rumput sobek',6],['Kaca retak',10]],RUSAKX={lokal:.8,tiongkok:1,spanyol:1.6};
const PARKIR=[{n:'Gratis',v:0,suka:1.08},{n:'Rp10 rb',v:.6,suka:1},{n:'Rp25 rb',v:1.5,suka:.86}];
const luas=n=>400*n+200, sewaLahan=(l,n)=>luas(n)*LOC[l].s/12000;
const TIERS=[ // rentang ELO mengikuti tier Trekkr
 {n:'Beginner',c:'#0b8a4d',lo:400,hi:899},{n:'Bronze',c:'#a9551c',lo:1500,hi:1799},
 {n:'Silver',c:'#5f7288',lo:2100,hi:2499},{n:'Gold',c:'#a87800',lo:2500,hi:2999}];
// size: berapa orang; tier: bobot level asli; lie: peluang ngibul
const FOLK=[
 {n:'Bapak Kompetitif',size:[1],tier:[5,4,1,0],lie:.55,up:1,h:'bald',hc:'#2b2b2b',sk:'#c98d5e',q:['Raket 7 juta, servis masih nyangkut.','Saya mainnya pakai strategi, bukan lari.']},
 {n:'Anak SCBD',size:[1,2],tier:[4,5,2,0],lie:.3,up:1,h:'short',hc:'#1d1a1a',sk:'#e0ac7e',q:['Abis meeting, gas satu match.','Ini networking, bukan olahraga.']},
 {n:'Geng Arisan',size:[2,2,4],tier:[7,2,0,0],lie:.1,up:1,h:'hijab',hc:'#d9487d',sk:'#dba377',q:['Yang penting fotonya dulu.','Skornya berapa? Nggak tahu, seru aja.']},
 {n:'Mantan Tenis',size:[1],tier:[0,1,5,4],lie:.75,up:0,h:'cap',hc:'#ffffff',sk:'#b97a4b',q:['Baru pertama kali kok. (Bohong.)','Padel itu gampang ya ternyata.']},
 {n:'Selebgram',size:[2],tier:[7,3,0,0],lie:.3,up:1,h:'long',hc:'#6b3a1f',sk:'#edbd93',q:['Guys, kita lagi di hidden gem.','Lighting-nya kurang estetik ya Kak.']},
 {n:'Bocil Akademi',size:[1],tier:[0,2,5,4],lie:.4,up:0,h:'cap',hc:'#e3222b',sk:'#cf9768',q:['Om, mau pemanasan dulu?','Papa aku yang bayar.']},
 {n:'Pasutri',size:[2],tier:[4,5,2,1],lie:.15,up:1,h:'long',hc:'#231a17',sk:'#d49c6e',q:['Jangan teriak-teriak ya, Mas.','Kalau kalah, tidur di sofa.']},
 {n:'Anak Kos',size:[1,2],tier:[5,4,2,0],lie:.2,up:0,h:'short',hc:'#2a1c14',sk:'#bd8052',q:['Patungan ya, aku transfer tanggal 1.','Air minumnya gratis kan, Bang?']},
 {n:'Founder Startup',size:[1],tier:[5,4,1,0],lie:.5,up:1,h:'short',hc:'#3a3a3a',sk:'#e3b083',q:['Kita belum profit, tapi growth.','Lapangan ini bisa di-scale nggak?']},
 {n:'Tim HRD',size:[2,4],tier:[6,3,1,0],lie:.1,up:0,h:'hijab',hc:'#1667c7',sk:'#d8a075',q:['Team building wajib, lembur tetap.','Kita ini keluarga.']}];
const HYPE=[1,1,1.05,1.1,1.15,1.2,1.2,1.1,1,.88,.78,.75,.82,.92];
const hypeOf=m=>HYPE[(m-1)%HYPE.length];
const hypeName=h=>h>=1.1?'Booming':h>=.95?'Stabil':h>=.85?'Mulai jenuh':'Perang harga';
// c: modal, g: biaya/bulan, m: hasil per sesi main, f: hasil tetap/bulan, fas: bisa dibangun sejak awal
const UPS=[
 {k:'kafe',n:'Coffee shop',c:150,g:6,m:1.1,fas:1,col:'#7a4a2b',d:'Kopi susu 45 ribu. Makin ramai court, makin laku.'},
 {k:'toko',n:'Toko alat padel',c:200,g:5,m:1.2,b:g=>g.member*.08,fas:1,col:'#e3222b',d:'Jual raket dan bola. Makin banyak member, makin laku. Raket baru dipercaya bisa mengganti latihan.'},
 {k:'gym',n:'Gym kecil',c:180,g:4,b:()=>15,fas:1,col:'#14213d',d:'Iuran member tetap masuk, orangnya jarang. Siang ikut ramai.'},
 {k:'fisio',n:'Fisioterapi',c:120,g:5,m:1.1,b:g=>g.progB&&(g.progB.regular?4:0)+(g.progB.turnamen?6:0)||0,fas:1,col:'#0b8a4d',d:'Pasien datang dari court sendiri. Liga dan turnamen bikin antrean lutut.'},
 {k:'wc',n:'Kamar mandi mewah',c:100,g:2,fas:1,col:'#5aa9d6',d:'Tanpa pemasukan, tapi tarif wajarmu naik 10%. Closetnya pintar.'},
 {k:'manajer',n:'Manajer event',c:40,g:8,d:'Bisa menjalankan 3 program sekaligus. Kerjanya di tiga grup WA berbeda.'},
 {k:'medsos',n:'Mbak Admin medsos',c:20,g:5,d:'Nama tempatmu lebih lambat dilupakan orang. Caption-nya selalu pakai "kak".'},
 {k:'udin',n:'Mas Udin, teknisi',c:20,g:4,d:'Court rusak langsung dibetulkan, biayanya separuh. Alat utamanya lakban.'},
 {k:'tunggu',n:'Ruang tunggu + AC',c:40,g:1,d:'Pengunjung nggak ngomel saat court penuh. Colokan cuma satu.'},
 {k:'prime',n:'Harga jam prime',c:30,g:0,d:'Tarif naik 25% jam 17.00-21.00. Idenya dari ojol pas hujan.'},
 {k:'redam',n:'Peredam suara',c:90,g:0,d:'Emosi warga naik 65% lebih lambat. Bunyi "pok" jadi "puk".'},
 {k:'neon',n:'Neon "Good Vibes Only"',c:35,g:1,d:'Pengunjung naik 8%. Vibes tidak dijamin.'}];
const EVENTS=[ // when: syarat muncul; tiap pilihan mengembalikan kalimat hasil
 {k:'parkir',first:1,t:'Tukang parkir liar muncul',b:'"Mundur, terus, kiri dikit, op!" Tidak ada yang menyuruh dia. Pelanggan bayar dua kali dan mulai cemberut.',when:()=>G.month>1&&!G.liar,
  o:[['Usir',()=>{G.liar='usir';return'Dia pergi, tapi matanya bilang akan kembali. Kalau muncul lagi di jalan, ketuk orangnya.'}],['Bayar jatah Rp6 jt/bulan',()=>{G.liar='jatah';return'Damai. Ini resmi jadi biaya tidak resmi.'}],['Angkat jadi pegawai (Rp5 jt/bulan)',()=>{G.liar='pegawai';rate(.08);return'Dikasih rompi dan ID card. Hasil parkir naik 40%, dia menangis haru.'}]]},
 {k:'jam8',first:1,t:'Aturan baru: tutup jam 8 malam',b:'Lapangan dekat permukiman wajib tutup pukul 20.00. Jam paling cuan kamu ada di sana.',when:()=>G.loc==='permukiman'&&G.month>4&&!G.jam8,
  o:[['Patuh',()=>{G.jam8=1;warga(-40);return'Mulai bulan depan tutup jam 20.00. Warga kirim pisang goreng.'}],['Lobi + peredam (Rp60 jt)',()=>{G.jam8=2;G.up.redam=1;money(-60);return'Kamu dapat kelonggaran sampai jam 21.00. Jangan ditanya caranya.'}]]},
 {k:'mertua',t:'Makan malam di rumah mertua',b:'"Uang Ibu gimana, Nak? Bukan nagih lho. Cuma tanya. Tiap hari."',when:()=>G.mertua>0,
  o:[['Bayar ekstra Rp20 jt',()=>{const b=Math.min(20,G.mertua);G.mertua-=b;money(-b);return'Kamu dibolehkan nambah rendang.'}],['Alihkan ke topik cucu',()=>{rate(-.03);return'Salah topik. Makan malamnya jadi tiga jam.'}]]},
 {k:'bank',t:'Orang bank mampir',b:'Dia bilang cuma mau ngopi. Dia juga memotret court dari empat sudut, seperti mau dijual.',when:()=>G.bank>0,
  o:[['Traktir kopi dan tunjukkan laporan',()=>{money(-1);if(G.rating>=4)return'"Bagus, Pak/Bu. Mau tambah limit?" Kamu lari pelan-pelan.';return'Dia mengangguk sambil mencatat. Catatannya panjang.'}],['Pura-pura jadi pelanggan',()=>'Dia tetap manggil nama lengkapmu. Dengan gelar.']]},
 {k:'invmtg',t:'Investor minta rapat dadakan',b:'"Aku lihat di TikTok, padel sebelah pakai robot. Kita kapan? Oh iya, nama tempatnya ganti jadi Padel Verse ya."',when:()=>G.inv>0,
  o:[['Ganti nama demi modal',()=>{rate(-.08);money(25);return'Investor senang dan nambah Rp25 jt. Pelanggan nyasar.'}],['Kirim grafik yang naik',()=>'Sumbu Y-nya tidak ditulis. Dia puas sekali.']]},
 {k:'stok',t:'Stok raket nyangkut',b:'40 raket warna salmon belum laku. Katanya bulan lalu salmon lagi tren.',when:()=>G.up.toko,
  o:[['Obral',()=>{money(-8);rate(.05);return'Habis dalam sehari. Sekarang semua orang nanya warna salmon.'}],['Sebut "limited edition"',()=>{money(18);return'Harganya naik 30% dan langsung diantre reseller.'}]]},
 {k:'refund',t:'Kalah, minta refund',b:'Seorang bapak kalah 0-6 dan yakin penyebabnya adalah angin. Ini lapangan berkaca.',
  o:[['Refund setengah',()=>{money(-5);rate(.06);return'Bintang lima: "Anginnya masih salah, tapi adminnya ramah."'}],['Kasih kaca buat ngaca',()=>{rate(-.08);return'Dia nulis ulasan 14 paragraf. Ada daftar pustakanya.'}]]},
 {k:'investor',t:'Pinjaman dari grup WA',b:'"Bro, padel itu nggak akan pernah jenuh. Aku pinjemin 50 juta, kamu balikin 70 kapan-kapan."',
  o:[['Ambil duitnya',()=>{money(50);G.owe=(G.owe||0)+14;return'Kas +Rp50 jt. Lima bulan ke depan dipotong Rp14 jt per bulan.'}],['Tolak halus',()=>'Dia akhirnya buka kedai mochi. Tutup hari Kamis.']],when:()=>!G.owe},
 {k:'pejabat',t:'Rombongan pejabat mau main',b:'Ajudan: "Bapak mau main sore ini. Gratis ya, nanti Bapak foto di sini. Kuitansinya tetap dibuat, ditulis dua kali lipat."',
  o:[['Bayar sesuai tarif, kuitansi asli',()=>{money(9);rate(.05);return'Mereka bayar. Ajudannya kaget sendiri.'}],['Kasih gratis, tanpa kuitansi',()=>{money(-9);warga(-15);return'Fotonya dipajang. Warga mendadak sungkan protes.'}]]},
 {k:'tujuhbelas',t:'Proposal dari karang taruna',b:'Isinya: lomba balap karung, konsumsi, dan pos "dan lain-lain" sebesar 80 persen.',
  o:[['Sumbang Rp5 jt',()=>{money(-5);warga(-30);return'Nama lapangan masuk spanduk, salah ketik: "Juragan Pedal".'}],['Sumbang doa',()=>{warga(15);return'Doanya diterima. Motormu nggak dapat parkir seminggu.'}]]},
 {k:'raketpatah',t:'Raket 7 juta patah',b:'Dibanting ke kaca. Pemiliknya bilang kaca kamu "terlalu keras untuk ukuran kaca".',
  o:[['Ganti separuh',()=>{money(-4);rate(.05);return'Dia beli raket baru, 9 juta. Tetap nyangkut di net.'}],['Tunjuk aturan di dinding',()=>{rate(-.04);return'Ternyata aturannya ketutup neon. Tapi kamu tetap menang.'}]]},
 {k:'kopi',t:'Harga kopi diprotes',b:'"Kopi susu 45 ribu? Di warung sebelah 5 ribu, dapat kursi sama gosip."',
  o:[['Turunkan sedikit',()=>{money(-3);rate(.08);return'Pelanggan senang. Barista menangis pelan.'}],['Ganti nama jadi "Iberian Latte"',()=>{money(8);return'Sekarang laku 55 ribu. Orangnya yang protes tadi beli dua.'}]],when:()=>G.up.kafe},
 {k:'foto',t:'Sesi foto 40 menit',b:'Satu rombongan sudah pesan court, tapi belum memukul satu bola pun. Golden hour, katanya.',
  o:[['Jual paket foto Rp10 jt',()=>{money(10);return'Laris. Ada yang pesan court khusus buat foto LinkedIn.'}],['Suruh main',()=>{rate(-.04);return'Mereka main tiga poin, lalu minum. Total kalori: minus.'}]]},
 {k:'listrik',t:'Listrik padam sekompleks',b:'Lampu mati pas match point. Kedua tim mengaku menang.',
  o:[['Sewa genset Rp7 jt',()=>{money(-7);rate(.06);return'Terang lagi. Genset-nya lebih berisik dari padel.'}],['Main pakai senter HP',()=>{rate(-.05);return'Bola hilang empat. Satu ditemukan di dalam tas.'}]]},
 {k:'grup',t:'Drama grup WhatsApp member',b:'Ada 214 pesan belum dibaca. Pokok masalahnya: siapa yang belum bayar patungan Rp62.500.',
  o:[['Kamu talangi',()=>{money(-1);rate(.05);return'Grup damai. Besoknya semua orang "lupa" bayar.'}],['Mute setahun',()=>{return'Keputusan bisnis terbaikmu bulan ini.'}]]}];
const HEAD={rugi:['Masih tahap bakar uang','Investor menyebutnya "learning"'],biasa:['Lumayan, bisa bayar listrik','Cuan tipis, gengsi tebal'],bagus:['Cuan! Tetangga mulai curiga','Mulai dipanggil "Bos"'],gila:['Sultan padel telah lahir','Pajak ingin tahu lokasi Anda']};

// ---------- program operator. c: modal, w: lama (minggu), cd: jeda, m: syarat member
// cb: biaya versi pembukaan (tanpa syarat member, jadi peserta umum disubsidi)
const PROG={
 komunitas:{n:'Undang komunitas',s:'Komunitas',c:8,w:1.5,cd:1,col:'#0b8a4d',d:'Court langsung ramai dan sebagian jadi member. Mereka minta diskon 30%, sudah tradisi.',e:'Ramai cepat, member naik'},
 influ:{n:'Undang influencer',s:'Influencer',c:25,w:1,cd:2,col:'#d9487d',d:'Bisa viral, bisa juga dia malah posting restoran sebelah. Makin sering diundang, makin basi.',e:'Untung-untungan, nama naik'},
 promo:{n:'Promo jam sepi',s:'Promo siang',c:3,w:2,cd:.5,col:'#c98a00',d:'Diskon 25% sebelum jam 15.00. Pekerja kantoran mendadak punya "meeting di luar".',e:'Mengisi pagi dan siang'},
 regular:{n:'Liga Mingguan Trekkr',s:'Liga Trekkr',c:10,cb:18,w:4,cd:0,m:15,col:'#090d14',d:'Malam liga tiap minggu, lawannya selevel, klasemennya berubah terus. Yang kalah pasti balik minggu depan, demi harga diri.',e:'Malam ramai tiap minggu, pemain jadi loyal',
  p:['Liga ini pakai Trekkr League','Makanya lawannya selevel: mainnya per divisi tiap minggu, dan ELO bergerak setiap match. Mau bikin di lapanganmu? Cek ke sini.','https://liga.trekkr.online/?ref=juragan-padel','Cek Trekkr League']},
 papan:{n:'Pasang Trekkr Leaderboard',s:'Leaderboard',c:15,w:0,cd:0,col:'#ff5900',d:'Layar peringkat di tengah lapangan. Semua bilang "cuma main santai", lalu pulangnya foto layar.',e:'Pemain balik lagi, tidak gampang pindah ke pesaing',
  p:['Leaderboard ini pakai Trekkr','Makanya nggak ada yang bisa ngaku-ngaku: ranking ELO ter-update otomatis tiap match tercatat. Penasaran levelmu? Cek ke sini.','https://trekkr.online/rankings?ref=juragan-padel','Cek ranking Trekkr']},
 academy:{n:'Padel academy',s:'Academy',c:30,w:0,cd:0,g:12,col:'#1667c7',d:'Kelas rutin pagi dan siang. Murid bayar bulanan, lalu pelan-pelan jadi member. Gaji coach Rp12 jt/bulan.',e:'Mengisi siang, mencetak member',
  p:['Academy ini pakai Trekkr Academy','Makanya muridnya betah. Mau latihan padel sungguhan, bukan cuma lewat game? Cek ke sini.','https://academy.trekkr.online/?ref=juragan-padel','Cek Trekkr Academy']},
 turnamen:{n:'Buat turnamen',s:'Turnamen',c:45,cb:70,w:2,cd:4,m:50,col:'#e3222b',d:'Seminggu promosi, seminggu tanding. Court dipakai penuh tanpa sewa, tapi nama dan sponsor datang.',e:'Nama melonjak, bisa dapat sponsor',
  p:['Turnamen ini pakai turnamenpadel.com','Makanya lebih pro dan lancar. Mau bikin turnamen beneran? Ya pakai ini juga.','https://turnamenpadel.com/?ref=juragan-padel','Cek turnamenpadel.com']}};
const RIVAL=[
 {n:'Padel Kita Bersama Jaya',s:'PKBJ',x:.88,q:.95,col:'#e3222b',d:'Jagonya perang harga. Brosurnya sampai ke kamar mandimu.'},
 {n:'Smash & Sip Club',s:'Smash & Sip',x:1.12,q:1.2,col:'#7a4fd0',d:'Fasilitasnya mewah. Handuknya lebih tebal dari dompetmu.'},
 {n:'Padel Bu Hajjah',s:'Bu Hajjah',x:.8,q:1,col:'#0b8a4d',d:'Murah, bersih, dan ada soto. Lawan paling berat.'},
 {n:'Court Kripto',s:'Court Kripto',x:1.05,q:1.05,col:'#c98a00',d:'Bayarnya boleh pakai koin. Koinnya turun tiap Selasa.'}];
const TIM=['Smash Bro','Geng Arisan 2','Papa Muda FC','Tim Kaca Mata','Lob Terus','HRD United','Netizen','Bapak Kaos Kutang'];
// ---------- hasil pembukaan (dinilai akhir bulan 1): f nama, r rating, m member
const BUKA={pecah:{n:'Pembukaan PECAH',f:12,r:.15,m:10,d:'Satu kota membahas tempatmu. Termasuk mantan yang dulu bilang bisnis ini nggak jelas.'},
 lumayan:{n:'Pembukaan lumayan',f:3,r:0,m:3,d:'Ada yang datang, ada yang cuma foto karangan bunga. Fondasinya sudah ada.'},
 krik:{n:'Pembukaan krik-krik',f:-8,r:-.2,m:0,d:'Yang datang keluarga, tukang, dan satu orang nyasar cari toilet. Bulan depan harus lebih niat.'}};
// drama khusus bulan pembukaan
const BUKA_EV=[
 {t:'Pejabat mau ikut gunting pita',b:'Ajudannya telepon. Bapak datang 20 menit, pidatonya 50 menit, court harus kosong.',o:[
  ['Silakan, Pak',()=>{nama(7);R.courts.forEach(c=>{c.st='seal';c.t=2.5;c.players=[]});return'Pidatonya soal voli. Tapi fotonya masuk koran, namamu ikut naik.'}],
  ['Tolak halus, kirim nasi kotak (Rp2 jt)',()=>{money(-2);return'Nasi kotaknya diterima. Undangannya "dicatat dulu".'}]]},
 {t:'Tetangga kirim 40 karangan bunga',b:'Trotoar hilang. Salah satunya bertulisan "Turut Berduka Cita", kemungkinan salah kirim.',o:[
  ['Pajang semua',()=>{nama(4);warga(6);return'Ramai difoto orang. Tukang bakso pindah jalur sambil mengumpat.'}],
  ['Jual ulang ke gedung nikah (+Rp3 jt)',()=>{money(3);return'Pengantinnya bingung kenapa ada ucapan "Semoga smash-nya lancar".'}]]},
 {t:'Teman SMA minta main gratis',b:'"Kan baru buka, itung-itung ngeramein." Mereka datang 23 orang, yang kamu kenal dua.',o:[
  ['Kasih, itung-itung promosi (Rp4 jt)',()=>{money(-4);G.member+=5;return'Lima orang jadi member. Sisanya minta minum juga.'}],
  ['Teman ya teman, bayar ya bayar',()=>{rate(-.05);return'Grup alumni mendadak hening. Kamu dikeluarkan, lalu dimasukkan lagi karena reuni butuh sponsor.'}]]}];
