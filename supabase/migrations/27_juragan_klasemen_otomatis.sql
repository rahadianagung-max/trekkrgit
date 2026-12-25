-- ============================================================================
-- 27 · Juragan Padel: Klasemen Juragan jadi otomatis
--
-- Pemain yang sudah masuk dan menyelesaikan bulan pertama langsung tercatat.
-- Pemberitahuannya ada di layar login dan di layar klasemen. Yang tidak mau
-- tampil memilih "Sembunyikan": angkanya dihapus dan pilihannya diingat
-- (ikut = false), jadi simpanan berikutnya tidak mendaftarkannya lagi.
-- ============================================================================

-- salin angka dari simpanan ke klasemen, sekaligus mendaftarkan pemain baru
create or replace function public.jp_klasemen_isi(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.juragan_saves; d jsonb; c integer; k integer; kc integer; b integer; lv integer; l numeric; l12 numeric; maks numeric;
  angka constant text := '^-?[0-9]{1,9}(\.[0-9]+)?([eE]-?[0-9]{1,2})?$';
begin
  select * into s from public.juragan_saves where user_id = p_user;
  if not found then return; end if;
  d := s.data; b := s.month - 1;                                         -- bulan yang sudah selesai
  -- saat pemain memegang cabang, court pusat ada di data.pst
  c := least(greatest(coalesce(case when d->'pst'->>'courts' ~ angka then (d->'pst'->>'courts')::numeric end, s.courts), 0), 6)::integer;
  select count(*), coalesce(sum(least(greatest(case when x->>'n' ~ angka then (x->>'n')::numeric else 0 end, 0), 6)), 0)
    into k, kc from jsonb_array_elements(case when jsonb_typeof(d->'cab') = 'array' then d->'cab' else '[]'::jsonb end) x;
  k := least(k, 12); kc := least(kc, 72);
  if b < 1 then return; end if;                                          -- baru tampil setelah bulan pertama selesai
  insert into public.juragan_klasemen(user_id) values (p_user) on conflict (user_id) do nothing;
  lv := case when d->>'pk' ~ angka then least(greatest((d->>'pk')::numeric, 0), 6)::integer + 1 else 1 end;
  maks := 400 * (c + kc) + 2000;                                         -- juta per bulan, jauh di atas permainan wajar
  if d->>'life' ~ angka then l := round((d->>'life')::numeric, 2); end if;
  if d->>'l12' ~ angka and b >= 12 then l12 := round((d->>'l12')::numeric, 2); end if;
  if b < 1 or l > maks * b or b > 5 + extract(epoch from now() - s.created_at) / 12 then l := null; l12 := null; end if;   -- satu bulan paling cepat belasan detik
  if l12 > maks * 12 then l12 := null; end if;
  update public.juragan_klasemen q set
    nama = public.jp_nama(s.merek), level = greatest(q.level, lv), updated_at = now(),
    bulan  = case when l is not null and (q.laba is null or l > q.laba) then b else q.bulan end,
    court  = case when l is not null and (q.laba is null or l > q.laba) then c else q.court end,
    cabang = case when l is not null and (q.laba is null or l > q.laba) then k else q.cabang end,
    laba_at = case when l is not null and (q.laba is null or l > q.laba) then now() else q.laba_at end,
    laba   = greatest(q.laba, l),
    laba12_at = case when l12 is not null and (q.laba12 is null or l12 > q.laba12) then now() else q.laba12_at end,
    laba12 = greatest(q.laba12, l12)
  where q.user_id = p_user and q.ikut;
end $$;

-- 'tutup' = pemanggil memilih tersembunyi
create or replace function public.jp_klasemen() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid(); n integer; hasil jsonb;
begin
  if u is null then raise exception 'Belum masuk'; end if;
  with p as (select * from public.juragan_klasemen where ikut and not sembunyi),
  a as (select *, row_number() over (order by laba desc, laba_at, user_id) no from p where laba is not null),
  t as (select *, row_number() over (order by laba12 desc, laba12_at, user_id) no from p where laba12 is not null)
  select (select count(*) from a), jsonb_build_object(
    'jumlah', (select count(*) from a), 'jumlah12', (select count(*) from t),
    'terkaya', coalesce((select jsonb_agg(jsonb_build_object('no', no, 'nama', nama, 'level', level, 'laba', laba, 'bulan', bulan, 'court', court, 'cabang', cabang, 'aku', user_id = u) order by no) from a where no <= 20), '[]'::jsonb),
    'tahun', coalesce((select jsonb_agg(jsonb_build_object('no', no, 'nama', nama, 'level', level, 'laba', laba12, 'aku', user_id = u) order by no) from t where no <= 20), '[]'::jsonb),
    'tutup', exists(select 1 from public.juragan_klasemen q where q.user_id = u and not q.ikut),
    'aku', (select jsonb_build_object('nama', q.nama, 'level', q.level, 'laba', q.laba, 'bulan', q.bulan, 'court', q.court, 'cabang', q.cabang, 'laba12', q.laba12, 'sembunyi', q.sembunyi,
              'no', (select no from a where a.user_id = u), 'no12', (select no from t where t.user_id = u))
            from public.juragan_klasemen q where q.user_id = u and q.ikut)) into n, hasil;
  if n < 10 then hasil := hasil || jsonb_build_object('terkaya', '[]'::jsonb, 'tahun', '[]'::jsonb); end if;
  return hasil || jsonb_build_object('min', 10, 'buka', n >= 10);
end $$;

create or replace function public.jp_ikut(p_ikut boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'Belum masuk'; end if;
  if p_ikut then
    if not exists (select 1 from public.juragan_saves where user_id = u) then raise exception 'Belum ada simpanan'; end if;
    insert into public.juragan_klasemen(user_id) values (u) on conflict (user_id) do update set ikut = true;
    perform public.jp_klasemen_isi(u);
  else
    insert into public.juragan_klasemen(user_id, ikut) values (u, false)
      on conflict (user_id) do update set ikut = false, nama = '', laba = null, laba12 = null, laba_at = null, laba12_at = null, bulan = 0, court = 0, cabang = 0, level = 1;
  end if;
  return public.jp_klasemen();
end $$;

comment on table public.juragan_klasemen is 'Juragan Padel: klasemen seru-seruan, otomatis untuk pemain yang masuk; ikut = false kalau pemain memilih tersembunyi. Angka dari browser, jangan untuk hadiah.';

-- pemain yang sudah punya simpanan
select public.jp_klasemen_isi(user_id) from public.juragan_saves;
