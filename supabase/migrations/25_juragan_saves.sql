-- ============================================================================
-- 25 · Juragan Padel (juragan.trekkr.online): progres permainan per akun Trekkr
--
-- Pemain masuk dengan akun Trekkr yang sama (auth.users). Satu akun satu simpanan.
-- Mandiri: tidak menyentuh tabel Trekkr lain dan tidak membuat baris di players,
-- jadi ranking padel tidak terpengaruh.
--
-- Tulis hanya lewat jp_save. "rev" naik tiap simpan. Kalau perangkat LAIN sudah
-- menyimpan lebih baru, jp_save menolak (ok:false) dan pemain yang memilih.
-- Isi data dibuat di browser, jadi jangan dipakai untuk hadiah atau peringkat resmi.
-- ============================================================================

create table if not exists public.juragan_saves (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  data       jsonb not null,
  rev        integer not null default 1,
  dev        text not null,                       -- perangkat yang terakhir menyimpan
  month      integer not null default 0,          -- ringkasan dari data, untuk statistik
  courts     integer not null default 0,
  merek      text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.juragan_saves is 'Juragan Padel: satu simpanan per akun. Tulis hanya lewat jp_save. Data dari browser, tidak antiperubahan.';

alter table public.juragan_saves enable row level security;
revoke all on public.juragan_saves from anon, authenticated;
grant select on public.juragan_saves to authenticated;
drop policy if exists juragan_saves_own on public.juragan_saves;
create policy juragan_saves_own on public.juragan_saves for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.jp_load() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid(); s public.juragan_saves;
begin
  if u is null then raise exception 'Belum masuk'; end if;
  select * into s from public.juragan_saves where user_id = u;
  if not found then return null; end if;
  return jsonb_build_object('data', s.data, 'rev', s.rev, 'dev', s.dev, 'at', s.updated_at);
end $$;

create or replace function public.jp_save(p_data jsonb, p_rev integer, p_dev text, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid(); s public.juragan_saves; r integer;
  m integer; c integer; n text;
begin
  if u is null then raise exception 'Belum masuk'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or jsonb_typeof(p_data->'month') is distinct from 'number'
     or p_dev is null or p_dev !~ '^[a-z0-9]{8,40}$' then raise exception 'Data simpanan tidak sah'; end if;
  if octet_length(p_data::text) > 200000 then raise exception 'Data simpanan terlalu besar'; end if;
  m := least(greatest((p_data->>'month')::numeric, 0), 100000)::integer;
  c := case when jsonb_typeof(p_data->'courts') = 'number' then least(greatest((p_data->>'courts')::numeric, 0), 1000)::integer else 0 end;
  n := left(coalesce(p_data->>'merek', ''), 60);

  insert into public.juragan_saves(user_id, data, dev, month, courts, merek) values (u, p_data, p_dev, m, c, n)
    on conflict (user_id) do nothing returning rev into r;
  if found then return jsonb_build_object('ok', true, 'rev', r); end if;

  select * into s from public.juragan_saves where user_id = u for update;
  if not p_force and s.dev <> p_dev and s.rev is distinct from p_rev then
    return jsonb_build_object('ok', false, 'rev', s.rev, 'month', s.month, 'merek', s.merek, 'at', s.updated_at);
  end if;
  update public.juragan_saves set data = p_data, rev = s.rev + 1, dev = p_dev, month = m, courts = c, merek = n, updated_at = now()
    where user_id = u returning rev into r;
  return jsonb_build_object('ok', true, 'rev', r);
end $$;

revoke all on function public.jp_load(), public.jp_save(jsonb, integer, text, boolean) from public, anon;
grant execute on function public.jp_load(), public.jp_save(jsonb, integer, text, boolean) to authenticated;
