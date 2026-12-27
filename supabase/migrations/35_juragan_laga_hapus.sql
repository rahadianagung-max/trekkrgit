-- 35 · Juragan Padel: hapus laga giliran dari migrasi 32, digantikan tantangan di migrasi 34.
-- Umurnya hanya sebentar. Kalau ternyata ada laganya, migrasi ini berhenti.
do $$ begin
  if exists (select 1 from public.juragan_laga) then raise exception 'juragan_laga tidak kosong, jangan dihapus'; end if;
end $$;
drop function if exists public.jp_laga(text, bigint, integer, integer, text), public.jp_laga_aksi(uuid, timestamptz, text, bigint, integer, integer, text), public.jp_laga_lihat(uuid, timestamptz),
  public.jp_laga_sapu(timestamptz), public.jp_laga_isi_bot(bigint, timestamptz), public.jp_laga_adu(bigint, timestamptz), public.jp_laga_tutup(bigint, text, boolean, timestamptz),
  public.jp_laga_nama(uuid, text), public.jp_laga_pasangan(boolean), public.jp_laga_kuat(uuid), public.jp_laga_batas(timestamptz);
drop table if exists public.juragan_laga;
