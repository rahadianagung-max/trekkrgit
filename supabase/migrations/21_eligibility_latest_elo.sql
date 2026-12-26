-- 21 — eligibility_match: ambil ELO terbaru berdasarkan urutan baris (id),
-- bukan timestamp.
--
-- Masalah: import dan turnamen menulis banyak baris ELO_Log untuk pemain yang
-- sama dengan timestamp yang PERSIS sama (satu tsNow per batch). `distinct on
-- ... order by timestamp desc` lalu memilih baris acak di antara yang seri,
-- sehingga cek eligibility membaca ELO lama untuk ±1.587 dari 2.979 pemain
-- (Des 2026). Engine ELO (api/sheet.js) selalu memakai baris terakhir menurut
-- urutan id ("latest row wins"); fungsi ini sekarang mengikutinya.
--
-- Hanya cara MEMBACA ELO yang berubah. Kolom keluaran, nama, dan tipe fungsi
-- tetap sama (kontrak RPC tidak berubah). Sekalian: search_path dikunci ke
-- public (advisor Supabase "function_search_path_mutable"); pg_trgm ada di
-- public, jadi similarity() tetap ditemukan.

create or replace function public.eligibility_match(p_names text[])
 returns table(input text, trekkr_name text, sim real, elo integer, wins integer, losses integer, sessions integer, winner_at text, tournaments text, calibration text)
 language sql
 stable
 set search_path to 'public'
as $function$
  with inp as (select unnest(p_names) as input),
  norm as (select input, lower(regexp_replace(trim(input),'\s+',' ','g')) as n from inp),
  elo as (
    select distinct on (lower(regexp_replace(trim(player),'\s+',' ','g')))
      lower(regexp_replace(trim(player),'\s+',' ','g')) as n, round(new_elo::numeric)::int as elo
    from elo_log order by 1, id desc
  ),
  tot as (
    select lower(regexp_replace(trim(player),'\s+',' ','g')) as n,
      sum(wins::numeric)::int as w, sum(losses::numeric)::int as l,
      count(*) filter (where session_id <> 'INITIAL') as s
    from elo_log group by 1
  )
  select nm.input, m.name, m.s,
    e.elo, t.w, t.l, t.s,
    m.winner_at, m.tournaments, cf.reason
  from norm nm
  cross join lateral (
    select p.name,
      nullif(p.winner_at,'') as winner_at,
      case when p.tournaments is not null and p.tournaments not in ('','[]') then left(p.tournaments,200) end as tournaments,
      similarity(lower(regexp_replace(trim(p.name),'\s+',' ','g')), nm.n) as s
    from players p
    order by s desc
    limit 1
  ) m
  left join elo e on e.n = lower(regexp_replace(trim(m.name),'\s+',' ','g'))
  left join tot t on t.n = lower(regexp_replace(trim(m.name),'\s+',' ','g'))
  left join lateral (
    select reason from calibration_flags c
    where lower(regexp_replace(trim(c.player),'\s+',' ','g')) = lower(regexp_replace(trim(m.name),'\s+',' ','g'))
    order by created_at desc limit 1
  ) cf on true;
$function$;
