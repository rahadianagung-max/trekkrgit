-- 33 · Juragan Padel: hapus liga mingguan dari migrasi 31, digantikan laga giliran di migrasi 32.
-- Umurnya hanya beberapa jam dan belum pernah ada peserta. Kalau ternyata ada isinya, migrasi ini berhenti.
do $$ begin
  if exists (select 1 from public.juragan_liga) or exists (select 1 from public.juragan_liga_laga) then raise exception 'juragan_liga tidak kosong, jangan dihapus'; end if;
end $$;
drop function if exists public.jp_liga(text, integer[], text[]), public.jp_liga_keluar(uuid, timestamptz), public.jp_liga_atur(uuid, timestamptz, integer[], text[]), public.jp_liga_ikut(uuid, timestamptz),
  public.jp_liga_lihat(uuid, timestamptz), public.jp_liga_musim(uuid, date), public.jp_liga_nama(uuid, text), public.jp_liga_jalan(timestamptz), public.jp_liga_tabel(date, integer),
  public.jp_liga_main(date, integer, integer, integer, integer, integer), public.jp_liga_bot(date, integer, integer), public.jp_liga_pasangan(boolean), public.jp_liga_kuat(uuid);
drop table if exists public.juragan_liga_laga, public.juragan_liga;
