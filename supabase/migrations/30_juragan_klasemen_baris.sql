-- ============================================================================
-- 30 · Juragan Padel: klasemen di sekitar posisi pemain
--
-- Layar menampilkan 3 besar + 5 peringkat di sekitar pemain, lalu memuat 10
-- baris lagi saat diminta. Kolom yang terlihat pemain lain tidak bertambah:
-- persis sama dengan daftar 20 besar di jp_klasemen (migrasi 29).
-- jp_klasemen hanya bertambah 'dekat'; game versi lama tetap jalan.
-- ============================================================================

-- p_papan: terkaya | tahun | bep. Paling banyak 20 baris sekali ambil.
-- Kosong kalau papan belum dibuka (kurang dari 10 juragan).
create or replace function public.jp_klasemen_baris(p_papan text, p_dari integer, p_sampai integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid(); d integer := greatest(coalesce(p_dari, 1), 1); s integer; hasil jsonb;
begin
  if u is null then raise exception 'Belum masuk'; end if;
  s := least(coalesce(p_sampai, d), d::bigint + 19);
  if (select count(*) from public.juragan_klasemen where ikut and not sembunyi and laba is not null) < 10 then return '[]'::jsonb; end if;
  with p as (select * from public.juragan_klasemen where ikut and not sembunyi),
  x as (
    select row_number() over (order by laba desc, laba_at, user_id) no, jsonb_build_object('nama', nama, 'juragan', juragan, 'level', level, 'laba', laba, 'bulan', bulan, 'court', court, 'cabang', cabang, 'aku', user_id = u) b
      from p where p_papan = 'terkaya' and laba is not null
    union all
    select row_number() over (order by laba12 desc, laba12_at, user_id), jsonb_build_object('nama', nama, 'juragan', juragan, 'level', level, 'laba', laba12, 'aku', user_id = u)
      from p where p_papan = 'tahun' and laba12 is not null
    union all
    select row_number() over (order by bep_bulan, bep_court desc, bep_at, user_id), jsonb_build_object('nama', nama, 'juragan', juragan, 'level', level, 'bulan', bep_bulan, 'court', bep_court, 'aku', user_id = u)
      from p where p_papan = 'bep' and bep_bulan is not null)
  select coalesce(jsonb_agg(jsonb_build_object('no', no) || b order by no), '[]'::jsonb) into hasil from x where no between d and s;
  return hasil;
end $$;

revoke all on function public.jp_klasemen_baris(text, integer, integer) from public, anon, authenticated;
grant execute on function public.jp_klasemen_baris(text, integer, integer) to authenticated;

-- 'tutup' = pemanggil memilih tersembunyi
-- 'dekat' = 4 baris di atas dan di bawah pemanggil per papan, hanya kalau posisinya di bawah 16 besar
create or replace function public.jp_klasemen() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid(); n integer; hasil jsonb;
begin
  if u is null then raise exception 'Belum masuk'; end if;
  with p as (select * from public.juragan_klasemen where ikut and not sembunyi),
  a as (select *, row_number() over (order by laba desc, laba_at, user_id) no from p where laba is not null),
  t as (select *, row_number() over (order by laba12 desc, laba12_at, user_id) no from p where laba12 is not null),
  m as (select *, row_number() over (order by bep_bulan, bep_court desc, bep_at, user_id) no from p where bep_bulan is not null)
  select (select count(*) from a), jsonb_build_object(
    'jumlah', (select count(*) from a), 'jumlah12', (select count(*) from t), 'jumlah_bep', (select count(*) from m),
    'terkaya', coalesce((select jsonb_agg(jsonb_build_object('no', no, 'nama', nama, 'juragan', juragan, 'level', level, 'laba', laba, 'bulan', bulan, 'court', court, 'cabang', cabang, 'aku', user_id = u) order by no) from a where no <= 20), '[]'::jsonb),
    'tahun', coalesce((select jsonb_agg(jsonb_build_object('no', no, 'nama', nama, 'juragan', juragan, 'level', level, 'laba', laba12, 'aku', user_id = u) order by no) from t where no <= 20), '[]'::jsonb),
    'bep', coalesce((select jsonb_agg(jsonb_build_object('no', no, 'nama', nama, 'juragan', juragan, 'level', level, 'bulan', bep_bulan, 'court', bep_court, 'aku', user_id = u) order by no) from m where no <= 20), '[]'::jsonb),
    'tutup', exists(select 1 from public.juragan_klasemen q where q.user_id = u and not q.ikut),
    'aku', (select jsonb_build_object('nama', q.nama, 'juragan', q.juragan, 'level', q.level, 'laba', q.laba, 'bulan', q.bulan, 'court', q.court, 'cabang', q.cabang, 'laba12', q.laba12, 'bep', q.bep_bulan, 'sembunyi', q.sembunyi,
              'no', (select no from a where a.user_id = u), 'no12', (select no from t where t.user_id = u), 'no_bep', (select no from m where m.user_id = u))
            from public.juragan_klasemen q where q.user_id = u and q.ikut)) into n, hasil;
  if n < 10 then hasil := hasil || jsonb_build_object('terkaya', '[]'::jsonb, 'tahun', '[]'::jsonb, 'bep', '[]'::jsonb); end if;
  hasil := hasil || jsonb_build_object('dekat', (
    select coalesce(jsonb_object_agg(k, public.jp_klasemen_baris(k, no - 4, no + 4)), '{}'::jsonb)
      from (values ('terkaya', (hasil->'aku'->>'no')::integer), ('tahun', (hasil->'aku'->>'no12')::integer), ('bep', (hasil->'aku'->>'no_bep')::integer)) z(k, no) where no > 16));
  return hasil || jsonb_build_object('min', 10, 'buka', n >= 10);
end $$;
