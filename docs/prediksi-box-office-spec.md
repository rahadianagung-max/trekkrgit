# Prediksi Box Office: spesifikasi MVP

Status: **fase 1 (MVP internal) sudah dibangun** — 14 Des 2026. Lihat bagian "Implementasi fase 1" di bawah.

## Keputusan yang sudah diambil
- **Poin murni.** Tidak ada hadiah, tidak bisa dibeli, tidak bisa ditransfer, tidak bisa dicairkan. Imbalannya hanya **badge** dan peringkat.
- **Tujuan:** mengukur dan mengasah seberapa "movie expert" seseorang. Data dan analisis disediakan di setiap pasar.
- **Wajib akun Trekkr.** Login lewat Supabase Auth yang sudah ada (`trekkr-auth.js`: Google atau magic link).
- **Cakupan awal: film saja.**

## 1. Konsep
Pengguna membeli saham **YA** atau **TIDAK** pada pertanyaan seputar box office Indonesia.

- Satu saham dibayar **100 Tiket** kalau tebakannya benar dan 0 kalau salah.
- Harga 1–99 Tiket mencerminkan peluang menurut publik. Contohnya, harga 63 berarti publik menilai peluangnya 63%.
- Posisi boleh dijual kembali sebelum pasar ditutup.
- Setiap pasar menampilkan **Model Trekkr** (peluang dari model `/cinema`) di sebelah **Publik** (harga pasar).

## 2. Ekonomi Tiket
| Aturan | Nilai awal |
|---|---|
| Saldo saat daftar | 1.000 Tiket |
| Bonus mingguan (login) | +100 Tiket, hanya kalau saldo < 2.000 |
| Batas posisi per pasar per orang | 300 Tiket modal |
| Musim | per kuartal; peringkat musim di-reset, saldo tidak |

Aturan anti-akun ganda: satu akun Trekkr = satu dompet. Bonus baru aktif setelah email terverifikasi.

## 3. Mekanisme harga: LMSR biner
- Biaya: `C(qY, qN) = b · ln(e^(qY/b) + e^(qN/b))`, dikali 100 Tiket.
- Harga YA: `pY = e^(qY/b) / (e^(qY/b) + e^(qN/b))`.
- Biaya beli Δ saham YA = `100 · [C(qY+Δ, qN) − C(qY, qN)]`.
- **Harga awal** diambil dari peluang Model Trekkr, dengan `q` awal yang disetel agar `pY = p_model`, dibatasi ke rentang 5–95%.
- `b` per pasar (satuan saham, 1 saham = 100 Tiket), default **25**, rentang 5–400. Dengan b=25, modal maksimal 300 Tiket menggeser harga ±6 poin di sekitar 50%. (Draf awal menulis 150–400; itu terlalu berat karena 300 Tiket hanya menggeser ±1 poin.) Rugi maksimal sistem per pasar = `100 · b · ln 2` ≈ 1.733 Tiket.
- **Pasar pilihan ganda** (misalnya "Film apa #1 Sabtu ini?") dibuat sebagai kumpulan pasar biner, satu per pilihan, seperti yang dilakukan Kalshi. Dengan begitu MVP cukup punya satu mesin harga.

## 4. Jenis pasar MVP (bisa ditentukan dari data yang ada)
`daily.json` hanya mencatat **film #1 per hari**, jadi semua pasar MVP harus bisa dijawab dari data itu.

| Template | Contoh | Penentuan hasil |
|---|---|---|
| #1 pada tanggal tertentu | "Film X jadi #1 pada Sabtu 3 Jan?" | baris `daily` tanggal itu |
| Jumlah hari #1 | "Film X jadi #1 ≥ 5 hari dalam Januari?" | hitung baris |
| Ambang total | "Total Film X tercatat ≥ 1 juta pada salah satu hari ia #1, sebelum 31 Jan?" | kolom `total` |
| Ambang harian | "Penonton film #1 pada 1 Jan ≥ 500 ribu?" | kolom `adm` |
| Porsi nasional | "Film nasional #1 ≥ 20 hari di Desember?" | kolom `nat` |
| Sekuel | "Film X 2 jadi #1 dengan total ≥ total film pertama?" | `daily` + `sequels.json` |

**Fase 2:** perluas scraper agar ikut mengambil top-10 harian (atau total akhir per film). Setelah itu pasar seperti "Film X tembus 1 juta?" bisa dijawab penuh, tidak hanya pada hari ia #1.

### Waktu penentuan hasil
Pembaruan Cinepoint masih manual. Usulnya: jalankan workflow `cinema-update` **setiap Senin**. Pasar ditutup paling lambat H-1 dari peristiwa, lalu ditentukan hasilnya setelah update Senin berikutnya. Kalau data tidak muncul dalam 21 hari, pasar **dibatalkan** dan semua Tiket dikembalikan.

## 5. Panel data dan analisis di setiap pasar
- Peluang Model Trekkr dan **faktor penentunya** (PH, sutradara, genre, IP, musim). Ini memakai ulang `predict()` dan `fitModel()` dari `cinema/index.html`, yang perlu dipindah ke modul bersama `cinema/model.js`.
- Film pembanding (PH, sutradara, genre, dan asal cerita yang mirip).
- Indeks musim: bulan, hari, tanggal merah, Lebaran.
- Rekam jejak PH dan sutradara: median, peluang ≥1 juta, peluang <100 ribu.
- Rasio sekuel terhadap film pertama (kalau relevan).
- Grafik harga publik dari waktu ke waktu, plus jumlah peserta.

## 6. Skor "Movie Expert"
Profit Tiket saja bisa didongkrak dengan bermain di banyak pasar. Karena itu peringkat memakai skor gabungan:

| Metrik | Arti |
|---|---|
| **Profit musim** | Tiket bersih dari pasar yang selesai di musim ini |
| **ROI** | profit ÷ total modal (minimal 10 pasar) |
| **Brier vs publik** | dari setiap pembelian: membeli YA di harga p berarti "peluangnya > p". Skor = seberapa sering tebakan itu benar dibanding harga publik saat membeli |
| **Mengalahkan Model** | menang sambil mengambil posisi yang berlawanan dengan Model Trekkr (selisih ≥15 poin persen) |

**Tingkat expert**, mirip tier ELO: Penonton → Cinephile → Kritikus → Kurator → Oracle. Tingkat ditentukan dari Brier vs publik dan jumlah pasar yang sudah selesai.

## 7. Badge (contoh awal)
| Badge | Syarat |
|---|---|
| Tiket Pertama | transaksi pertama |
| Kritikus | 10 pasar selesai |
| Sniper | menang setelah membeli di harga ≤ 20 |
| Kontrarian | menang melawan publik ≥ 75% |
| Pengalah Model | 10× Mengalahkan Model |
| Spesialis Horor / Komedi / Drama | ROI tertinggi 10% teratas di genre itu (min. 8 pasar) |
| Raja Lebaran | profit tertinggi di pasar periode Lebaran |
| Beruntun 5 | 5 pasar berturut-turut menang |
| Top 10 Musim | peringkat 10 besar pada akhir kuartal |

Badge tampil di passport pemain Trekkr (`/player/<nama>`), sehingga identitas padel dan film menyatu.

## 8. Teknis
**Supabase** (project Trekkr, tabel baru dengan RLS aktif):
- `pm_markets`: id, slug, pertanyaan, aturan, template, parameter (jsonb), `b`, `q_yes`, `q_no`, `p_model`, opens_at, closes_at, status (`open|closed|resolved|void`), outcome, resolved_at, group_id
- `pm_wallets`: user_id, balance, last_bonus_at
- `pm_positions`: user_id, market_id, shares_yes, shares_no, cost_basis
- `pm_trades`: id, user_id, market_id, side, shares, tiket, price_before, price_after, p_model_at, created_at
- `pm_ledger`: setiap mutasi Tiket (signup, bonus, trade, payout, refund), hanya boleh ditambah, tidak boleh diubah
- `pm_badges`, `pm_user_badges`

Fungsi Postgres (security definer, dipanggil dengan JWT pengguna):
- `pm_trade(market_id, side, tiket | shares)`: mengunci baris pasar, menghitung LMSR, cek saldo dan batas, lalu menulis trade, posisi, ledger, dan wallet dalam satu transaksi.
- `pm_resolve(market_id, outcome)` dan `pm_void(market_id)`: khusus admin atau service role.
- `pm_leaderboard(season)`: view atau fungsi untuk peringkat.

**Penentuan hasil otomatis:** tambahkan langkah setelah `cinema-update` yang menjalankan `cinema/scripts/resolve-markets.mjs`. Skrip ini membaca `daily.json`, mengevaluasi template tiap pasar yang sudah jatuh tempo, lalu memanggil `pm_resolve` dengan service key (secret GitHub Actions). Ada mode `--dry-run`.

**Frontend** (statis, gaya Trekkr):
- `/prediksi`: daftar pasar (terbuka, segera tutup, selesai) dan saldo
- `/prediksi/<slug>`: detail pasar, panel analisis, tombol beli dan jual
- `/prediksi/peringkat`: leaderboard musim dan sepanjang masa
- Admin: form membuat pasar dari template, dengan Model Trekkr terisi otomatis

## 9. Rencana fase
1. **MVP (internal):** skema dan fungsi, 3 template (#1 tanggal, jumlah hari #1, porsi nasional), halaman daftar dan detail, penentuan hasil manual oleh admin.
2. **Beta publik:** penentuan hasil otomatis, leaderboard, 6 badge, panel analisis lengkap.
3. **Fase 2:** scraper top-10 harian, template ambang total penuh, badge per genre, profil expert di passport.

## Implementasi fase 1 (14 Des 2026)
- **Database** (Supabase, `supabase/migrations/21_prediksi_box_office.sql`): tabel `pm_admins`, `pm_markets`, `pm_wallets`, `pm_positions`, `pm_trades`, `pm_ledger` dengan RLS (baca milik sendiri; pasar publik). Tidak ada policy tulis: semua mutasi lewat fungsi security definer `pm_me` (dompet + bonus mingguan), `pm_buy`, `pm_sell`, `pm_series` (riwayat harga tanpa identitas), dan `pm_admin_create|update|resolve|void`.
- **Halaman:** `/prediksi` (daftar + dompet + posisiku), `/prediksi/<slug>` (harga, grafik Publik vs Model, beli/jual dengan pratinjau, panel data, aturan), `/prediksi/admin` (buat pasar dari template, saran hasil dari data, resolve/void).
- **Template:** `no1_date`, `no1_days`, `nat_days` (+ `custom`). Teks pertanyaan/aturan, evaluasi hasil, dan panel analisis ada di `prediksi/pm.js` (dipakai ulang nanti oleh `resolve-markets.mjs`).
- **Model Trekkr:** `nat_days` diisi otomatis dari peluang dasar historis (Laplace); `no1_date`/`no1_days` masih diisi manual oleh admin dengan konteks data.
- **Admin:** tambahkan user ke `pm_admins` lewat SQL Editor (halaman admin menampilkan perintahnya beserta user_id).
- **Belum:** leaderboard, skor Movie Expert, badge, resolve otomatis (fase beta publik).

## Catatan risiko
- Poin murni tanpa hadiah memperkecil risiko dianggap perjudian, tetapi tetap konsultasikan ke pengacara sebelum ada fitur yang memberi nilai pada Tiket.
- Jangan pernah menambahkan pembelian Tiket, transfer, atau penukaran Tiket dengan barang atau voucher.
- Aturan setiap pasar harus tertulis jelas: sumber data, tanggal, dan apa yang terjadi kalau data tidak tersedia.

---

## 10. Mode kedua: Slate Challenge (simulasi investor film)

Keputusan pemilik (14 Des 2026): **bentuk gabungan**. Pasar prediksi mingguan tetap jalan, ditambah satu Slate Challenge per musim. Bursa film ala saham (harga harian per film) **ditunda**. Mockup: `cinema/mockup/slate.html`.

### Aturan
- Dana virtual **Rp 10 M** per musim (kuartal). Dana ini terpisah dari Tiket, tidak bisa dibeli, dicairkan, atau ditukar.
- **Wajib berbentuk slate:** minimal 4 film, maksimal 30% dana di satu film, maksimal 50% dari budget satu film. Tujuannya mengajarkan pemain menekan risiko rugi lewat portofolio.
- Slate dikunci sebelum batas waktu (sebelum film pertama di slate tayang).
- **Admin mengisi per film:** budget, pendapatan di luar tiket (OTT, TV, sponsor, internasional), jadwal tayang, dan syarat bagi hasil (BEP, porsi investor). Semuanya diberi label **estimasi admin, hanya simulasi**.
- Hasil dihitung dari **penonton nyata** setelah film tayang × Rp bersih per penonton + pra-jual estimasi admin × realisasi, lalu melalui waterfall per film.

### Model penonton per film (awal)
- Median = median semua film × √(median genre ÷ semua) × √(median asal cerita ÷ semua) × √(indeks bulan tayang).
- Sebaran lognormal, σ = 0,65 × rata-rata σ log genre dan asal cerita. Faktor pasar bersama σ = 0,15.
- Dikalibrasi ulang setelah musim pertama selesai.

### Skor
- **MOIC slate − MOIC indeks** (indeks = dana dibagi rata ke semua film slate).
- **Skor per risiko** = selisih ÷ sebaran hasil antar film di slate pemain.
- Opsional: pemain menebak P50/P90 penonton tiap film; dinilai dengan quantile loss dan cakupan interval.
- Badge: Diversifier, Pemburu Sleeper Hit, Negosiator, Anti-Sekuel, Slate Pertama.

### Prasyarat data
Hasil akhir butuh **total penonton setiap film nasional**, bukan hanya film #1. Scraper Cinepoint harus diperluas (top-10 harian atau total per film di direktori) sebelum musim pertama dimainkan.

### Batasan komunikasi
Judul dan angka film nyata hanya boleh tampil sebagai estimasi simulasi. Jangan menyatakan film nyata "rugi Rp X". Tidak ada tautan atau ajakan ke investasi sungguhan (wilayah OJK).

### Implementasi fase 1 (15 Des 2026)
- Halaman: `/cinema/investor` (main), `/cinema/investor/admin` (admin, akun di `pm_admins`). Klien bersama `cinema/investor/fi.js`.
- Supabase (`supabase/migrations/22_fantasy_investor.sql`): `fi_seasons`, `fi_films`, `fi_slates`; RPC `fi_save_slate`, `fi_leaderboard`, `fi_crowd`, `fi_is_admin`, `fi_admin_season`, `fi_admin_film`, `fi_admin_film_delete`, `fi_admin_actual`, `fi_admin_score`. Tabel hanya bisa ditulis lewat RPC.
- Aturan ditegakkan di server: dana harus habis, kelipatan Rp 0,5 M, min. film, maks. porsi dana per film, maks. porsi budget film, dan tidak bisa diubah setelah `lock_at`. Estimasi film juga dibekukan setelah slate dikunci.
- Minat kolektif per film (`fi_crowd`) baru terlihat setelah slate dikunci, agar pemain tidak ikut-ikutan.
- Skor: MOIC slate, MOIC indeks (dana rata ke semua film musim), selisih, skor per risiko = selisih ÷ max(simpangan baku MOIC film di slate, 0,10). Peringkat memakai skor per risiko.
- Penonton aktual diisi admin; halaman admin menyarankan angka total kumulatif tertinggi dari `cinema/data/top10.json` (film yang jatuh dari 10 besar bisa sedikit lebih rendah dari total akhir, jadi admin boleh mengoreksi).
- Sumber daftar film: diisi admin. m.21cineplex.com menolak akses otomatis (HTTP 403) sehingga tidak dipakai sebagai sumber data.
