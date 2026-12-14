# Box Office Indonesia (`/cinema`)

Halaman statis. `index.html` membaca `data/*.json` dan menghitung semua angka di browser.
`simulasi/` adalah simulator portofolio film (berdiri sendiri). Kedua halaman `noindex`.

## Data
- `data/daily.json` — film #1 harian Cinepoint sejak 2023-01-01.
  Kolom: `date, title, genre, adm, total, showtimes, score, nat`.
  `nat`: 1 = film Indonesia, 0 = asing, `null` = belum diketahui (dikecualikan dari porsi nasional, tampil sebagai "?").
- `data/top10.json` — 10 besar harian Cinepoint (dialog yang muncul saat tanggal di tabel Top Box Office diklik).
  Kolom: `date, rank, title, genre, adm, total, showtimes, score, nat`. `total` = total penonton kumulatif film
  pada tanggal itu, jadi total akhir sebuah film ≈ `total` terbesarnya (film di luar 10 besar menambah sedikit).
  Riwayat sejak 2023 diisi bertahap: setiap run mengambil paling banyak `--top10-max` hari (default 45),
  terbaru dulu lalu mundur. Dibutuhkan untuk pasar ambang total dan Slate Challenge.
- `data/films.json` — film nasional dengan sutradara & rumah produksi (Wikipedia, statis).
- `data/meta.json` — `updated`, `daily_last`, sumber.

## Pembaruan data (manual)
`.github/workflows/cinema-update.yml` **tidak terjadwal**; jalankan sendiri lewat tab Actions →
`cinema-update` → "Run workflow" (opsi `dry_run` untuk uji). Sengaja manual agar akses ke Cinepoint
jarang dan tidak berpola, untuk menghindari pemblokiran IP. Workflow menjalankan `scripts/update-daily.mjs`
(Playwright Chromium), menambah hari baru dan 10 besar harian dari Cinepoint (input `top10_max`), lalu commit `cinema: update data YYYY-MM-DD`
ke branch default — push itu memicu deploy Vercel. Judul yang asalnya tidak ketemu diisi `null`
dan dicantumkan di ringkasan job untuk dikoreksi manual.

Uji lokal:

```bash
npm i --no-save --no-package-lock playwright@1 && npx playwright install chromium
node cinema/scripts/update-daily.mjs --dry-run --top10-max 3   # tanpa menulis file
```

Asal film (`nat`) dicari di Movie Directory Cinepoint: ketik judul, klik hasil autocomplete, baca baris
`Country` di halaman detail (`Local` = 1). Label halaman detail tampil sebelum nilainya, jadi script
menunggu sampai baris setelah `Country` berisi nilai. Paling banyak `--nat-max` pencarian per run (default 20).
