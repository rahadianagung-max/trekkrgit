# Trekkr → Supabase

Migrasi database Trekkr dari Google Sheets ke Supabase (Postgres).

## Cara kerja (ringkas)

- `api/sheet.js` tetap berisi seluruh logika. Ia mengakses data lewat
  `getSheets()`.
- `api/_supasheets.js` adalah **drop-in** berbentuk sama seperti client Google
  Sheets, tapi setiap panggilan diterjemahkan ke Supabase (PostgREST).
- **Saklar** di `getSheets()`: kalau `SUPABASE_URL` **dan**
  `SUPABASE_SERVICE_KEY` ada → pakai Supabase; kalau tidak → tetap Google Sheets
  (perilaku lama, aman).

## Variabel lingkungan (server-side, mis. di Vercel)

| Nama | Isi |
|---|---|
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_KEY` | kunci **service_role** (rahasia) |

Selama dua-duanya belum diisi, situs tetap memakai Google Sheet.

## Urutan migration (SQL)

Jalankan berurutan di Supabase SQL Editor:

1. `migrations/01_players_ratings.sql`
2. `migrations/02_matches_sessions.sql`
3. `migrations/03_venues.sql`
4. `migrations/04_tournaments.sql`
5. `migrations/05_registration_admin_rankedevent.sql`
6. `migrations/06_extra_tables.sql`
7. `migrations/07_schema_fixes.sql`
8. `migrations/08_enable_rls.sql` (keamanan; sebelum go-live)
9. `migrations/09_player_accounts.sql`
10. `migrations/10_playrank_seed.sql` (kolom `seed_estimate` — PlayRank Step 1)
11. `migrations/11_tier_boundaries.sql` (cache cutoff Series Tier — PlayRank Step 3)
12. `migrations/12_calibration_flags.sql` (flag sandbagging kalibrasi — PlayRank Step 5)
13. `migrations/23_chibi_chess.sql` (room online game `/chess`; mandiri, tidak menyentuh tabel lain)
14. `migrations/24_chess_players_leaderboard.sql` (pemain, histori, leaderboard `/chess`; butuh 23. Jalankan **sebelum** men-deploy halamannya)

Data lama diimpor via CSV (Table Editor → Import data from CSV).

## Catatan

- `league_series` belum dibuat (tab kosong/tak dipakai di kode).
- Backend tunggal: Vercel `api/sheet.js` (Netlify sudah dipensiunkan/dihapus).
- Kolom semua bertipe `text` (lift-and-shift). Bisa diperketat nanti.
