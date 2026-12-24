// ---------- drama pemain: kejadian sehari-hari di lapangan, keputusan juragan mengubah kepuasan tiap kelompok
// p: [pemula, kompetitif, sosial, kantoran], c: uang (juta), a: jadi aturan tetap, f: efek lain
Object.assign(RASA,{cctv:[4,2,4,6],wasit:[-3,8,-3,1],ontime:[-3,6,-7,5],senyap:[6,-8,-2,4],oren:[5,-4,8,-2],host:[5,2,-4,4],asap:[5,-5,5,1]});
Object.assign(ATURAN,{
 cctv:{dr:1,n:'CCTV + loker',b:()=>3,d:'Tidak ada lagi drama HP hilang. Yang hilang tinggal kunci lokernya.'},
 wasit:{dr:1,n:'Wasit jaga',b:()=>4,d:'Tidak ada lagi ribut in atau out. Sekarang yang dimarahi wasitnya.'},
 ontime:{dr:1,n:'Jam habis, lampu mati',b:()=>0,d:'Tidak ada lagi rombongan minta geser jadwal. Alasan macet ditolak lampu.'},
 senyap:{dr:1,n:'Dilarang teriak lebay',b:()=>0,d:'"Vamos" maksimal dua kali per set. Emosi warga naik lebih lambat.'},
 host:{dr:1,n:'Uang peserta titip di kasir',b:()=>1,d:'Tidak ada lagi host kabur. Host yang jujur tetap ngomel soal administrasi.'},
 asap:{dr:1,n:'Court bebas rokok',b:()=>1,d:'Ada pojok khusus di belakang. Isinya asap dan curhat.'},
 oren:{dr:1,n:'Si Oren, maskot resmi',b:()=>1,d:'Kucing oren di meja kasir. Jobdesk-nya tidur.'}});
Object.assign(NAMA,{cctv:'CCTV + loker',wasit:'wasit jaga',ontime:'lampu mati tepat waktu',senyap:'larangan teriak',oren:'Si Oren',host:'uang host aman',asap:'court bebas rokok'});
Object.assign(KOMEN,{cctv:['Loker aman. Kuncinya yang hilang.',''],wasit:['Ada wasit, akhirnya ada yang bisa disalahkan.','Main santai kok ditiup peluit.'],ontime:['Tepat waktu. Rasanya seperti di luar negeri.','Lagi foto bareng, lampunya mati.'],senyap:['Tenang. Saya bisa dengar lutut saya sendiri.','Smash tanpa teriak itu cuma olahraga.'],host:['Bayar di kasir, main beneran. Konsep baru.','Mau bikin fun match, administrasinya kayak KPR.'],asap:['Napas lega, tinggal skill-nya.','Mau servis harus izin ke pojok dulu.'],oren:['Saya ke sini buat Oren, padelnya bonus.','Match point, kucingnya lewat.']});
const DRAMA=[
 {k:'ribut',n:'ribut in atau out',t:'Dua bapak ribut di court',w:['Bapak Kompetitif','Mantan Tenis'],s:['IN!','OUT!'],b:'Debatnya sudah 25 menit, bolanya sudah pulang. Court sebelah ikut memilih kubu.',km:['Ributnya diurus dengan dewasa. Tumben.','Bapak-bapak ribut dibiarkan. Raket saya sampai ikut tegang.'],o:[
  {l:'Traktir es kelapa dua-duanya',c:-1,p:[2,1,4,3],h:'Damai. Sekarang mereka ribut soal es siapa yang lebih banyak.'},
  {l:'Tugaskan wasit jaga',a:'wasit',p:[0,5,-1,1],h:'Wasitnya anak magang. Salah tiga kali, tapi dia punya peluit, jadi semua nurut.'},
  {l:'Usir dua-duanya',p:[5,-9,2,4],e:'kumis',h:'Court tenang. Di parkiran, set kedua dimulai.'},
  {l:'Jual popcorn ke penonton',c:2,p:[-5,-3,6,-4],h:'Popcorn habis. Ada yang tanya jadwal ribut berikutnya.'}]},
 {k:'hp',n:'HP hilang',t:'HP hilang di bangku',w:['Selebgram','Anak SCBD'],s:['HP-ku mana?!','Kok lihat aku?'],b:'HP-nya 24 juta, casing-nya 15 ribu. Semua orang di bangku mendadak jadi tersangka.',km:['HP saya ketemu, harga diri belum.','Di sini barang hilang dijawab pakai tulisan.'],o:[
  {l:'Cari bareng sampai ketemu',c:-1,p:[3,-3,6,4],h:'Ketemu di atas kulkas minuman. Ada 37 panggilan tak terjawab, semuanya dari kamu.'},
  {l:'Pasang CCTV + loker',a:'cctv',p:[2,1,3,5],h:'Rekaman pertama: pemiliknya menaruh HP di atap mobil, lalu mobilnya jalan.'},
  {l:'Geledah semua tas',p:[-5,-4,-3,-8],h:'HP-nya ada di tas pemiliknya sendiri. Bonus temuan: empat handuk milikmu.'},
  {l:'Tunjuk tulisan "bukan tanggung jawab kami"',p:[-3,2,-8,-6],e:'spanduk',h:'Fotonya masuk story. Yang dihina malah pilihan font-nya.'}]},
 {k:'jago',n:'pemula palsu',t:'"Baru pertama main kok, Kak"',w:['Mantan Tenis','Anak Kos'],s:['Masih belajar','Itu bola apa peluru?'],b:'Dia daftar di jam pemula. Servis pertamanya bikin kaca minta maaf.',km:['Sekarang lawannya sesuai level. Kalahnya lebih adil.','Lawan saya "pemula" yang punya kartu nama pelatih.'],o:[
  {l:()=>G.papan?'Cek peringkatnya di Trekkr':'Pindahkan ke jam yang jago',p:()=>G.papan?[8,3,1,3]:[5,-4,0,2],h:()=>G.papan?'Peringkatnya Silver. Katanya itu "akun sepupu". Dia dipindah ke level yang pas.':'Dia pindah sambil bilang masih belajar. Net-nya bolong. Kalau ada Trekkr Leaderboard, ketahuannya lebih cepat.'},
  {l:'Rekrut jadi pelatih dadakan',c:-3,p:[7,3,1,1],h:'Pelajaran pertamanya: jangan bohong soal level. Semua mencatat.'},
  {l:'Biarkan, yang penting bayar',p:[-9,3,-2,-1],h:'Enam pemula pulang dengan pertanyaan besar tentang hidup.'}]},
 {k:'telat',n:'rombongan telat',t:'Telat 35 menit, minta geser',w:['Geng Arisan','Founder Startup'],s:['Macet, Kak~','Ini jam kami'],b:'Rombongan berikutnya sudah pemanasan di depan pintu, sambil menghela napas bergantian.',km:['Telat dikit masih dimaklumi. Love.','Booking jam 7, main jam 8. Ini court apa dokter?'],o:[
  {l:'Geser jadwal semua orang',p:[2,-5,7,-9],h:'Efek domino. Rombongan terakhir main sambil merem.'},
  {l:'Jam habis, lampu mati',a:'ontime',p:[-1,5,-6,6],h:'Lampu padam tepat waktu. Dramatis, tapi efektif.'},
  {l:'Kasih voucher jam siang',c:-3,p:[2,0,4,2],h:'Vouchernya diterima. Besok siangnya mereka telat lagi.'}]},
 {k:'bocil',n:'bapak kalah dari bocil',t:'Bocil 11 tahun menang 6-0',w:['Bocil Akademi','Bapak Kompetitif'],s:['Lagi, Om?','Cek aktanya!'],b:'Lawannya bapak-bapak dengan raket 7 juta. Beliau minta akta kelahiran anaknya diperiksa.',km:['Bocil-nya dihargai. Papa-nya bangga.','Saya kalah dari anak SD dan itu jadi konten.'],o:[
  {l:'Pajang skornya di Instagram',f:()=>nama(4),p:[8,-8,6,1],h:'Viral. Bapaknya ganti foto profil jadi pemandangan.'},
  {l:'Rahasiakan, kasih bapaknya handuk',p:[-4,6,-2,1],h:'Rahasia aman, sampai bocilnya cerita ke satu sekolah.'},
  {l:'Buka loket "Tantang Bocil"',c:4,p:[-5,3,5,-2],h:'19 bapak antre dan pulang lebih rendah hati. Orang tuanya minta bagi hasil.'}]},
 {k:'mantan',n:'dua mantan sebelahan',t:'Dua mantan, court sebelahan',w:['Selebgram','Anak SCBD'],s:['Itu dia??','Pura-pura stretching'],b:'Jam yang sama, masing-masing bawa pasangan baru. Dan seluruh dinding court-mu kaca.',km:['Adminnya peka soal mantan. Bintang lima.','Saya main padel sambil ditatap masa lalu.'],o:[
  {l:'Pindahkan satu, kasih minum gratis',c:-2,p:[1,-1,4,5],h:'Selamat. Mereka berpapasan lagi di toilet.'},
  {l:'Tempel stiker buram di kaca',c:-3,p:[2,-6,7,3],h:'Mantan tidak kelihatan. Bolanya juga tidak.'},
  {l:'Biarkan, sediakan tisu',f:()=>nama(3),p:[0,4,-6,-5],h:'Kualitas smash naik drastis. Suasananya tidak.'}]},
 {k:'rantang',n:'rendang di court',t:'Rendang masuk court',w:['Geng Arisan','Tim HRD'],s:['Cobain, Kak','Lantainya licin'],b:'Lima rantang, dua termos, satu tikar. Raketnya cuma satu dan dipakai buat kipas.',km:['Habis main ada rendang. Ini baru olahraga.','Bekal kami ditolak. Rendangnya tersinggung.'],o:[
  {l:'Boleh, asal dibagi',p:[4,-7,9,-3],h:'Kamu dapat dua bungkus. Court 2 dapat minyaknya.'},
  {l:'Dilarang bawa makanan',p:[-4,4,-9,2],h:'Rantangnya dititip ke satpam. Kembalinya kosong.'},
  {l:'Beli meja piknik',c:-5,p:[4,1,6,3],h:'Mejanya ramai. Ada yang mengira kamu buka restoran Padang.'}]},
 {k:'teriak',n:'teriakan VAMOS',t:'"VAMOOOS!" tiap 8 detik',w:['Bapak Kompetitif','Pasutri'],s:['VAMOOOS!!','Itu bola keluar, Pak'],b:'Dia teriak tiap dapat poin, tiap kehilangan poin, dan tadi waktu buka tutup botol.',km:['Bebas teriak di sini. Lebih murah dari terapi.','Telinga kanan saya masih di set pertama.'],o:[
  {l:'Bikin larangan teriak lebay',a:'senyap',p:[4,-6,0,4],h:'Dia sekarang teriak pakai mata. Lebih seram.'},
  {l:'Kasih court paling ujung, diskon',c:-2,p:[2,1,2,2],h:'Teriakannya tetap sampai, cuma sekarang ada gemanya.'},
  {l:'Ajak semua ikut teriak',f:()=>warga(12),p:[-5,8,4,-7],h:'Satu gedung teriak "VAMOS". Warga mengira ada kebakaran.'}]},
 {k:'kucing',a:'oren',n:'kucing oren',t:'Kucing oren kuasai court',w:['oren','Bocil Akademi'],s:['Meong.','Om, bolanya dicuri'],b:'Dia duduk persis di garis servis. Tiga orang sudah mencoba negosiasi, semuanya dicakar.',km:['Kucingnya diperlakukan lebih baik dari saya. Setuju.','Oren diusir? Saya ikut Oren.'],o:[
  {l:'Angkat jadi maskot resmi',a:'oren',e:'anak',p:[4,-2,7,0],h:'Dia dapat ID card dan jatah tuna. Mas Udin mulai cemburu.'},
  {l:'Titipkan ke warga',c:-1,f:()=>warga(-8),p:[-3,3,-6,2],h:'Besoknya dia pulang sendiri, bawa dua teman.'},
  {l:'Biarkan, memang dia yang punya',p:[2,-6,4,-3],h:'Match lanjut dengan aturan baru: kena kucing, ulang.'}]},
 {k:'izin',n:'nabrak kaca',t:'DUG! Nabrak kaca court',w:['Bapak Kompetitif','Geng Arisan'],s:['Kejar bolaaa!','Itu KACA, Pak'],b:'Dia mengejar bola dengan gagah, lalu berhenti mendadak di kaca. Cap mukanya menempel lengkap, termasuk ekspresi kagetnya.',km:['Kacanya dikasih stiker. Hidung saya berterima kasih.','Kacanya terlalu bening. Kening saya saksinya.'],o:[
  {l:'Tempel stiker burung di kaca',c:-2,p:[5,1,3,5],h:'Tidak ada lagi yang nabrak. Burung beneran malah mampir.'},
  {l:'Bingkai cap mukanya',f:()=>nama(4),p:[-3,-1,8,-5],h:'Jadi spot foto. Pemilik mukanya datang tiap minggu untuk menjenguk.'},
  {l:'Kompres dan es teh gratis',c:-1,p:[4,2,3,1],h:'Benjolnya kempes. Dia nabrak lagi waktu mengambil es tehnya.'},
  {l:'"Itu bukti kacanya bersih, Pak"',p:[-5,4,-3,-3],h:'Mas Udin terharu. Itu pujian pertama untuk hasil lap-nya.'}]},
 {k:'pasutri',n:'suami istri satu tim',t:'Suami istri, satu tim',w:['Pasutri','Geng Arisan'],s:['Itu bolamu!','Itu bola KITA'],b:'Bola jatuh tepat di tengah. Keduanya saling lihat, tidak ada yang bergerak. Sekarang yang dibahas bukan bola lagi, tapi Lebaran 2019.',km:['Pasangan ribut dibantu damai. Mediasi termurah.','Kami main sambil dengar rapat rumah tangga orang.'],o:[
  {l:'Pisahkan, jadikan lawan',p:[-1,7,2,-2],h:'Mainnya jauh lebih bagus. Motivasinya dendam.'},
  {l:'Tambah 30 menit gratis biar tuntas',c:-3,p:[4,-2,6,2],h:'Tiga puluh menit tanpa satu pukulan pun. Tapi pulangnya gandengan.'},
  {l:'Buka kelas ganda pasutri',c:-4,p:[8,-1,5,2],h:'Materi pertama: teriak "punyaku". Materi kedua: berani minta maaf.'},
  {l:'Pura-pura cek net',p:[-3,1,-4,3],h:'Net-nya sudah kamu cek 14 kali. Mereka masih di Lebaran 2019.'}]},
 {k:'celana',n:'celana robek',t:'KREEEK! Celana robek',w:['Bapak Kompetitif','Selebgram'],s:['Bolanya selamat!','Celananya tidak'],b:'Dia menyelamatkan bola dengan split sempurna. Satu gedung dengar bunyinya, lalu satu gedung pura-pura lihat ke atas.',km:['Celana robek, dipinjami sarung. Pelayanan bintang lima.','Celana saya robek dan itu diumumkan.'],o:[
  {l:'Pinjamkan sarung',c:-1,p:[4,-1,6,2],h:'Dia lanjut main pakai sarung dan menang. Minggu depan tiga orang ikut bersarung.'},
  {l:'Jual celana, harga darurat',c:3,p:[-4,1,-5,-2],h:'Harganya dua kali lipat. Orang dalam posisi itu tidak menawar.'},
  {l:'Umumkan lewat pengeras suara',f:()=>nama(3),p:[-4,-2,7,-6],h:'"Kepada pemilik celana biru di court 2..." Semua yang bercelana biru langsung duduk.'}]},
 {k:'tetangga',n:'bola masuk rumah warga',t:'Bola ke-11 masuk rumah warga',w:['Bocil Akademi','Anak Kos'],s:['Kamu yang ambil','Ada anjingnya'],b:'Bu RT menyimpan semua bola di ember, lengkap dengan label tanggal. Ember kedua sudah disiapkan.',km:['Bola saya kembali, plus dua pisang dari Bu RT.','Lob sekali, bolanya pindah alamat.'],o:[
  {l:'Pasang jaring lebih tinggi',c:-8,f:()=>warga(-15),p:[4,5,2,4],h:'Bola tidak keluar lagi. Bu RT agak kehilangan hobinya.'},
  {l:'Kirim bocil paling imut',f:()=>warga(-6),p:[5,-4,6,-2],h:'Dia pulang bawa 11 bola, dua pisang, dan undangan arisan.'},
  {l:'Ikhlaskan, beli bola baru',c:-3,f:()=>warga(6),p:[1,3,1,1],h:'Bu RT sekarang jual bola bekas di depan pagar. Harganya bersaing.'}]},
 {k:'gundul',n:'bola sewaan gundul',t:'Bola sewaan sudah gundul',w:['Mantan Tenis','Anak Kos'],s:['Kok nggak mantul?','Ini bola apa batu?'],b:'Bulunya habis, mantulnya setinggi mata kaki. Ada yang curiga bola ini ikut dari pembukaan.',km:['Bolanya baru. Sekarang salahnya jelas di saya.','Bolanya sudah pensiun, tapi masih disuruh kerja.'],o:[
  {l:'Beli stok bola baru',c:-6,p:[5,8,3,5],h:'Bola baru, suara baru. Skill-nya masih yang lama.'},
  {l:'Jual sebagai "bola latihan mental"',c:3,p:[-6,-7,-1,-5],h:'Laku satu tabung. Pembelinya motivator.'},
  {l:'Bola baru, harga sewanya naik',c:1,p:[-6,4,-2,1],h:'Yang protes harga menang 6-1. Protesnya langsung reda.'}]},
 {k:'speaker',n:'perang speaker',t:'Perang speaker dua court',w:['Geng Arisan','Anak SCBD'],s:['Dangdut dong!','Techno, please'],b:'Court 1 dangdut, court 2 techno. Tepat di tengahnya lahir genre baru yang tidak diminta siapa pun.',km:['Musiknya pas. Servis saya jadi ada ketukannya.','Saya main di antara dua konser.'],o:[
  {l:'Sita semua speaker',p:[2,6,-8,3],h:'Hening. Sekarang terdengar semua orang menyalahkan partnernya.'},
  {l:'Adu main, pemenang pilih lagu',p:[-3,5,6,-4],h:'Dangdut menang 6-3. Court 2 terpaksa servis sambil goyang.'},
  {l:'Kamu yang pegang playlist',c:-1,p:[4,-2,3,3],h:'Isinya lagu tahun 2004 semua. Anehnya, tidak ada yang protes.'}]},
 {k:'komentator',n:'komentator tak diundang',t:'Pelatih dari balik kaca',w:['Mantan Tenis','Pasutri'],s:['Tekuk lututnya!','Bapak siapa, ya?'],b:'Dia tidak booking dan tidak bawa raket, tapi sejak jam 4 sore sudah melatih tiga court dari balik kaca.',km:['Komentator kacanya diurus. Lutut saya merdeka.','Saya bayar court, dapat omelan gratis.'],o:[
  {l:'Ajak masuk, suruh main',p:[6,-4,4,1],h:'Kalah 6-0. Besoknya dia tetap datang, tapi komentarnya dari parkiran.'},
  {l:'Kasih kursi dan mikrofon',f:()=>nama(3),p:[-6,-2,8,-4],h:'"Sayang sekali, sodara-sodara." Penonton naik, percaya diri pemain turun.'},
  {l:'Pasang tulisan "Dilarang melatih istri orang"',c:-1,p:[5,1,2,4],h:'Dia membaca, mengangguk, lalu melatih suaminya.'}]},
 {k:'terbang',n:'raket terbang',t:'Raket terbang ke court sebelah',w:['Founder Startup','Anak Kos'],s:['Licin, sumpah!','HAMPIR KENA!'],b:'Lepas waktu smash, melewati kaca, mendarat di garis servis orang. Tim sebelah menghitungnya sebagai poin.',km:['Semua raket sekarang terikat. Lebih setia dari mantan.','Main di sini harus lihat bola, dan lihat raket orang.'],o:[
  {l:'Wajib tali pergelangan',c:-2,p:[5,2,1,5],h:'Aman. Sekarang yang terbang orangnya, ditarik raketnya.'},
  {l:'Sahkan sebagai poin',p:[-6,-4,7,-3],h:'Besoknya 6 raket melayang dalam satu set. Skornya tertinggi sepanjang sejarah.'},
  {l:'Pemiliknya main pakai tangan',p:[2,-5,5,-4],h:'Dia dapat dua poin pakai telapak. Lawannya sampai sekarang belum mau cerita.'}]},
 {k:'dobel',n:'booking dobel',t:'Satu jam, dua rombongan',w:['Tim HRD','Geng Arisan'],s:['Kami booking!','Kami JUGA!'],b:'Dua-duanya punya bukti. Yang satu dari aplikasi, yang satu dari chat kamu jam 1 pagi, isinya "siap kak".',km:['Booking dobel malah jadi kenalan. Terima kasih, admin ngantuk.','Booking saya kalah sama chat jam 1 pagi.'],o:[
  {l:'Gabung, jadikan Americano',p:[4,-4,8,-5],h:'Delapan orang satu court, skornya dihitung lewat Trekkr Quick Match. Pulangnya sudah satu grup WA.'},
  {l:'Refund dan voucher buat satu tim',c:-6,p:[3,3,3,6],h:'Yang dapat voucher terlihat lebih senang dari yang dapat court.'},
  {l:'Suit di garis servis',p:[-1,4,3,-7],h:'Wakil HRD kalah. Dia minta hasilnya dibuatkan berita acara.'}]},
 {k:'sandal',n:'main pakai sandal',t:'Main pakai sandal hotel',w:['Anak Kos','Tim HRD'],s:['Sandal juga sepatu','Kanan kirinya beda'],b:'Dia lupa bawa sepatu. Gantinya sandal hotel, kiri dan kanan dari dua hotel yang berbeda.',km:['Lupa sepatu, dipinjami. Ukurannya soal nanti.','Partner saya pakai sandal. Saya pakai doa.'],o:[
  {l:'Sewakan sepatu',c:2,p:[-3,2,-3,4],h:'Tersisa ukuran 39 dan 45. Dia pakai satu-satu.'},
  {l:'Pinjamkan sepatu Mas Udin',c:-1,p:[5,1,4,0],h:'Pas sekali. Mas Udin melayani tamu sambil nyeker sampai malam.'},
  {l:'Boleh, asal tanggung sendiri',p:[2,-7,6,-3],h:'Sandalnya dua kali ikut melewati net. Sekali dihitung masuk.'}]},
 {k:'ultah',n:'ulang tahun tepung',t:'Tepung dan telur di court 3',w:['Geng Arisan','Anak Kos'],s:['HAPPY BIRTHDAY!','Rumputnya, Kak...'],b:'Yang ulang tahun diguyur tepung, telur, dan kecap. Court-mu sekarang tinggal digoreng.',km:['Ulang tahun di sini dapat court bersih dan tepuk tangan.','Main padel, pulangnya bau adonan.'],o:[
  {l:'Kenakan denda kebersihan',c:5,p:[-5,3,-8,2],h:'Dibayar patungan. Yang ulang tahun kena paling banyak.'},
  {l:'Bersihkan, ikut nyanyi',c:-5,p:[4,1,8,1],h:'Kamu dapat sepotong kue. Mas Udin dapat sisanya, dalam bentuk noda.'},
  {l:'Suruh pel sendiri',p:[-2,5,-4,4],h:'Mereka mengepel sambil karaoke. Court bersih, telinga belum.'}]},
 {k:'pawang',n:'pawang hujan',t:'Pawang hujan menawarkan jasa',when:()=>!G.atap,w:['Mantan Tenis','Geng Arisan'],s:['Dijamin cerah','Kemarin hujan, Pak'],b:'Court-mu tidak beratap dan dia tahu itu. Alatnya: cabai, bawang, dan aplikasi cuaca yang disembunyikan.',km:['Pawangnya manjur. Panasnya juga manjur.','Hujan turun tepat di match point saya.'],o:[
  {l:'Pakai jasanya',c:-3,f:()=>{R.jw=Math.random()<.65;R.rainAt=R.jw?1e9:R.t+1.5},p:[3,1,5,2],h:()=>R.jw?'Cerah sampai akhir bulan. Kampung sebelah kebanjiran dan menanyakan alamatmu.':'Hujan 40 detik kemudian. Katanya itu "hujan pembersih".'},
  {l:'Percaya aplikasi cuaca saja',f:()=>{R.jw=Math.random()<.5;R.rainAt=R.jw?1e9:R.t+1.5},p:[0,3,-3,4],h:()=>R.jw?'Aplikasinya benar. Pawangnya mengaku ikut membantu.':'Aplikasinya bilang cerah. Langitnya belum baca.'},
  {l:'Sewakan payung ke pemain',c:2,p:[-3,-4,2,-3],h:'Ada yang servis sambil pegang payung. Masuk, ternyata.'}]},
 {k:'kumistaruhan',n:'taruhan kumis',t:'Taruhan: kalah cukur kumis',w:['Bapak Kompetitif','Founder Startup'],s:['Deal, ya?','Kumis ini warisan'],b:'Skor 5-5. Seluruh gedung berhenti main untuk menonton. Ada yang sudah lari beli alat cukur.',km:['Nonton orang cukur kumis di garis servis. Bernilai seni.','Jam main saya dipakai pemakaman kumis.'],o:[
  {l:'Sediakan kursi dan alat cukur',c:-1,f:()=>nama(4),p:[-1,4,8,-3],h:'Kumisnya jatuh di garis servis. Hening cipta 10 detik.'},
  {l:'Jual tiket nonton',c:5,p:[-4,-3,4,-6],h:'Habis terjual. Yang kalah minta jatah, katanya itu aset pribadinya.'},
  {l:'Ganti taruhan: traktir semua',p:[4,-5,2,3],h:'Yang kalah traktir 30 es teh. Dia menyesal, kumis bisa tumbuh lagi.'}]},
 {k:'tripod',n:'tripod di court',t:'Tripod berdiri di tengah court',w:['Selebgram','Bapak Kompetitif'],s:['Take 14, ya!','Saya mau SERVIS'],b:'Satu servis sudah diulang 14 kali demi sudut yang pas. Bolanya belum pernah sampai ke seberang net.',km:['Fotografernya punya jam sendiri. Dunia damai.','Saya main sebagai figuran, tanpa honor.'],o:[
  {l:'Bikin jam khusus konten',c:3,p:[-2,3,2,-1],h:'Laku tiap siang. Total bola yang dipukul bulan ini: tiga.'},
  {l:'Bantu pegangkan lampu',f:()=>nama(5),p:[-4,-8,8,-3],h:'Videonya bagus. Kamu masuk, di bagian "terima kasih buat mas-masnya".'},
  {l:'Matikan lampu court',p:[2,7,-9,3],h:'Dia mengunggahnya juga. Judulnya "POV: diusir secara halus".'}]},
 {k:'kacapecah',n:'kaca court retak',t:'Kaca retak, semua saling tunjuk',w:['Mantan Tenis','Anak SCBD','Pasutri'],s:['Dari tadi retak','Bukan saya'],b:'Bunyinya "krek" panjang. Empat pemain, empat tersangka, nol saksi. Semua mendadak sibuk mengikat sepatu.',km:['Kaca retak langsung diganti. Tempat ini serius.','Kacanya dilakban. Saya mainnya pelan-pelan.'],o:[
  {l:'Ganti kaca, kamu yang bayar',c:-14,p:[5,7,4,7],h:'Kaca baru datang. Mas Udin menyuruh semua orang bernapas pelan.'},
  {l:'Tagih patungan berempat',c:-4,p:[-4,-3,-5,-2],h:'Dibayar tiga orang. Yang keempat bilang dia cuma "ikut lihat".'},
  {l:'Lakban dulu, yang penting jalan',c:-1,f:()=>{const c=R.courts.find(c=>c.st!=='seal');if(c)rusakin(c,'Kaca retak')},p:[-5,-7,0,-6],h:'Bertahan empat pukulan. Sekarang court-nya harus diperbaiki betulan.'}]},
 {k:'nunggak',n:'member nunggak',t:'"Nanti malam ya, Bang"',w:['Anak Kos','Bapak Kompetitif'],s:['Siap bos','Sejak Agustus lho'],b:'Satu member nunggak Rp3 jt. Tiap ditagih, dia kirim stiker jempol yang berbeda.',km:['Boleh nyicil. Tempat ini paham tanggal tua.','Telat bayar sekali, foto saya dipajang di kasir.'],o:[
  {l:'Pajang fotonya di kasir',c:3,p:[-8,4,-2,1],h:'Langsung lunas. Dia cuma protes fotonya kurang bagus.'},
  {l:'Boleh cicil sepuluh kali',c:-1,p:[6,-2,2,0],h:'Cicilan pertama: Rp50 ribu dan ucapan terima kasih yang panjang.'},
  {l:'Lunas kalau ngepel seminggu',p:[-3,4,3,-2],h:'Court kinclong. Sekarang dia merasa karyawan dan menanyakan THR.'}]},
 {k:'lamar',n:'lamaran di court',t:'Mau melamar di court 1',w:['Anak SCBD','Selebgram'],s:['Jam 7 ya, Bang','(belum tahu)'],b:'Dia minta court kosong jam 7 malam, 200 lilin, dan cincinnya ditaruh di dalam bola.',km:['Ada yang dilamar di sini. Saya nangis, padahal lagi servis.','Jam prime dipakai lamaran. Kami nunggu sambil tepuk tangan.'],o:[
  {l:'Kosongkan court, bantu dekor',c:-5,f:()=>{nama(8);if(Math.random()<.65){G.ekor.push({k:'resepsi',m:G.month+1});R.jw=1}else R.jw=0},p:[2,-6,9,-3],h:()=>R.jw?'"IYA!" Satu gedung bersorak. Bola yang isinya cincin sempat dipukul keluar pagar.':'"Kita temenan aja ya." 200 lilin ditiup dalam diam. Videonya tetap viral.'},
  {l:'Boleh, bayar tarif prime',c:3,p:[0,2,-4,2],h:'Dia melamar sambil lihat jam. Tersisa 4 menit, dipakai main satu game.'},
  {l:'Di parkiran saja, Mas',p:[-2,4,-8,1],h:'Dilamar di antara dua mobil. Tukang parkirnya jadi saksi.'}]},
 {k:'bau',n:'bau ruang ganti',t:'Bau misterius di ruang ganti',w:['Mantan Tenis','Pasutri'],s:['Bau apa ya?','Bukan aku'],b:'Penyebabnya sepasang kaus kaki yang ditinggal sejak hari pembukaan. Kini hampir punya KTP.',km:['Ruang gantinya wangi. Saya jadi betah ganti baju.','Ruang gantinya punya karakter. Karakternya kuat.'],o:[
  {l:'Panggil jasa pembersih',c:-5,p:[3,2,6,6],h:'Petugasnya keluar sebentar untuk menelepon ibunya. Tapi beres.'},
  {l:'Semprot pewangi melati',c:-1,p:[-1,1,-4,-3],h:'Sekarang baunya kaus kaki rasa melati.'},
  {l:'Tempel poster "Kenali Pemiliknya"',p:[-2,4,-3,-6],h:'11 orang mengaku. Tidak satu pun membawa pulang.'}]},
 {k:'calo',n:'calo jam prime',t:'Calo jam 7 malam',w:['Anak Kos','Founder Startup'],s:['Slot jam 7, minat?','Berapa pun!'],b:'Slot malam ludes dalam 4 detik, lalu muncul di grup sebelah dengan harga dua kali lipat.',when:()=>G.occL>.7,km:['Akhirnya bisa booking jam 7 tanpa kenal orang dalam.','Mau main jam 7 harus kenal calo dulu.'],o:[
  {l:'Bikin aturan satu akun satu slot',c:-6,p:[5,2,3,6],h:'Calonya bikin 40 akun. Semua bernama "Budi", jadi gampang dihapus.'},
  {l:'Ikut naikkan harga malam ini',c:8,p:[-7,-4,-5,-4],h:'Untung. Calonya kirim pesan: "Selamat bergabung."'},
  {l:'Biarkan, tandanya laku',p:[-4,-4,-2,-7],h:'Calonya sekarang punya rompi dan jam kerja.'}]},
 {k:'betis',n:'betis ketarik',t:'Betis ketarik saat pemanasan',w:['Bapak Kompetitif','Mantan Tenis'],s:['Betisku!','Belum mulai, Pak'],b:'Tepatnya saat turun dari mobil. Beliau tetap minta dicatat sebagai cedera pertandingan.',km:['Betis saya diurus. Lebih perhatian dari anak saya.','Cedera, dikasih koyo dan kata-kata mutiara.'],o:[
  {l:()=>G.up.fisio?'Antar ke fisioterapi kita':'Panggil tukang urut',c:-2,p:()=>G.up.fisio?[3,7,2,4]:[1,4,1,1],h:()=>G.up.fisio?'Sembuh dua hari. Beliau beli paket sepuluh kali, buat jaga-jaga.':'Tukang urutnya bilang ini "salah urat sejak 2009".'},
  {l:'Buka kelas pemanasan gratis',c:-4,p:[7,2,2,3],h:'Kelasnya penuh. Tiga orang cedera saat pemanasan sebelum pemanasan.'},
  {l:'Kasih koyo dan semangat',p:[-1,-6,1,-3],h:'Koyonya menempel. Semangatnya tidak.'}]},
 {k:'wifi',n:'nongkrong satu es teh',t:'Tujuh jam, satu es teh',w:['Founder Startup','Geng Arisan'],s:['Bentar, lagi pitching','Mejanya kosong?'],b:'Dia sudah empat kali rapat online dan memakai tiga colokan. Es tehnya sudah jadi air.',when:()=>G.up.kafe,km:['Bisa kerja di sini. Produktif? Belum tentu.','Mau duduk, mejanya jadi kantor orang.'],o:[
  {l:'Bikin paket kerja + es teh',c:-3,p:[1,-2,-3,8],h:'Kafe-mu kini punya enam startup. Total pendapatan mereka: es teh.'},
  {l:'Ganti password tiap jam',c:3,p:[-1,0,4,-8],h:'Password-nya "belidulubarududuk". Kopi laku keras, reputasi tidak.'},
  {l:'Biarkan saja',p:[1,-1,-6,3],h:'Dia mulai menerima paket atas nama dia di alamatmu.'}]},
 {k:'tukar',n:'raket tertukar',t:'Raket kembar tertukar',w:['Pasutri','Anak SCBD'],s:['Itu raketku','Ini raketku'],b:'Bentuknya sama persis. Satu harga 6 juta, satu barang KW. Dua-duanya yakin pegang yang asli.',km:['Raket saya kembali. Ternyata memang KW.','Raket saya tertukar dan saya disuruh ikhlas.'],o:[
  {l:'Belikan satu yang baru',c:-6,p:[5,1,4,6],h:'Dua-duanya senang. Yang KW ternyata lebih awet.'},
  {l:'Tanding, pemenang pilih raket',p:[-5,8,4,-4],h:'Pemenangnya memilih dengan yakin. Pilih yang KW.'},
  {l:'"Dua-duanya KW, Pak"',p:[-3,3,-1,-7],h:'Mereka mendadak akrab, bersatu membencimu.'}]},
 {k:'kurang',n:'kurang satu orang',t:'Kurang satu orang',w:['Anak Kos','Founder Startup'],s:['Dia OTW katanya','OTW dari kasur'],b:'Janjian berempat, yang datang tiga. Yang keempat kirim foto jalan macet, hasil pencarian gambar.',km:['Kurang satu, dicarikan. Jodoh saya kapan?','Datang bertiga, bayar berempat, main berdebat.'],o:[
  {l:'Suruh Mas Udin ikut main',c:-2,p:[4,-3,5,2],h:'Mas Udin menang 6-1 pakai sandal. Sekarang dia minta naik gaji.'},
  {l:'Jadikan sesi latihan, pinjam coach',c:-4,p:[7,2,0,4],h:'Mereka jadi lebih jago. Yang keempat merasa dikhianati.'},
  {l:'Tetap bayar penuh, main bertiga',p:[-6,3,-3,-4],h:'Formasi satu lawan dua. Yang sendirian menang.'}]},
 {k:'handuk',n:'handuk raib',t:'38 handuk raib',w:['Anak Kos','Tim HRD'],s:['Ini punyaku','Ada logonya lho'],b:'Satu terlihat jadi keset di story member. Satu lagi dipakai jemuran, lengkap dengan logomu.',when:()=>G.atur.handuk,km:['Handuknya baru lagi. Yang lama apa kabar, ya.','Pinjam handuk saja harus titip KTP.'],o:[
  {l:'Beli lagi, ikhlaskan',c:-5,p:[3,1,3,4],h:'Handuk baru datang. Umurnya diperkirakan 11 hari.'},
  {l:'Titip KTP dulu',p:[-5,3,-2,-5],h:'Handuk aman. Sekarang kamu punya 26 KTP yang tidak diambil.'},
  {l:'Sablon "HASIL CURIAN"',c:-2,p:[1,0,6,-3],h:'Hilangnya makin cepat. Sekarang jadi barang koleksi.'}]},
 // kiriman pemilik lapangan sungguhan
 {k:'host',v:1,n:'host kabur',t:'Host kabur bawa uang peserta',w:['Anak Kos','Tim HRD','Pasutri'],s:['Host-nya mana?','Aku sudah transfer'],b:'24 orang datang ke "Fun Match Ceria". Semua sudah bayar ke host. Host-nya centang satu, fotonya sudah hilang.',km:['Ketipu host, tapi lapangannya tanggung jawab. Salut.','Bayar ke host, main sama angin.'],o:[
  {l:'Tetap kasih main, kamu yang nombok',c:-8,f:()=>{G.member+=4;nama(3)},p:[7,2,7,5],h:'Fun match-nya jadi beneran fun. Empat orang daftar member, langsung ke kasir kali ini.'},
  {l:'Bayar lagi setengah harga',c:3,e:'host2',p:[-5,1,-6,-3],h:'Separuh bayar, separuh pulang. Semuanya masuk grup "Korban Fun Match Ceria".'},
  {l:'Host wajib titip uang di kasir',a:'host',p:[1,2,-1,3],h:'Tiga host langsung protes. Dua di antaranya tidak pernah muncul lagi.'},
  {l:'"Itu urusan kalian sama host"',e:'host2',f:()=>nama(-4),p:[-8,3,-8,-6],h:'Secara hukum mungkin benar. Secara Google Maps, bintang satu semua.'}]},
 {k:'silau',v:1,n:'court silau',t:'"Silau, Bang!"',fx:'silau',when:()=>!G.kenal.lampu,w:['Bapak Kompetitif','Anak SCBD'],s:['Bolanya mana?!','Lob terus aja'],b:'Setiap lob hilang ditelan cahaya. Tiga orang sudah smash angin, satu orang smash partnernya.',km:['Lampunya diurus. Sekarang alasan kalah saya habis.','Main di sini wajib kacamata las.'],o:[
  {l:'Ganti lampu + tirai, beres permanen',c:-18,f:()=>{G.kenal.lampu=1},p:[4,9,4,6],h:'Bola kelihatan jelas. Sayangnya, kemampuan mainnya juga.'},
  {l:'Pinjamkan kacamata hitam',c:-2,p:[2,-4,7,-1],h:'Semua mendadak keren. Akurasi turun, jumlah foto naik.'},
  {l:'"Itu fitur latihan refleks, Pak"',p:[-4,-8,-1,-5],h:'Dia mengangguk, lalu booking di tempat sebelah.'}]},
 {k:'bocor',v:1,n:'court bocor',t:()=>G.atap?'Atap bocor pas hujan':'Hujan, court jadi kolam',fx:'hujan',when:()=>!G.kenal.talang,w:['Mantan Tenis','Geng Arisan'],s:['Ini padel apa renang?','Sepatuku!!'],b:()=>G.atap?'Kamu sudah bayar mahal untuk atap. Airnya tetap masuk, tepat di garis servis, seperti sudah booking.':'Airnya menggenang semata kaki. Bola tidak memantul, bola berenang.',km:['Hujan deras, court tetap kering. Tumben.','Bawa raket, handuk, dan pelampung.'],o:[
  {l:()=>G.atap?'Perbaiki atap, beres permanen':'Benahi drainase, beres permanen',c:-20,f:()=>{G.kenal.talang=1},p:[5,7,5,7],h:'Tukangnya datang tiga hari kemudian. Tidak hujan sama sekali selama dia kerja.'},
  {l:'Taruh ember, Mas Udin ngepel',c:-1,p:[-1,-5,3,-4],h:'Embernya kena smash. Aturan baru: masuk ember, dua poin.'},
  {l:'Reschedule, gratis satu jam',c:-6,p:[4,1,4,3],h:'Semua pilih jam 7 malam. Semuanya. Di hari yang sama.'},
  {l:'Hujan bukan salah kami',p:[-6,-5,-6,-8],h:'Benar. Tapi lubangnya punya kamu.'}]},
 {k:'aniani',v:1,n:'ketahuan selingkuh',t:'Istrinya datang ke court 2',w:['Founder Startup','Selebgram','Geng Arisan'],s:['Ini... sepupu','SEPUPU?!'],b:'Pamitnya rapat sama klien. Kliennya pakai rok tenis dan memanggil dia "Beb". Istri sah kini berdiri di pintu kaca, lengkap dengan dua saksi.',km:['Tempatnya menjaga privasi. Saya sih nggak ada apa-apa, ya.','Niat main, malah jadi saksi rumah tangga orang.'],o:[
  {l:'Lerai, pindahkan ke ruang tertutup',c:-1,p:[3,2,-3,5],h:'Bubar baik-baik. Satu gedung kecewa karena tidak dengar kelanjutannya.'},
  {l:'Kasih istrinya court gratis + raket',c:-3,e:'istri',p:[4,-1,9,-4],h:'Smash pertamanya melewati pagar. Semua perempuan di tribun berdiri dan tepuk tangan.'},
  {l:'Diam-diam bukakan pintu belakang',c:4,p:[-3,1,-9,3],h:'Dia lolos dan kasih tip besar. Istrinya sudah menunggu di pintu belakang.'},
  {l:'Matikan musik, biar kedengaran',f:()=>nama(6),p:[-3,-4,7,-8],h:'Penonton 60 orang, tidak ada yang pegang raket. Videonya sampai ke grup keluarga.'}]},
 {k:'skor',v:1,n:'ribut skor',t:'Ribut skor, dua versi',w:['Bapak Kompetitif','Mantan Tenis'],s:['4-3 buat kami!','Hitung pakai apa?'],b:'Mereka mengulang seluruh pertandingan dari ingatan, poin per poin. Ingatan keduanya sama-sama menang.',km:['Skornya jelas. Kalahnya juga jadi jelas.','Skor di sini tergantung siapa yang paling keras.'],o:[
  {l:'Tugaskan wasit jaga',a:'wasit',p:[-1,6,-1,1],h:'Wasitnya mencatat di kertas. Kertasnya kini jadi dokumen negara.'},
  {l:'Pasang papan skor digital',c:-7,p:[2,7,3,3],h:'Papannya akurat. Sekarang yang diributkan siapa yang salah pencet.'},
  {l:'Ulang dari 0-0',p:[-1,4,-2,-6],h:'Main ulang sampai jam 11 malam. Skor akhirnya 4-3. Ribut lagi.'},
  {l:'Suit batu gunting kertas',p:[3,-7,5,1],h:'Best of three. Lalu best of five. Lalu best of seven.'}]},
 {k:'smash',v:1,n:'kena smash',t:'Smash mendarat di jidat',w:['Mantan Tenis','Pasutri'],s:['Sorry! (senyum)','Itu SENGAJA'],b:'Benjolnya sudah mencetak logo bola dengan jelas. Pelaku bilang "sorry" sambil tos sama partnernya.',km:['Kena smash, tapi dirawat kayak atlet.','Benjol saya lebih terkenal dari saya.'],o:[
  {l:'Kompres es, damaikan pakai kopi',c:-1,p:[3,-1,4,2],h:'Baikan. Kopinya tumpah kena smash berikutnya.'},
  {l:'Skors tukang smash dua minggu',p:[8,-9,4,3],h:'Dia minta banding dengan bukti video slow motion dan pendapat ahli.'},
  {l:'Sewakan helm dan kacamata',c:3,p:[3,-3,-4,-2],h:'Pemula terlihat seperti tukang proyek, tapi untuk pertama kalinya berani maju ke net.'},
  {l:'"Namanya juga olahraga"',p:[-9,6,-4,-3],h:'Sekarang ada tiga orang yang sengaja mengincar jidat.'}]},
 {k:'rokok',v:1,n:'rokok di court',t:'Ada yang merokok di court',fx:'asap',w:['Bapak Kompetitif','Pasutri'],s:['Kan outdoor, Mbak','Uhuk'],b:'Servis pakai tangan kanan, rokok di tangan kiri. Abunya jatuh di rumput sintetis, yang harganya lebih mahal dari motornya.',km:['Udaranya bersih. Napas saya tetap habis, tapi bersih.','Main satu jam, baju saya bau warung kopi.'],o:[
  {l:'Court bebas rokok, ada pojok khusus',a:'asap',p:[4,-3,5,1],h:'Pojok rokoknya jadi tempat paling ramai. Semua gosip pindah ke sana.'},
  {l:'Denda Rp500 ribu, tanpa ampun',c:2,p:[4,-7,3,-1],h:'Dia bayar pakai uang pas, lalu minta kuitansi buat reimburse.'},
  {l:'Tegur pelan, kasih permen',c:-1,p:[1,1,2,1],h:'Permennya habis satu toples. Rokoknya lanjut di parkiran.'},
  {l:'Biarkan, dia member lama',p:[-7,4,-8,-4],h:'Besoknya ada yang bawa cerutu. Lalu shisha.'}]},
 {k:'host2',x:1,when:()=>!G.atur.host,n:'host ganti nama',t:'Host baru, wajah lama',w:['Anak SCBD','Anak Kos'],s:['Halo, saya Rico','Bukannya Riko?'],b:'Host "Fun Match Ceria" muncul lagi. Sekarang namanya "Happy Match Bahagia", kumisnya baru, nomor rekeningnya sama.',km:['Host tipunya ketangkap di sini. Bangga jadi member.','Host tukang kabur masih bebas pasang poster.'],o:[
  {l:'Tahan, panggil semua korban',f:()=>nama(4),p:[6,-4,6,-2],h:'24 orang datang dalam 11 menit. Lebih cepat dari jadwal match mana pun. Uangnya balik.'},
  {l:'Suruh ngepel sampai lunas',c:4,p:[2,4,-3,-4],h:'Hitungannya selesai tahun 2031. Lantainya memang jadi bersih.'},
  {l:'Kasih kesempatan kedua',c:5,p:[-8,-3,-8,-7],h:'Dia terharu, lalu kabur lagi. Kali ini bersama dua raket sewaan.'}]},
 {k:'istri',x:1,n:'sang istri comeback',t:'Sang istri kini jago padel',w:['Geng Arisan','Founder Startup'],s:['Servis siapa?','Sayang, ampun'],b:'Sebulan latihan tiap hari. Sekarang dia menantang mantan suaminya di court 2. Taruhannya: siapa yang dapat mobil.',km:['Nonton istri sah menang 6-0. Terapi terbaik.','Match-nya ditutup. Padahal kami bawa popcorn.'],o:[
  {l:'Jadikan laga utama, jual tiket',c:9,p:[1,3,8,-6],h:'6-0, 6-0. Mobilnya pindah tangan, kuncinya diserahkan di net.'},
  {l:'Angkat jadi kapten tim putri',c:-3,f:()=>{G.member+=6},p:[6,3,8,1],h:'Enam temannya langsung daftar. Yel-yelnya tidak bisa ditulis di sini.'},
  {l:'Tolak, ini lapangan, bukan pengadilan',p:[0,2,-5,4],h:'Mereka main di tempat sebelah. Tempat sebelah penuh sampai parkiran.'}]},
 // khusus minggu turnamen
 {k:'siluman',tr:1,n:'siluman padel',t:'Siluman padel di kelas Beginner',w:['Mantan Tenis','Anak Kos','Pasutri'],s:['Baru 3 kali main','3 kali JUARA?'],b:()=>one(['Di formulir tertulis "baru mulai". Pemanasannya bajada, vibora, lalu lari keluar pintu buat mengembalikan bola.','Daftarnya kelas Beginner. Di Instagram-nya ada foto podium. Empat podium, tahun yang sama.','Namanya di daftar "Budi B.". Sayangnya, semua orang yang lewat menyapa dia "Coach".']),km:['Siluman-nya ketahuan. Kelas Beginner isinya kami-kami lagi.','Kalah 0-6 dari orang yang "baru tiga kali main".'],o:[
  {l:()=>G.papan?'Buka ELO-nya di Trekkr':'Pindahkan ke kelas atas',p:()=>G.papan?[8,3,4,3]:[6,-5,2,-3],h:()=>G.papan?'ELO-nya Gold. Dia bilang "itu kembaran saya". Kembarannya dipindah ke kelas atas.':'Dia pindah sambil bilang dizalimi. Di kelas atas pun dia masuk semifinal.'},
  {l:'Diskualifikasi di depan umum',p:[7,-8,5,-1],h:'Siluman lenyap. Tiga peserta lain mendadak sakit perut dan ikut mundur.'},
  {l:'Suruh main tangan kiri',f:()=>{G.siluman=Math.random()<.5?1:0},p:[2,-3,8,-2],h:'Tetap menang 6-2. Ternyata dia memang kidal, selama ini yang pura-pura tangan kanannya.'},
  {l:'Biarkan, jadwal sudah jalan',f:()=>{G.siluman=1},p:[-9,2,-4,-6],h:'Lawan berikutnya langsung minta maaf duluan sebelum servis.'}]},
 {k:'badcall',tr:1,n:'bad call',t:'Bad call di poin penentu',w:['Bapak Kompetitif','Pasutri'],s:['OUT!!','Masuk sejengkal!'],b:()=>one(['Bolanya jelas di dalam. Yang teriak "out" posisinya paling jauh, sedang menghadap ke arah lain, dan sedang minum.','Golden point, bola kena garis. Tim A bilang out, tim B bilang in, tukang bakso di luar bilang let.','Dia bilang out. Partnernya sendiri bilang in. Sekarang yang ribut satu tim.']),km:['Call-nya adil. Saya kalah dengan tenang.','Garisnya milik bersama, keputusannya milik yang paling keras.'],o:[
  {l:'Sewa wasit buat tiap court',c:-6,p:[3,8,2,4],h:'Protes berhenti. Sekarang semua orang menatap wasitnya tanpa berkedip.'},
  {l:'Ulang poinnya',p:[3,-5,2,1],h:'Diulang. Bolanya jatuh di garis lagi, di titik yang sama.'},
  {l:'Cek rekaman HP penonton',p:[-1,5,4,-5],h:'Videonya 40 detik. 38 detik isinya muka yang merekam.'},
  {l:'Menang yang teriak paling keras',f:()=>nama(3),p:[-6,-7,7,-5],h:'Aturan ini cepat dipelajari. Semifinalnya seperti konser metal.'}]},
 {k:'goodie',tr:1,n:'goodie bag',t:'Goodie bag diprotes',w:['Geng Arisan','Tim HRD'],s:['Isinya cuma ini?','Daftarnya 600 ribu'],b:()=>one(['Isinya: satu air mineral, satu stiker, brosur asuransi, dan kupon diskon 5% yang berlaku sampai kemarin.','Kausnya ukuran S semua. Handuknya seukuran tisu. Kopinya satu saset, untuk berdua.','Isinya sampel sabun, pulpen bekas seminar, dan kalender tahun lalu. Tasnya paling bagus, tapi harus dikembalikan.']),km:['Goodie bag-nya niat. Saya ikut lagi demi kausnya.','Goodie bag-nya lebih ringan dari alasan kalah saya.'],o:[
  {l:'Tambah kaus dan grip baru',c:-12,p:[6,4,9,6],h:'Semua senang. Ada yang mengaku belum dapat, sudah tiga kali.'},
  {l:'Selipkan voucher main',c:-5,p:[5,1,4,4],h:'Vouchernya lebih berharga dari isi lainnya. Tidak sulit, sih.'},
  {l:'Cari sponsor dadakan',c:5,p:[-2,-3,4,-4],h:'Sponsornya obat masuk angin. Tiap peserta dapat 12 saset dan satu kipas.'},
  {l:'"Yang penting pengalamannya, Kak"',f:()=>nama(-4),p:[-6,2,-9,-6],h:'Video unboxing-nya ditonton 90 ribu kali. Judulnya "ZONK".'}]},
 // ekor: akibat keputusan bulan sebelumnya
 {k:'kumis',x:1,n:'Pak Agus berkumis',t:'Member baru: Pak Agus',w:['Bapak Kompetitif','Mantan Tenis'],s:['Saya Agus','Kumisnya miring'],b:'Orang yang kamu usir bulan lalu, sekarang berkumis. Kumisnya lepas waktu servis.',km:['Pak Agus diterima lagi. Kumisnya juga.',''],o:[
  {l:'Pura-pura percaya',p:[-2,7,3,-2],h:'"Selamat datang, Pak Agus." Dia terharu sampai kumisnya jatuh lagi.'},
  {l:'Minta maaf dulu, pakai pantun',p:[4,-3,5,3],h:'Pantunnya tidak berima, tapi satu gedung tepuk tangan.'},
  {l:'Usir lagi, kumisnya ditahan',p:[7,-8,1,5],h:'Kumisnya dipajang di kasir. Tidak ada yang mengambil.'}]},
 {k:'spanduk',x:1,n:'spanduk HP hilang',t:'Spanduk di seberang jalan',w:['Selebgram','Geng Arisan'],s:['Sebarkan, Guys','Aku bawa lakban'],b:'"HATI-HATI, HP HILANG DI SINI". Ukurannya lebih besar dari papan namamu.',km:['Akhirnya bertanggung jawab juga.','Saya tahu tempat ini dari spanduk HP hilang.'],o:[
  {l:'Ganti HP-nya',c:-12,p:[3,1,9,7],h:'Spanduknya diganti: "TEMPAT INI BAIK". Ukurannya jauh lebih kecil.'},
  {l:'Pasang spanduk balasan',c:-1,f:()=>nama(5),p:[1,3,-5,-5],h:'"HP-NYA ADA DI TASNYA SENDIRI". Lalu lintas macet karena orang membaca.'},
  {l:'Diamkan sampai hujan',f:()=>nama(-5),p:[-3,0,-6,-5],h:'Ternyata bahannya anti air.'}]},
 {k:'resepsi',x:1,n:'resepsi di court',t:'Pasangan lamaran balik lagi',w:['Anak SCBD','Selebgram'],s:['Kita jadi nikah!','Temanya padel'],b:'Mereka mau resepsi di court. 300 tamu, prasmanan di garis servis, pelaminan menempel kaca.',km:['Kondangan sambil padel. Amplopnya buat sewa court.','Mau main, malah salaman sama pengantin.'],o:[
  {l:'Sewakan seharian',c:20,f:()=>{nama(6);R.courts.forEach(c=>{c.st='seal';c.t=2;c.players=[]})},p:[-3,-10,8,-6],h:'Meriah. Pengantin prianya masuk lewat pintu kaca, sayangnya masih tertutup.'},
  {l:'Tolak, kirim kado raket',c:-3,p:[1,4,-2,2],h:'Raketnya dipajang di pelaminan orang lain. Tetap manis.'}]},
 {k:'anak',x:1,n:'anak-anak Oren',t:'Si Oren ternyata betina',when:()=>G.atur.oren,w:['oren','Geng Arisan'],s:['Meong x5','GEMES BANGET'],b:'Lima anak kucing lahir di ruang admin, persis di atas berkas pajak.',km:['Saya member baru. Ngakunya buat padel.','Anak kucingnya dipindah. Saya ikut pindah.'],o:[
  {l:'Rawat semuanya',c:-3,p:[4,-4,8,1],h:'Kasirmu sekarang enam ekor. Yang bekerja tetap nol.'},
  {l:'Adopsi, syaratnya jadi member',f:()=>{G.member+=5},p:[2,1,-3,3],h:'Lima member baru, lima kucing pindah. Oren menatapmu lama sekali.'},
  {l:'Pindahkan ke gudang',p:[-5,3,-8,0],h:'Mereka menemukan jalan kembali. Lewat AC.'}]}];
for(const d of DRAMA){NAMA['d_'+d.k]='urusan '+d.n;KOMEN['d_'+d.k]=d.km}
const isiD=x=>typeof x==='function'?x():x;
function pilihDrama(){G.ekor=G.ekor.filter(e=>DRAMA.some(d=>d.k===e.k));const e=G.ekor.find(e=>e.m<=G.month);if(e){G.ekor=G.ekor.filter(x=>x!==e);const d=DRAMA.find(d=>d.k===e.k);if(!d.when||d.when())return d}
 // aturan yang sudah berlaku mencegah dramanya muncul lagi
 const ok=d=>!d.x&&!d.tr&&(!d.when||d.when())&&!d.o.some(o=>o.a&&G.atur[o.a]);let L=DRAMA.filter(d=>ok(d)&&!G.dseen.includes(d.k));if(!L.length){G.dseen=G.dseen.slice(-4);L=DRAMA.filter(d=>ok(d)&&!G.dseen.includes(d.k))}const B=L.filter(d=>d.v);return L.length?one(B.length&&Math.random()<.3?B:L):null}
// dua drama per turnamen: hari pertama siluman atau goodie bag, lalu bad call atau siluman yang belum muncul
function dramaTurnamen(T){const a=T.d1?(T.d1==='siluman'||Math.random()<.5?'badcall':'siluman'):one(['siluman','goodie']);if(!T.d1)T.d1=a;else T.d2=a;R.drAt=1e9;return dramaPemain(DRAMA.find(d=>d.k===a))}
function dramaPemain(d=pilihDrama()){if(!d)return false;if(!d.x&&!d.tr)G.dseen.push(d.k);
 ask(isiD(d.t),isiD(d.b),d.o.map(o=>{const c=o.c||0,a=o.a&&ATURAN[o.a];return[isiD(o.l)+((a?` (aturan tetap, ${a.b(G)?rp(a.b(G))+'/bln':'gratis'})`:c?` (${c>0?'+':''}${rp(Math.abs(c))})`:'').replace(/(Rp[\d.,]+) jt/,'$1\u00a0jt')),()=>{const v=isiD(o.p),p=puasG();if(c)money(c);if(o.a){G.atur[o.a]=1;G.kenal[o.a]=1}if(o.e)G.ekor.push({k:o.e,m:G.month+1});if(o.f)o.f();
  GK.forEach((g,i)=>p[g]=lim(p[g]+v[i],3,99));sinkron();G.kenang=G.kenang.filter(x=>x.k!==d.k);G.kenang.push({k:d.k,d:v.map(x=>x*.5),n:2});hud();return isiD(o.h)}]}),d);return true}
// perubahan kepuasan setelah satu keputusan
const hasilPuas=p0=>{const p=puasG(),D=GK.map(g=>Math.round(p[g])-Math.round(p0[g]));return D.some(d=>d)?`<div class="rp hs">${GK.map((g,i)=>`<div>${wajah(p[g],34)}<b class="${D[i]<0?'mn':D[i]>0?'ps':''}">${D[i]>0?'+':''}${D[i]||'0'}</b><small>${GRUP[g].n}</small></div>`).join('')}</div>`:''};
// ---------- panggung kecil di atas kartu drama
function kucing(c,x,y,s,t){const u=s/10;c.save();c.translate(x,y);c.fillStyle='#0003';c.beginPath();c.ellipse(0,0,3.4*u,.9*u,0,0,7);c.fill();c.strokeStyle='#ef8a1d';c.lineWidth=1*u;c.lineCap='round';c.beginPath();c.moveTo(-2.4*u,-1*u);c.quadraticCurveTo(-4.8*u,-2*u,-4*u+Math.sin(t*3)*.6*u,-4.4*u);c.stroke();c.fillStyle='#ef8a1d';c.beginPath();c.ellipse(0,-1.9*u,2.6*u,2*u,0,0,7);c.fill();c.beginPath();c.arc(1*u,-4.6*u,1.9*u,0,7);c.moveTo(-.7*u,-5.300*u);c.lineTo(-.5*u,-7.500*u);c.lineTo(.9*u,-6.300*u);c.moveTo(1.300*u,-6.300*u);c.lineTo(2.700*u,-7.400*u);c.lineTo(2.800*u,-5.200*u);c.fill();c.fillStyle='#fff';c.beginPath();c.ellipse(1.200*u,-4*u,.9*u,.6*u,0,0,7);c.fill();c.fillStyle='#14213d';c.beginPath();c.arc(.4*u,-4.9*u,.28*u,0,7);c.arc(1.900*u,-4.9*u,.28*u,0,7);c.fill();c.restore()}
function efek(c,k,w,h,t){if(k==='hujan'){c.fillStyle='#8fd0f5cc';c.beginPath();c.ellipse(w*.5,h*.9,w*.24,7,0,0,7);c.fill();c.strokeStyle='#2f7fc0';c.lineWidth=2;c.beginPath();for(let i=0;i<34;i++){const x=(i*61.7)%w,y=((i*37+t*170)%(h+20))-12;c.moveTo(x,y);c.lineTo(x-3,y+10)}c.stroke()}
 if(k==='silau'){const x=w*.5,y=h*.34,g=c.createRadialGradient(x,y,4,x,y,h*(.8+Math.sin(t*3)*.05));g.addColorStop(0,'#fffef0');g.addColorStop(.3,'#fff3a8dd');g.addColorStop(1,'#fff3a800');c.fillStyle=g;c.fillRect(0,0,w,h)}
 if(k==='asap')for(let i=0;i<7;i++){const f=((t*.35+i/7)%1);c.fillStyle=`rgba(90,96,110,${.5*(1-f)})`;c.beginPath();c.arc(w*.3-26+Math.sin(f*6+i)*7,h*.66-f*h*.55,4+f*12,0,7);c.fill()}}
function panggung(cv2,d){const w=cv2.clientWidth,h=cv2.clientHeight,r=Math.min(2,devicePixelRatio||1),c=cv2.getContext('2d');cv2.width=w*r;cv2.height=h*r;const diam=matchMedia('(prefers-reduced-motion:reduce)').matches;
 const kata=(t,x,y,bg)=>{c.font=`800 ${h<100?12:13}px Nunito,sans-serif`;const q=c.measureText(t).width+16;x=Math.max(q/2+6,Math.min(w-q/2-6,x));c.fillStyle='#14213d';c.beginPath();c.roundRect?c.roundRect(x-q/2-2,y-13,q+4,26,10):c.rect(x-q/2-2,y-13,q+4,26);c.fill();c.fillStyle=bg;c.beginPath();c.roundRect?c.roundRect(x-q/2,y-11,q,22,8):c.rect(x-q/2,y-11,q,22);c.fill();c.fillStyle='#14213d';c.textAlign='center';c.textBaseline='middle';c.fillText(t,x,y+1);c.textBaseline='alphabetic'};
 const gambar=ms=>{if(!cv2.isConnected)return;const t=diam?0:ms/1000;c.setTransform(r,0,0,r,0,0);c.fillStyle='#bfe3f7';c.fillRect(0,0,w,h);c.fillStyle='#1667c7';c.fillRect(0,h*.68,w,h);c.strokeStyle='#fff';c.lineWidth=2.5;c.beginPath();c.moveTo(0,h*.8);c.lineTo(w,h*.8);c.stroke();c.strokeStyle='#14213d55';c.lineWidth=3;for(let x=w*.1;x<w;x+=w*.2){c.beginPath();c.moveTo(x,0);c.lineTo(x,h*.68);c.stroke()}
  d.w.forEach((n,i)=>{const N=d.w.length,x=w*(N>2?[.16,.4,.8][i]:i?.7:.3)+Math.sin(t*9+i*2)*1.6,y=h-9;if(n==='oren')kucing(c,x,y,h<100?50:88,t);else person(c,x,y,h<100?44:74,FOLK.find(f=>f.n===n),['#e3222b','#ffc91f','#2fbf78'][i],Math.sin(t*4+i*2)*.5,i===N-1?-1:1)});efek(c,d.fx,w,h,t);
  kata(d.s[0],w*.26,16,'#fff');kata(d.s[1],w*.74,i2(h),'#ffc91f');if(!diam)requestAnimationFrame(gambar)};const i2=()=>16+(c.measureText(d.s[0]+d.s[1]).width>w-(h<100?40:70)?26:0);gambar(0)}
