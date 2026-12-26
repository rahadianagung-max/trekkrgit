-- ============================================================================
-- 29 · Juragan Padel: nama juragan (nama pemain) di Klasemen Juragan
--
-- Diketik sendiri oleh pemain setelah login pertama, wajib, boleh julukan.
-- TIDAK diambil dari akun Google atau Trekkr. Melekat di akun: tidak berubah
-- saat main dari nol. Kosong (null) = pemain lama yang belum mengisi.
-- Yang menyembunyikan lapangannya juga tidak memperlihatkan nama ini.
-- ============================================================================

alter table public.juragan_klasemen add column if not exists juragan text;

-- p_nama null = baca saja. Jawaban: {ok, nama} atau {ok:false, alasan: bentuk | tolak}
create or replace function public.jp_juragan(p_nama text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); t text;
begin
  if u is null then raise exception 'Belum masuk'; end if;
  if p_nama is null then
    return jsonb_build_object('ok', true, 'nama', (select juragan from public.juragan_klasemen where user_id = u));
  end if;
  t := btrim(regexp_replace(left(p_nama, 60), '[[:space:]]+', ' ', 'g'));
  t := regexp_replace(t, '^juragan ', '', 'i');                          -- layar sudah menulis "Juragan" di depannya
  if length(t) not between 3 and 20 or t !~ '^[A-Za-z0-9À-ɏ .''-]+$' or t !~ '[A-Za-zÀ-ɏ]{2}' then
    return jsonb_build_object('ok', false, 'alasan', 'bentuk');
  end if;
  if public.jp_nama(t) = 'Lapangan Rahasia' or t ~* '(admin|trekkr|turnamenpadel)' then
    return jsonb_build_object('ok', false, 'alasan', 'tolak');
  end if;
  insert into public.juragan_klasemen(user_id, juragan) values (u, t)
    on conflict (user_id) do update set juragan = excluded.juragan, updated_at = now();
  return jsonb_build_object('ok', true, 'nama', t);
end $$;

revoke all on function public.jp_juragan(text) from public, anon, authenticated;
grant execute on function public.jp_juragan(text) to authenticated;

-- 'tutup' = pemanggil memilih tersembunyi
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
  return hasil || jsonb_build_object('min', 10, 'buka', n >= 10);
end $$;
