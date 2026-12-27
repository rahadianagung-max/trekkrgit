-- ============================================================================
-- 36 · Juragan Padel: kabar di HP (Web Push) untuk Tantang Lapangan Sebelah
--
-- Tantangan baru atau selesai → trigger di juragan_tantang → tiket juragan_kabar_kirim
-- → pg_net membangunkan Edge Function juragan-kabar (supabase/functions/juragan-kabar)
-- → layanan push browser → HP. Polanya sama dengan milik catur (chess_push_*), tapi
-- tabel, fungsi, dan kuncinya terpisah.
--
-- Id tiket sekali pakai: Edge Function hanya bisa mengirim pesan yang dibuat trigger.
-- Kunci pengirim (VAPID) dibuat Edge Function dan hanya ada di juragan_kabar_conf.
-- Kegagalan di sini tidak boleh menggagalkan tantangannya.
-- Tidak mengubah tabel atau fungsi yang sudah ada; hanya menambah. Butuh 34 dan pg_net.
-- ============================================================================
create table if not exists public.juragan_kabar_conf (
  one  boolean primary key default true check (one),
  url  text not null,
  anon text not null,   -- kunci anon publik (sama dengan di trekkr-auth.js), syarat memanggil Edge Function
  pub  text,            -- kunci VAPID publik, dipakai browser saat mendaftar
  priv jsonb            -- kunci VAPID rahasia
);
insert into public.juragan_kabar_conf(url, anon) values ('https://ftkbankqixnwssfrbqyc.supabase.co/functions/v1/juragan-kabar', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ0a2JhbmtxaXhud3NzZnJicXljIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODc3ODg0MDEsImV4cCI6MjEwMzM2NDQwMX0.RWVf6xehxQ9BPSK3ykDW8cikP9O5gvGRINwj9TAMaJQ') on conflict (one) do nothing;

create table if not exists public.juragan_kabar_hp (   -- satu baris per perangkat yang menyalakan kabar
  endpoint   text primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  updated_at timestamptz not null default now()
);
create index if not exists juragan_kabar_hp_user on public.juragan_kabar_hp(user_id);

create table if not exists public.juragan_kabar_kirim (   -- tiket kirim, dihapus setelah sehari
  id      uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  jenis   text not null check (jenis in ('halo','tantang','hasil','tolak','wo')),
  laga    bigint references public.juragan_tantang(id) on delete cascade,
  hanya   text,         -- halo: hanya ke perangkat yang baru dinyalakan
  dibuat  timestamptz not null default now(),
  selesai timestamptz
);
create index if not exists juragan_kabar_kirim_user on public.juragan_kabar_kirim(user_id, dibuat desc);
create index if not exists juragan_kabar_kirim_laga on public.juragan_kabar_kirim(laga);
comment on table public.juragan_kabar_hp is 'Juragan Padel: alamat notifikasi per perangkat. Terhapus saat dimatikan, keluar akun, akun dihapus, atau alamatnya sudah mati.';

alter table public.juragan_kabar_conf enable row level security;
alter table public.juragan_kabar_hp enable row level security;
alter table public.juragan_kabar_kirim enable row level security;
revoke all on public.juragan_kabar_conf, public.juragan_kabar_hp, public.juragan_kabar_kirim from anon, authenticated;

-- buat tiket lalu bangunkan pengirimnya
create or replace function public.jp_kabar_tambah(p_user uuid, p_jenis text, p_laga bigint, p_hanya text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v uuid; c public.juragan_kabar_conf;
begin
  if p_user is null or not exists (select 1 from public.juragan_kabar_hp where user_id = p_user) then return; end if;
  select * into c from public.juragan_kabar_conf;
  if c.priv is null then return; end if;
  delete from public.juragan_kabar_kirim where dibuat < now() - interval '1 day';
  if (select count(*) from public.juragan_kabar_kirim where user_id = p_user) >= 20 then return; end if;
  insert into public.juragan_kabar_kirim(user_id, jenis, laga, hanya) values (p_user, p_jenis, p_laga, p_hanya) returning id into v;
  perform net.http_post(url := c.url, body := jsonb_build_object('id', v), timeout_milliseconds := 5000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || c.anon, 'apikey', c.anon));
exception when others then
  raise warning 'jp_kabar_tambah: %', sqlerrm;
end $$;

-- tantangan baru: kabari yang ditantang. Selesai, ditolak, atau WO: kabari penantangnya
create or replace function public.jp_kabar_laga() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    -- kirim lalu tarik berulang kali tidak boleh membunyikan HP lawan terus: dua kali sehari dari orang yang sama
    if new.status = 'tunggu' and (select count(*) from public.juragan_kabar_kirim k join public.juragan_tantang t on t.id = k.laga
         where k.user_id = new.b and k.jenis = 'tantang' and t.a = new.a and k.dibuat > now() - interval '1 day') < 2 then
      perform public.jp_kabar_tambah(new.b, 'tantang', new.id);
    end if;
  elsif old.status = 'tunggu' and new.status in ('selesai','tolak') and new.a is distinct from auth.uid() then
    perform public.jp_kabar_tambah(new.a, case when new.status = 'tolak' then 'tolak' when new.wo then 'wo' else 'hasil' end, new.id);
  end if;
  return null;
exception when others then raise warning 'jp_kabar_laga: %', sqlerrm; return null;
end $$;
drop trigger if exists juragan_tantang_kabar on public.juragan_tantang;
create trigger juragan_tantang_kabar after insert or update of status on public.juragan_tantang for each row execute function public.jp_kabar_laga();

-- ---- hanya untuk Edge Function (service_role)
-- ambil tiket sekali saja. null = sudah dipakai, atau tantangannya sudah dijawab atau ditarik
create or replace function public.jp_kabar_ambil(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare k public.juragan_kabar_kirim; l public.juragan_tantang;
begin
  update public.juragan_kabar_kirim set selesai = now() where id = p_id and selesai is null returning * into k;
  if not found then return null; end if;
  if k.jenis <> 'halo' then
    select * into l from public.juragan_tantang where id = k.laga;
    if not found or k.jenis = 'tantang' and (l.status <> 'tunggu' or l.batas <= now()) then return null; end if;
  end if;
  return (select jsonb_build_object('jenis', k.jenis, 'laga', k.laga, 'taruhan', l.taruhan, 'batas', extract(epoch from l.batas)::bigint,
      'nama', case when l.id is null then null else public.jp_tantang_nama(case when k.jenis = 'tantang' then l.a else l.b end)->>'nama' end,
      'diam', k.jenis <> 'halo' and extract(hour from now() at time zone 'Asia/Jakarta') not between 7 and 22,
      'pub', c.pub, 'priv', c.priv,
      'ke', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', h.endpoint, 'p256dh', h.p256dh, 'auth', h.auth)), '[]'::jsonb)
             from public.juragan_kabar_hp h where h.user_id = k.user_id and (k.hanya is null or h.endpoint = k.hanya)))
    from public.juragan_kabar_conf c);
end $$;

create or replace function public.jp_kabar_mati(p_endpoint text[]) returns void
language sql volatile security definer set search_path = '' as $$ delete from public.juragan_kabar_hp where endpoint = any(p_endpoint) $$;

-- kunci pengirim: dipasang sekali, panggilan berikutnya hanya membaca yang publik
create or replace function public.jp_kabar_kunci(p_pub text default null, p_priv jsonb default null) returns text
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_pub is not null and p_priv is not null then update public.juragan_kabar_conf set pub = p_pub, priv = p_priv where pub is null; end if;
  return (select pub from public.juragan_kabar_conf);
end $$;

-- ---- satu-satunya pintu untuk pemain. p_aksi: kunci | nyala | mati
-- mati boleh tanpa sesi, supaya HP yang sudah keluar akun tetap bisa dilepas. Alamatnya sendiri rahasia dan tidak bisa ditebak
create or replace function public.jp_kabar(p_aksi text, p_endpoint text default null, p_p256dh text default null, p_auth text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare u uuid := auth.uid(); baru boolean;
begin
  if p_aksi = 'mati' then
    delete from public.juragan_kabar_hp where endpoint = p_endpoint;
    return '{"ok":true}'::jsonb;
  end if;
  if u is null then raise exception 'Belum masuk'; end if;
  if p_aksi = 'nyala' then
    -- hanya alamat milik layanan push browser, supaya server tidak bisa disuruh mengirim ke tempat lain
    if coalesce(p_endpoint, '') !~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)+push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/[!-~]+$' or length(p_endpoint) > 1200
       or coalesce(p_p256dh, '') !~ '^B[A-Za-z0-9_-]{86}$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{22}$' then
      return '{"ok":false}'::jsonb;
    end if;
    baru := not exists (select 1 from public.juragan_kabar_hp where endpoint = p_endpoint and user_id = u);
    insert into public.juragan_kabar_hp(endpoint, user_id, p256dh, auth) values (p_endpoint, u, p_p256dh, p_auth)
      on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
    delete from public.juragan_kabar_hp where endpoint in (select endpoint from public.juragan_kabar_hp where user_id = u order by updated_at desc, endpoint offset 5);
    if baru then perform public.jp_kabar_tambah(u, 'halo', null, p_endpoint); end if;
  end if;
  return jsonb_build_object('ok', true, 'kunci', (select pub from public.juragan_kabar_conf));
end $$;

revoke all on function public.jp_kabar_tambah(uuid, text, bigint, text), public.jp_kabar_laga(), public.jp_kabar_ambil(uuid), public.jp_kabar_mati(text[]), public.jp_kabar_kunci(text, jsonb),
  public.jp_kabar(text, text, text, text) from public, anon, authenticated;
grant execute on function public.jp_kabar(text, text, text, text) to anon, authenticated;
grant execute on function public.jp_kabar_ambil(uuid), public.jp_kabar_mati(text[]), public.jp_kabar_kunci(text, jsonb) to service_role;
