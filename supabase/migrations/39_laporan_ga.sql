-- ============================================================================
-- 39 · Laporan: angka Google Analytics lima web (Juragan, Trekkr, Academy, TurnamenPadel, Banta)
--
-- select lap_tarik() → tiket laporan_tarik → pg_net membangunkan Edge Function laporan-ga
-- (supabase/functions/laporan-ga) → Google Analytics Data API → hasilnya ke laporan_ga.
-- Kunci akun robot Google hanya ada di secret Edge Function (GA_AKUN_ROBOT), tidak di database atau di repo.
-- Tiket sekali pakai: memanggil Edge Function dari luar tanpa tiket tidak menarik apa pun.
-- Isinya hanya jumlah per web, sumber, dan peristiwa. Tidak ada nama, email, atau id pengunjung.
-- Tidak mengubah tabel atau fungsi yang sudah ada; hanya menambah. Butuh pg_net.
-- ============================================================================
create table if not exists public.laporan_conf (
  one      boolean primary key default true check (one),
  url      text not null,
  anon     text not null,                    -- kunci anon publik, syarat memanggil Edge Function
  properti jsonb not null default '{}'::jsonb -- {"utama": "123456789", "turnamen": "987654321"}: nomor properti GA
);
insert into public.laporan_conf(url, anon)
  select replace(url, 'juragan-kabar', 'laporan-ga'), anon from public.juragan_kabar_conf on conflict do nothing;

create table if not exists public.laporan_tarik (
  id      uuid primary key default gen_random_uuid(),
  dari    date not null,
  sampai  date not null,
  dibuat  timestamptz not null default now(),
  dipakai timestamptz,
  selesai timestamptz,
  catatan text,                              -- galat singkat dari Google, kalau ada
  check (sampai >= dari and sampai - dari <= 400)
);

create table if not exists public.laporan_ga (  -- tarikan terakhir untuk tiap laporan dan rentang tanggal
  properti text not null,
  nama     text not null,
  dari     date not null,
  sampai   date not null,
  baris    jsonb not null,
  diambil  timestamptz not null default now(),
  primary key (properti, nama, dari, sampai)
);

alter table public.laporan_conf  enable row level security;
alter table public.laporan_tarik enable row level security;
alter table public.laporan_ga    enable row level security;
revoke all on public.laporan_conf, public.laporan_tarik, public.laporan_ga from anon, authenticated;

create or replace function public.lap_tarik(p_dari date, p_sampai date) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v uuid; c public.laporan_conf;
begin
  select * into c from public.laporan_conf;
  if c.properti = '{}'::jsonb then raise exception 'nomor properti GA belum diisi'; end if;
  delete from public.laporan_tarik where dibuat < now() - interval '30 days';
  insert into public.laporan_tarik(dari, sampai) values (p_dari, p_sampai) returning id into v;
  perform net.http_post(url := c.url, body := jsonb_build_object('id', v), timeout_milliseconds := 5000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || c.anon, 'apikey', c.anon));
  return v;
end $$;

-- dipanggil Edge Function: menukar tiket dengan daftar tugas, sekali saja dan paling lama 10 menit setelah dibuat
create or replace function public.lap_tiket(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t public.laporan_tarik;
begin
  update public.laporan_tarik set dipakai = now()
    where id = p_id and dipakai is null and dibuat > now() - interval '10 minutes' returning * into t;
  if t.id is null then return null; end if;
  return jsonb_build_object('dari', t.dari, 'sampai', t.sampai, 'properti', (select properti from public.laporan_conf));
end $$;

create or replace function public.lap_simpan(p_id uuid, p_hasil jsonb, p_catatan text) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare t public.laporan_tarik; n integer;
begin
  update public.laporan_tarik set selesai = now(), catatan = nullif(left(p_catatan, 2000), '')
    where id = p_id and dipakai is not null and selesai is null returning * into t;
  if t.id is null then return 0; end if;
  insert into public.laporan_ga(properti, nama, dari, sampai, baris)
    select x->>'properti', x->>'nama', t.dari, t.sampai, x->'baris' from jsonb_array_elements(coalesce(p_hasil, '[]'::jsonb)) x
    on conflict (properti, nama, dari, sampai) do update set baris = excluded.baris, diambil = now();
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.lap_tarik(date, date), public.lap_tiket(uuid), public.lap_simpan(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.lap_tiket(uuid), public.lap_simpan(uuid, jsonb, text) to service_role;
