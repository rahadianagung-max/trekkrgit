# Box Office Indonesia (`/cinema`)

Halaman statis. `index.html` membaca `data/*.json` dan menghitung semua angka di browser.
`simulasi/` adalah simulator portofolio film (berdiri sendiri). Kedua halaman `noindex`.

## Data
- `data/daily.json` — film #1 harian Cinepoint sejak 2023-01-01.
  Kolom: `date, title, genre, adm, total, showtimes, score, nat`.
  `nat`: 1 = film Indonesia, 0 = asing, `null` = belum diketahui (dikecualikan dari porsi nasional, tampil sebagai "?").
- `data/films.json` — film nasional dengan sutradara & rumah produksi (Wikipedia, statis).
- `data/meta.json` — `updated`, `daily_last`, sumber.

## Pembaruan otomatis
`.github/workflows/cinema-update.yml` jalan tiap Senin 10:13 WIB (bisa juga manual lewat
"Run workflow", opsi `dry_run` untuk uji). Workflow menjalankan `scripts/update-daily.mjs`
(Playwright Chromium), menambah hari baru dari Cinepoint, lalu commit `cinema: update data YYYY-MM-DD`
ke branch default — push itu memicu deploy Vercel. Judul yang asalnya tidak ketemu diisi `null`
dan dicantumkan di ringkasan job untuk dikoreksi manual.

Uji lokal:

```bash
npm i --no-save --no-package-lock playwright@1 && npx playwright install chromium
node cinema/scripts/update-daily.mjs --dry-run   # tanpa menulis file
```
