-- ============================================================================
-- 28 · Juragan Padel: papan "Tercepat balik modal" di Klasemen Juragan
--
-- bep_bulan = bulan tercepat modal bangun lapangan pusat kembali (rekor, tidak
-- hilang saat main dari nol). Seri dimenangkan court terbanyak, lalu yang lebih
-- dulu. Hanya balapan yang tercatat dari permainan (bepNo >= 1) yang masuk.
-- Fungsi yang sudah ada diganti isinya; nama, argumen, dan izinnya tetap.
-- ============================================================================

alter table public.juragan_klasemen
  add column if not exists bep_bulan integer,
  add column if not exists bep_court integer not null default 0,
  add column if not exists bep_at timestamptz;

-- salin angka dari simpanan ke klasemen, sekaligus mendaftarkan pemain baru
create or replace function public.jp_klasemen_isi(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.juragan_saves; d jsonb; c integer; k integer; kc integer; b integer; lv integer; l numeric; l12 numeric; maks numeric; bb integer; bg numeric; bn numeric;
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
  -- balik modal: bepNo 0 berarti modalnya kembali sebelum balapan ini dicatat, tidak ikut papan
  if d->>'bepM' ~ angka and d->>'bepNo' ~ angka and d->>'bangun' ~ angka then
    bn := (d->>'bepM')::numeric; bg := (d->>'bangun')::numeric;
    if (d->>'bepNo')::numeric >= 1 and bn between 1 and b and bg >= 300 and bg <= 400 * greatest(c, 1) * bn then bb := bn::integer; end if;
  end if;
  if b < 1 or l > maks * b or b > 5 + extract(epoch from now() - s.created_at) / 12 then l := null; l12 := null; bb := null; end if;   -- satu bulan paling cepat belasan detik
  if l12 > maks * 12 then l12 := null; end if;
  update public.juragan_klasemen q set
    nama = public.jp_nama(s.merek), level = greatest(q.level, lv), updated_at = now(),
    bulan  = case when l is not null and (q.laba is null or l > q.laba) then b else q.bulan end,
    court  = case when l is not null and (q.laba is null or l > q.laba) then c else q.court end,
    cabang = case when l is not null and (q.laba is null or l > q.laba) then k else q.cabang end,
    laba_at = case when l is not null and (q.laba is null or l > q.laba) then now() else q.laba_at end,
    laba   = greatest(q.laba, l),
    laba12_at = case when l12 is not null and (q.laba12 is null or l12 > q.laba12) then now() else q.laba12_at end,
    laba12 = greatest(q.laba12, l12),
    -- bulan sama: court lebih banyak lebih berat, jadi menang
    bep_at    = case when bb is not null and (q.bep_bulan is null or bb < q.bep_bulan or (bb = q.bep_bulan and c > q.bep_court)) then now() else q.bep_at end,
    bep_court = case when bb is not null and (q.bep_bulan is null or bb < q.bep_bulan or (bb = q.bep_bulan and c > q.bep_court)) then c else q.bep_court end,
    bep_bulan = least(q.bep_bulan, bb)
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
  t as (select *, row_number() over (order by laba12 desc, laba12_at, user_id) no from p where laba12 is not null),
  m as (select *, row_number() over (order by bep_bulan, bep_court desc, bep_at, user_id) no from p where bep_bulan is not null)
  select (select count(*) from a), jsonb_build_object(
    'jumlah', (select count(*) from a), 'jumlah12', (select count(*) from t), 'jumlah_bep', (select count(*) from m),
    'terkaya', coalesce((select jsonb_agg(jsonb_build_object('no', no, 'nama', nama, 'level', level, 'laba', laba, 'bulan', bulan, 'court', court, 'cabang', cabang, 'aku', user_id = u) order by no) from a where no <= 20), '[]'::jsonb),
    'tahun', coalesce((select jsonb_agg(jsonb_build_object('no', no, 'nama', nama, 'level', level, 'laba', laba12, 'aku', user_id = u) order by no) from t where no <= 20), '[]'::jsonb),
    'bep', coalesce((select jsonb_agg(jsonb_build_object('no', no, 'nama', nama, 'level', level, 'bulan', bep_bulan, 'court', bep_court, 'aku', user_id = u) order by no) from m where no <= 20), '[]'::jsonb),
    'tutup', exists(select 1 from public.juragan_klasemen q where q.user_id = u and not q.ikut),
    'aku', (select jsonb_build_object('nama', q.nama, 'level', q.level, 'laba', q.laba, 'bulan', q.bulan, 'court', q.court, 'cabang', q.cabang, 'laba12', q.laba12, 'bep', q.bep_bulan, 'sembunyi', q.sembunyi,
              'no', (select no from a where a.user_id = u), 'no12', (select no from t where t.user_id = u), 'no_bep', (select no from m where m.user_id = u))
            from public.juragan_klasemen q where q.user_id = u and q.ikut)) into n, hasil;
  if n < 10 then hasil := hasil || jsonb_build_object('terkaya', '[]'::jsonb, 'tahun', '[]'::jsonb, 'bep', '[]'::jsonb); end if;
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
      on conflict (user_id) do update set ikut = false, nama = '', laba = null, laba12 = null, laba_at = null, laba12_at = null, bep_bulan = null, bep_court = 0, bep_at = null, bulan = 0, court = 0, cabang = 0, level = 1;
  end if;
  return public.jp_klasemen();
end $$;
