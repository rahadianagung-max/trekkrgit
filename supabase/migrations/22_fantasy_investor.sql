-- Fantasy Investor Film (Slate Challenge) · fase 1
-- Dana virtual per musim, wajib slate. Semua angka film (budget, pra-jual, syarat)
-- adalah estimasi admin untuk simulasi. Hasil dihitung dari penonton nyata (Cinepoint).
-- Admin = tabel pm_admins (sama dengan admin Prediksi).

create table if not exists public.fi_seasons (
  id            bigint generated always as identity primary key,
  slug          text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,40}$'),
  name          text not null check (length(name) between 3 and 80),
  starts_on     date not null,
  ends_on       date not null,
  lock_at       timestamptz not null,
  fund          numeric not null default 10   check (fund > 0),          -- Rp miliar
  min_films     int     not null default 4    check (min_films between 1 and 20),
  max_share     numeric not null default 0.30 check (max_share > 0 and max_share <= 1),
  max_of_budget numeric not null default 0.50 check (max_of_budget > 0 and max_of_budget <= 1),
  npa           numeric not null default 14450 check (npa > 0),          -- Rp bersih per penonton
  presale_real  numeric not null default 0.90  check (presale_real between 0 and 1.5),
  status        text not null default 'draft' check (status in ('draft','open','scored')),
  note          text,
  scored_at     timestamptz,
  created_at    timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create table if not exists public.fi_films (
  id           bigint generated always as identity primary key,
  season_id    bigint not null references public.fi_seasons(id) on delete cascade,
  title        text not null check (length(title) between 1 and 120),
  ph           text,
  genre        text not null check (genre in ('Horor','Drama','Komedi','Laga','Animasi')),
  ip           text not null check (ip in ('Orisinal','Sekuel/franchise','Novel/komik','Viral/kisah nyata','Remake')),
  release_date date not null,
  budget       numeric not null check (budget > 0),        -- Rp miliar
  pre_ott      numeric not null default 0 check (pre_ott >= 0),
  pre_tv       numeric not null default 0 check (pre_tv >= 0),
  pre_sp       numeric not null default 0 check (pre_sp >= 0),
  bep          numeric not null default 100 check (bep between 50 and 300),  -- % modal sebelum laba dibagi
  share        numeric not null default 60  check (share between 0 and 100), -- % porsi investor sesudah BEP
  cine_title   text,                                       -- judul di Cinepoint untuk pencocokan
  actual_adm   bigint check (actual_adm >= 0),
  actual_note  text,
  created_at   timestamptz not null default now()
);
create index if not exists fi_films_season on public.fi_films(season_id);

create table if not exists public.fi_slates (
  user_id    uuid not null references auth.users(id) on delete cascade,
  season_id  bigint not null references public.fi_seasons(id) on delete cascade,
  handle     text not null,
  allocs     jsonb not null,           -- {"<film_id>": Rp miliar}
  n_films    int not null,
  saved_at   timestamptz not null default now(),
  moic       numeric,
  idx_moic   numeric,
  diff       numeric,
  risk_score numeric,
  rank       int,
  primary key (user_id, season_id)
);

alter table public.fi_seasons enable row level security;
alter table public.fi_films   enable row level security;
alter table public.fi_slates  enable row level security;

drop policy if exists fi_seasons_read on public.fi_seasons;
create policy fi_seasons_read on public.fi_seasons for select to anon, authenticated using (true);
drop policy if exists fi_films_read on public.fi_films;
create policy fi_films_read on public.fi_films for select to anon, authenticated using (true);
drop policy if exists fi_slates_own on public.fi_slates;
create policy fi_slates_own on public.fi_slates for select to authenticated using (user_id = auth.uid());

revoke insert, update, delete on public.fi_seasons, public.fi_films, public.fi_slates from anon, authenticated;

-- MOIC per Rp 1 M investasi di satu film (waterfall sederhana)
create or replace function public.fi_film_moic(f public.fi_films, s public.fi_seasons)
returns numeric language sql immutable set search_path = public as $$
  select case
    when f.actual_adm is null then null
    else (
      with r as (
        select ((f.actual_adm * s.npa / 1e9) + (f.pre_ott + f.pre_tv + f.pre_sp) * s.presale_real) / f.budget as per1,
               f.bep / 100.0 as cap
      )
      select case when per1 <= cap then per1 else cap + (per1 - cap) * f.share / 100.0 end from r
    ) end
$$;

create or replace function public.fi_is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.pm_is_admin()
$$;

-- Simpan / ubah slate (sebelum lock_at)
create or replace function public.fi_save_slate(p_season bigint, p_allocs jsonb, p_handle text default null)
returns public.fi_slates language plpgsql security definer set search_path = public as $$
declare
  u uuid := public.pm_require_user();
  s public.fi_seasons;
  k text; v numeric; f public.fi_films;
  tot numeric := 0; n int := 0;
  clean jsonb := '{}'::jsonb;
  h text;
  out public.fi_slates;
begin
  select * into s from public.fi_seasons where id = p_season;
  if not found then raise exception 'Musim tidak ditemukan.'; end if;
  if s.status <> 'open' then raise exception 'Musim ini belum dibuka atau sudah selesai.'; end if;
  if now() >= s.lock_at then raise exception 'Slate sudah dikunci untuk musim ini.'; end if;
  if jsonb_typeof(p_allocs) <> 'object' then raise exception 'Format alokasi salah.'; end if;

  for k, v in select key, (value #>> '{}')::numeric from jsonb_each(p_allocs) loop
    if v is null or v = 0 then continue; end if;
    if v < 0 then raise exception 'Alokasi tidak boleh negatif.'; end if;
    if (v * 2) <> round(v * 2) then raise exception 'Alokasi harus kelipatan Rp 0,5 M.'; end if;
    select * into f from public.fi_films where id = k::bigint and season_id = s.id;
    if not found then raise exception 'Film % bukan bagian musim ini.', k; end if;
    if v > s.max_share * s.fund + 1e-9 then
      raise exception '% melebihi batas % persen dana.', f.title, round(s.max_share * 100); end if;
    if v > s.max_of_budget * f.budget + 1e-9 then
      raise exception '% melebihi % persen budget film.', f.title, round(s.max_of_budget * 100); end if;
    tot := tot + v; n := n + 1;
    clean := clean || jsonb_build_object(k, v);
  end loop;

  if abs(tot - s.fund) > 1e-9 then raise exception 'Seluruh dana Rp % M harus terpakai (sekarang Rp % M).', s.fund, tot; end if;
  if n < s.min_films then raise exception 'Minimal % film dalam slate.', s.min_films; end if;

  h := nullif(btrim(regexp_replace(coalesce(p_handle, ''), '[^A-Za-z0-9_.\- ]', '', 'g')), '');
  if h is not null and length(h) > 24 then h := left(h, 24); end if;
  if h is null or length(h) < 2 then
    select handle into h from public.fi_slates where user_id = u and season_id = s.id;
    h := coalesce(h, 'Investor-' || upper(left(md5(u::text), 4)));
  end if;

  insert into public.fi_slates(user_id, season_id, handle, allocs, n_films, saved_at)
  values (u, s.id, h, clean, n, now())
  on conflict (user_id, season_id) do update
    set handle = excluded.handle, allocs = excluded.allocs, n_films = excluded.n_films, saved_at = now()
  returning * into out;
  return out;
end $$;

-- Peringkat (hanya setelah dinilai) + jumlah peserta
create or replace function public.fi_leaderboard(p_season bigint)
returns table(rank int, handle text, n_films int, moic numeric, idx_moic numeric, diff numeric, risk_score numeric, is_me boolean)
language sql stable security definer set search_path = public as $$
  select sl.rank, sl.handle, sl.n_films, sl.moic, sl.idx_moic, sl.diff, sl.risk_score, sl.user_id = auth.uid()
  from public.fi_slates sl join public.fi_seasons s on s.id = sl.season_id
  where sl.season_id = p_season and s.status = 'scored'
  order by sl.rank nulls last, sl.handle
  limit 500
$$;

-- Minat kolektif per film: hanya terlihat setelah slate dikunci (mencegah ikut-ikutan)
create or replace function public.fi_crowd(p_season bigint)
returns table(players int, film_id bigint, investors int, total numeric)
language sql stable security definer set search_path = public as $$
  with s as (select * from public.fi_seasons where id = p_season),
       p as (select count(*)::int c from public.fi_slates where season_id = p_season)
  select (select c from p), f.id,
         case when now() >= (select lock_at from s) then count(sl.user_id)::int end,
         case when now() >= (select lock_at from s) then coalesce(sum((sl.allocs ->> f.id::text)::numeric), 0) end
  from public.fi_films f
  left join public.fi_slates sl on sl.season_id = f.season_id and sl.allocs ? f.id::text
  where f.season_id = p_season
  group by f.id
$$;

-- ===== Admin =====
create or replace function public.fi_admin_season(
  p_id bigint, p_slug text, p_name text, p_starts_on date, p_ends_on date, p_lock_at timestamptz,
  p_status text default 'draft', p_note text default null)
returns public.fi_seasons language plpgsql security definer set search_path = public as $$
declare s public.fi_seasons;
begin
  perform public.pm_require_admin();
  if p_status not in ('draft','open') then raise exception 'Status hanya draft atau open (penilaian lewat fi_admin_score).'; end if;
  if p_id is null then
    insert into public.fi_seasons(slug, name, starts_on, ends_on, lock_at, status, note)
    values (p_slug, p_name, p_starts_on, p_ends_on, p_lock_at, p_status, p_note) returning * into s;
  else
    update public.fi_seasons set slug = p_slug, name = p_name, starts_on = p_starts_on, ends_on = p_ends_on,
      lock_at = p_lock_at, status = p_status, note = p_note
    where id = p_id and status <> 'scored' returning * into s;
    if not found then raise exception 'Musim tidak ada atau sudah dinilai.'; end if;
  end if;
  return s;
end $$;

create or replace function public.fi_admin_film(
  p_id bigint, p_season bigint, p_title text, p_ph text, p_genre text, p_ip text, p_release date,
  p_budget numeric, p_pre_ott numeric, p_pre_tv numeric, p_pre_sp numeric, p_bep numeric, p_share numeric,
  p_cine_title text default null)
returns public.fi_films language plpgsql security definer set search_path = public as $$
declare s public.fi_seasons; f public.fi_films;
begin
  perform public.pm_require_admin();
  select * into s from public.fi_seasons where id = p_season;
  if not found then raise exception 'Musim tidak ditemukan.'; end if;
  if s.status = 'scored' then raise exception 'Musim sudah dinilai.'; end if;
  if now() >= s.lock_at and s.status = 'open' then
    raise exception 'Slate sudah dikunci; estimasi film tidak boleh diubah lagi (adil bagi pemain).'; end if;
  if p_id is null then
    insert into public.fi_films(season_id, title, ph, genre, ip, release_date, budget, pre_ott, pre_tv, pre_sp, bep, share, cine_title)
    values (p_season, p_title, p_ph, p_genre, p_ip, p_release, p_budget, coalesce(p_pre_ott,0), coalesce(p_pre_tv,0),
            coalesce(p_pre_sp,0), coalesce(p_bep,100), coalesce(p_share,60), nullif(btrim(p_cine_title),''))
    returning * into f;
  else
    update public.fi_films set title = p_title, ph = p_ph, genre = p_genre, ip = p_ip, release_date = p_release,
      budget = p_budget, pre_ott = coalesce(p_pre_ott,0), pre_tv = coalesce(p_pre_tv,0), pre_sp = coalesce(p_pre_sp,0),
      bep = coalesce(p_bep,100), share = coalesce(p_share,60), cine_title = nullif(btrim(p_cine_title),'')
    where id = p_id and season_id = p_season returning * into f;
    if not found then raise exception 'Film tidak ditemukan.'; end if;
  end if;
  return f;
end $$;

create or replace function public.fi_admin_film_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare s public.fi_seasons;
begin
  perform public.pm_require_admin();
  select se.* into s from public.fi_seasons se join public.fi_films f on f.season_id = se.id where f.id = p_id;
  if not found then raise exception 'Film tidak ditemukan.'; end if;
  if s.status <> 'draft' then raise exception 'Film hanya bisa dihapus saat musim masih draft.'; end if;
  delete from public.fi_films where id = p_id;
end $$;

create or replace function public.fi_admin_actual(p_id bigint, p_adm bigint, p_note text default null)
returns public.fi_films language plpgsql security definer set search_path = public as $$
declare f public.fi_films;
begin
  perform public.pm_require_admin();
  update public.fi_films set actual_adm = p_adm, actual_note = p_note
  where id = p_id and season_id in (select id from public.fi_seasons where status <> 'scored')
  returning * into f;
  if not found then raise exception 'Film tidak ada atau musim sudah dinilai.'; end if;
  return f;
end $$;

-- Nilai semua slate: MOIC slate, MOIC indeks (dana rata ke semua film musim), selisih, skor per risiko
create or replace function public.fi_admin_score(p_season bigint)
returns int language plpgsql security definer set search_path = public as $$
declare s public.fi_seasons; idx numeric; missing int; n int;
begin
  perform public.pm_require_admin();
  select * into s from public.fi_seasons where id = p_season for update;
  if not found or s.status <> 'open' then raise exception 'Musim harus berstatus open.'; end if;
  if now() < s.lock_at then raise exception 'Slate belum dikunci.'; end if;
  select count(*) into missing from public.fi_films where season_id = s.id and actual_adm is null;
  if missing > 0 then raise exception '% film belum punya penonton aktual.', missing; end if;

  select avg(public.fi_film_moic(f, s)) into idx from public.fi_films f where f.season_id = s.id;

  with per as (
    select sl.user_id, (a.value #>> '{}')::numeric w, public.fi_film_moic(f, s) m
    from public.fi_slates sl
    cross join lateral jsonb_each(sl.allocs) a
    join public.fi_films f on f.id = a.key::bigint
    where sl.season_id = s.id
  ), agg as (
    select user_id, sum(w * m) / sum(w) moic, coalesce(stddev_pop(m), 0) sd from per group by user_id
  )
  update public.fi_slates sl
     set moic = round(agg.moic, 4), idx_moic = round(idx, 4), diff = round(agg.moic - idx, 4),
         risk_score = round((agg.moic - idx) / greatest(agg.sd, 0.10), 4)
    from agg where sl.user_id = agg.user_id and sl.season_id = s.id;

  with r as (
    select user_id, rank() over (order by risk_score desc, diff desc) rk
    from public.fi_slates where season_id = s.id
  )
  update public.fi_slates sl set rank = r.rk from r where sl.user_id = r.user_id and sl.season_id = s.id;

  get diagnostics n = row_count;
  update public.fi_seasons set status = 'scored', scored_at = now() where id = s.id;
  return n;
end $$;

revoke execute on function public.fi_film_moic(public.fi_films, public.fi_seasons) from public, anon, authenticated;
revoke execute on function public.fi_admin_season(bigint,text,text,date,date,timestamptz,text,text) from public, anon;
revoke execute on function public.fi_admin_film(bigint,bigint,text,text,text,text,date,numeric,numeric,numeric,numeric,numeric,numeric,text) from public, anon;
revoke execute on function public.fi_admin_film_delete(bigint) from public, anon;
revoke execute on function public.fi_admin_actual(bigint,bigint,text) from public, anon;
revoke execute on function public.fi_admin_score(bigint) from public, anon;
revoke execute on function public.fi_save_slate(bigint,jsonb,text) from public, anon;
revoke execute on function public.fi_is_admin() from public, anon;
grant execute on function public.fi_admin_season(bigint,text,text,date,date,timestamptz,text,text) to authenticated;
grant execute on function public.fi_admin_film(bigint,bigint,text,text,text,text,date,numeric,numeric,numeric,numeric,numeric,numeric,text) to authenticated;
grant execute on function public.fi_admin_film_delete(bigint) to authenticated;
grant execute on function public.fi_admin_actual(bigint,bigint,text) to authenticated;
grant execute on function public.fi_admin_score(bigint) to authenticated;
grant execute on function public.fi_save_slate(bigint,jsonb,text) to authenticated;
grant execute on function public.fi_is_admin() to authenticated;
grant execute on function public.fi_leaderboard(bigint) to anon, authenticated;
grant execute on function public.fi_crowd(bigint) to anon, authenticated;

-- 22b: catatan admin per film untuk pemain (boleh diubah sampai musim dinilai)
alter table public.fi_films add column if not exists note text check (note is null or length(note) <= 600);

create or replace function public.fi_admin_film_note(p_id bigint, p_note text)
returns public.fi_films language plpgsql security definer set search_path = public as $$
declare f public.fi_films;
begin
  perform public.pm_require_admin();
  update public.fi_films set note = nullif(btrim(p_note), '')
  where id = p_id and season_id in (select id from public.fi_seasons where status <> 'scored')
  returning * into f;
  if not found then raise exception 'Film tidak ada atau musim sudah dinilai.'; end if;
  return f;
end $$;
revoke execute on function public.fi_admin_film_note(bigint, text) from public, anon;
grant execute on function public.fi_admin_film_note(bigint, text) to authenticated;
