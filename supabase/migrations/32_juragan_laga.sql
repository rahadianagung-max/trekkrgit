-- ============================================================================
-- 32 · Juragan Padel: Liga Antar Juragan jadi giliran (turn based)
--
-- Menggantikan liga mingguan di migrasi 31 (tabelnya dihapus di migrasi 33).
-- Pemain mendaftar kapan saja. Satu pendaftaran = satu laga, paling banyak
-- tiga partai, yang merebut dua partai menang:
--   cari     menunggu lawan; sesudah 6 jam diisi klub komputer
--   main     tiap partai kedua klub mengirim pasangan + taktik diam-diam.
--            Begitu dua-duanya masuk, hasilnya langsung diundi di sini
--   selesai  merebut dua partai, atau lawan WO
--   batal    dibatalkan sebelum dapat lawan
-- Batas menjawab 6 jam. Jam 23.00-07.00 WIB tidak dihitung. Mulai saat partai
-- dibuka, dan diulang dari nol saat lawan mengirim lebih dulu. Dua-duanya diam:
-- laga ditutup tanpa pemenang.
--
-- Batas waktu diperiksa di awal SETIAP panggilan, jadi tidak butuh cron.
-- Strategi lawan tidak pernah dikirim ke browser sebelum partainya selesai.
-- Kekuatan berasal dari simpanan game di browser: JANGAN untuk hadiah sungguhan.
-- Uang, nama, dan kepuasan hanya angka di dalam game, dihitung di browser.
-- Yang terlihat pemain lain: nama juragan, nama lapangan, kekuatan, hasil laga,
-- taktik di laga yang sudah selesai, dan poin pekan ini.
-- ============================================================================

create table if not exists public.juragan_laga (
  id       bigint generated always as identity primary key,
  status   text not null default 'cari' check (status in ('cari','main','selesai','batal')),
  a        uuid references auth.users(id) on delete set null,
  b        uuid references auth.users(id) on delete set null,
  bot      text,                                    -- terisi = lawannya klub komputer
  putri    boolean not null default false,          -- satu laga satu kategori
  kuat_a   integer not null default 50,
  kuat_b   integer not null default 50,
  pas_a    jsonb not null,                          -- tiga pasangan karangan: andalan, inti, cadangan
  pas_b    jsonb not null,
  gerak_a  jsonb,                                   -- [pasangan, taktik] untuk partai yang sedang jalan
  gerak_b  jsonb,
  langkah  jsonb not null default '[]'::jsonb,      -- per partai: [pas a, pas b, taktik a, taktik b, 'a'|'b', skor]
  batas    timestamptz not null,
  menang   text check (menang in ('a','b')),
  wo       boolean not null default false,
  poin_a   integer not null default 0,
  poin_b   integer not null default 0,
  dibuat   timestamptz not null default now(),
  selesai  timestamptz
);
create index if not exists juragan_laga_a on public.juragan_laga(a, dibuat desc);
create index if not exists juragan_laga_b on public.juragan_laga(b, dibuat desc);
create index if not exists juragan_laga_jalan on public.juragan_laga(batas) where status in ('cari','main');
create index if not exists juragan_laga_selesai on public.juragan_laga(selesai) where status = 'selesai';
comment on table public.juragan_laga is 'Juragan Padel: laga giliran Liga Antar Juragan. Akses hanya lewat fungsi jp_laga. Angka dari browser, jangan untuk hadiah.';
alter table public.juragan_laga enable row level security;
revoke all on public.juragan_laga from anon, authenticated;

-- 6 jam lagi, jam 23.00-07.00 WIB dilewati
create or replace function public.jp_laga_batas(p timestamptz) returns timestamptz
language plpgsql immutable set search_path = '' as $$
declare t timestamp := p at time zone 'Asia/Jakarta'; m timestamp; s interval := interval '6 hours';
begin
  if t::time >= time '23:00' then t := t::date + 1 + time '07:00'; elsif t::time < time '07:00' then t := t::date + time '07:00'; end if;
  m := t::date + time '23:00';
  if t + s > m then t := t::date + 1 + time '07:00' + (s - (m - t)); else t := t + s; end if;
  return t at time zone 'Asia/Jakarta';
end $$;

-- kekuatan klub dari program yang dijalankan bulan terakhir, bukan dari uang. [kunci, poin, maksimal]
create or replace function public.jp_laga_kuat(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d jsonb; p jsonb; l numeric; h jsonb;
begin
  select data into d from public.juragan_saves where user_id = p_user;
  d := coalesce(d, '{}'::jsonb);
  p := case when jsonb_typeof(d->'pst') = 'object' then d->'pst' else d end;   -- sedang memegang cabang: data pusat ada di pst
  l := case when jsonb_typeof(p->'loyal') = 'number' then least(greatest((p->>'loyal')::numeric, 0), 1) else 0 end;
  h := jsonb_build_array(
    jsonb_build_array('academy', case when p->'progB'->>'academy' = '1' then 7 else 0 end, 7),
    jsonb_build_array('regular', case when p->'progB'->>'regular' = '1' then 6 else 0 end, 6),
    jsonb_build_array('papan',   case when d->>'papan' = '1' then 5 else 0 end, 5),
    jsonb_build_array('youth',   case when p->'progB'->>'youth' = '1' then 4 else 0 end, 4),
    jsonb_build_array('loyal',   round(l * 8)::integer, 8));
  return jsonb_build_object('total', 50 + (select sum((x->>1)::integer) from jsonb_array_elements(h) x), 'rinci', h);
end $$;

-- tiga pasangan karangan, sesama putra atau sesama putri
create or replace function public.jp_laga_pasangan(p_putri boolean) returns jsonb
language sql volatile set search_path = '' as $$
  with n as (select x, row_number() over (order by random()) - 1 i from unnest(case when p_putri
    then array['Rani','Dewi','Maya','Putri','Lia','Nina','Sari','Tari','Wulan','Gita','Mega','Intan','Citra','Yuni']
    else array['Bayu','Reza','Tomi','Yoga','Fajar','Galih','Hendra','Ivan','Niko','Oki','Rio','Surya','Dito','Adit'] end) x)
  select jsonb_agg(s order by g) from (select i / 2 g, string_agg(x, '/' order by i) s from n where i < 6 group by i / 2) z
$$;

-- nama yang boleh dilihat pemain lain
create or replace function public.jp_laga_nama(p_user uuid, p_bot text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p_bot is not null then jsonb_build_object('nama', p_bot, 'bot', true)
    when p_user is null then jsonb_build_object('nama', 'Klub Tanpa Owner')
    else jsonb_build_object('nama', case when k.sembunyi then 'Lapangan Rahasia' else public.jp_nama(s.data->>'merek') end, 'juragan', case when k.sembunyi then null else k.juragan end) end
  from (select 1) o left join public.juragan_saves s on s.user_id = p_user left join public.juragan_klasemen k on k.user_id = p_user
$$;

-- poin: menang lawan juragan 3, menang lawan komputer 1, kalah tapi main sampai habis lawan juragan 1, WO 0
create or replace function public.jp_laga_tutup(p_id bigint, p_menang text, p_wo boolean, p_kini timestamptz) returns void
language sql volatile security definer set search_path = '' as $$
  update public.juragan_laga set status = 'selesai', menang = p_menang, wo = p_wo, selesai = p_kini, gerak_a = null, gerak_b = null,
    poin_a = case when p_menang = 'a' then case when bot is null then 3 else 1 end when p_menang = 'b' and bot is null and not p_wo then 1 else 0 end,
    poin_b = case when bot is not null then 0 when p_menang = 'b' then 3 when p_menang = 'a' and not p_wo then 1 else 0 end
  where id = p_id and status = 'main'
$$;

-- mainkan satu partai kalau kedua strategi sudah masuk. Klub komputer menjawab seketika
create or replace function public.jp_laga_adu(p_id bigint, p_kini timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  l public.juragan_laga; d numeric; m boolean; pa integer; pb integer; ta text; tb text; na integer; nb integer;
  peran constant integer[] := '{6,0,-6}';
  lawan constant jsonb := '{"lob":"net","net":"sabar","sabar":"lob"}';          -- kunci mengalahkan nilainya
  skor constant text[] := '{"6-3, 6-4","7-5, 6-2","6-4, 3-6, 6-4","7-6, 4-6, 7-5","6-1, 6-3","6-4, 7-6","2-6, 6-3, 7-5"}';
begin
  select * into l from public.juragan_laga where id = p_id for update;
  if l.status <> 'main' or l.gerak_a is null then return; end if;
  if l.bot is not null then
    l.gerak_b := jsonb_build_array((select x from generate_series(1, 3) x where not exists (select 1 from jsonb_array_elements(l.langkah) e where (e->>1)::integer = x) order by random() limit 1),
                                   (array['lob','net','sabar'])[1 + floor(random() * 3)::integer]);
  end if;
  if l.gerak_b is null then return; end if;
  pa := (l.gerak_a->>0)::integer; ta := l.gerak_a->>1; pb := (l.gerak_b->>0)::integer; tb := l.gerak_b->>1;
  d := (l.kuat_a - l.kuat_b) * 0.5 + peran[pa] - peran[pb] + case when lawan->>ta = tb then 14 when lawan->>tb = ta then -14 else 0 end;
  m := random() < least(greatest(1 / (1 + exp(-d / 14.0)), 0.08), 0.92);
  l.langkah := l.langkah || jsonb_build_array(jsonb_build_array(pa, pb, ta, tb, case when m then 'a' else 'b' end, skor[1 + floor(random() * 7)::integer]));
  update public.juragan_laga set langkah = l.langkah, gerak_a = null, gerak_b = null, batas = public.jp_laga_batas(p_kini) where id = p_id;
  select count(*) filter (where e->>4 = 'a'), count(*) filter (where e->>4 = 'b') into na, nb from jsonb_array_elements(l.langkah) e;
  if na = 2 or nb = 2 then perform public.jp_laga_tutup(p_id, case when na = 2 then 'a' else 'b' end, false, p_kini); end if;
end $$;

create or replace function public.jp_laga_isi_bot(p_id bigint, p_kini timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.juragan_laga set status = 'main', kuat_b = 52 + floor(random() * 15)::integer, batas = public.jp_laga_batas(p_kini),
    bot = (array['Padel Otomatis','Court Autopilot','Smash dot Exe','Padel Setelan Pabrik','Robot Bandeja','Klub Default','Lob Berulang','Padel Mode Pesawat','Kaca Error 404','Padel Versi Demo'])[1 + floor(random() * 10)::integer]
    where id = p_id and status = 'cari';
  perform public.jp_laga_adu(p_id, p_kini);
end $$;

-- semua yang lewat batas waktu. Dipanggil di awal setiap aksi; kuncinya membuat semua aksi berjalan bergantian
create or replace function public.jp_laga_sapu(p_kini timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare r record;
begin
  perform pg_catalog.pg_advisory_xact_lock(3220261227);
  loop                                                                         -- satu per satu: mencari yang lewat bisa langsung jadi WO juga
    select * into r from public.juragan_laga where status in ('cari','main') and batas <= p_kini order by batas, id limit 1;
    exit when not found;
    if r.status = 'cari' then
      if r.a is null then update public.juragan_laga set status = 'batal' where id = r.id;
      else perform public.jp_laga_isi_bot(r.id, r.batas); end if;               -- waktunya sudah lewat, jadi dihitung dari saat itu
    else
      perform public.jp_laga_tutup(r.id, case when r.gerak_a is not null then 'a' when r.gerak_b is not null or r.bot is not null then 'b' end, true, r.batas);
    end if;
  end loop;
end $$;

-- semua yang boleh dilihat seorang pemain, dari sudut pandangnya
create or replace function public.jp_laga_lihat(p_user uuid, p_kini timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w date := date_trunc('week', p_kini at time zone 'Asia/Jakarta')::date; hari timestamptz := date_trunc('day', p_kini at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta'; laga jsonb; tabel jsonb; juara jsonb;
begin
  with m as (select l.*, (l.a is not distinct from p_user) sya, row_number() over (order by l.status in ('cari','main') desc, coalesce(l.selesai, l.dibuat) desc) n
               from public.juragan_laga l where p_user in (l.a, l.b) and l.dibuat > p_kini - interval '21 days')
  select jsonb_agg(jsonb_build_object('id', id, 'status', status, 'bot', bot is not null, 'menang', case when menang is null then null else (menang = 'a') = sya end, 'wo', wo, 'poin', case when sya then poin_a else poin_b end)
      || case when n > 8 then '{}'::jsonb else jsonb_build_object('putri', putri, 'batas', extract(epoch from batas - p_kini)::integer, 'kuat', case when sya then kuat_a else kuat_b end,
        'pas', case when sya then pas_a else pas_b end, 'sudah', case when sya then gerak_a else gerak_b end,
        'langkah', (select coalesce(jsonb_agg(case when sya then e else jsonb_build_array(e->1, e->0, e->3, e->2, case when e->>4 = 'a' then 'b' else 'a' end, e->5) end order by o), '[]'::jsonb) from jsonb_array_elements(langkah) with ordinality x(e, o)),
        'lw', case when status in ('cari','batal') then null else public.jp_laga_nama(case when sya then b else a end, bot) || jsonb_build_object('kuat', case when sya then kuat_b else kuat_a end,
          'pas', case when sya then pas_b else pas_a end, 'sudah', case when sya then gerak_b else gerak_a end is not null,
          'jejak', case when bot is null and status = 'main' then (select jsonb_agg(z.t order by z.i desc, z.o desc) from (select q.id i, y.o, case when q.a = case when m.sya then m.b else m.a end then y.e->>2 else y.e->>3 end t
             from public.juragan_laga q cross join lateral jsonb_array_elements(q.langkah) with ordinality y(e, o) where q.status = 'selesai' and case when m.sya then m.b else m.a end in (q.a, q.b) order by q.id desc, y.o desc limit 3) z) end) end) end order by n)
    into laga from m;
  with p as (select a u, poin_a poin, menang = 'a' me, selesai from public.juragan_laga where status = 'selesai' and selesai >= (w - 7)::timestamp at time zone 'Asia/Jakarta' and a is not null
             union all select b, poin_b, menang = 'b', selesai from public.juragan_laga where status = 'selesai' and selesai >= (w - 7)::timestamp at time zone 'Asia/Jakarta' and b is not null),
  t as (select u, date_trunc('week', selesai at time zone 'Asia/Jakarta')::date pk, sum(poin) poin, count(*) main, count(*) filter (where me) menang, max(selesai) akhir from p group by 1, 2),
  k as (select t.*, row_number() over (partition by pk order by poin desc, menang desc, main, akhir, u) no from t join public.juragan_klasemen q on q.user_id = t.u where q.ikut and not q.sembunyi)
  select (select coalesce(jsonb_agg(public.jp_laga_nama(u, null) || jsonb_build_object('no', no, 'poin', poin, 'main', main, 'menang', menang, 'aku', u = p_user) order by no), '[]'::jsonb) from k where pk = w and (no <= 10 or u = p_user)),
         (select jsonb_build_object('pekan', pk, 'no', no) from k where pk = w - 7 and u = p_user and no <= 3 and poin >= 3)
    into tabel, juara;
  return jsonb_build_object('laga', coalesce(laga, '[]'::jsonb), 'tabel', tabel, 'juara', juara, 'kuat', public.jp_laga_kuat(p_user),
    'kini', to_char(p_kini at time zone 'Asia/Jakarta', 'HH24:MI'),
    'sisa', greatest(0, 3 - (select count(*) from public.juragan_laga l where p_user in (l.a, l.b) and l.dibuat >= hari and l.status <> 'batal')
                          - (select count(*) from public.juragan_laga l where p_user in (l.a, l.b) and l.dibuat < hari and l.status in ('cari','main'))),
    'antre', (select count(*) from public.juragan_laga l where l.status = 'cari' and l.a <> p_user),
    'boleh', exists (select 1 from public.juragan_saves s where s.user_id = p_user and s.month >= 2) and exists (select 1 from public.juragan_klasemen k where k.user_id = p_user and k.juragan is not null));
end $$;

-- p_aksi: lihat | ikut | gerak | komputer | batal
create or replace function public.jp_laga_aksi(p_user uuid, p_kini timestamptz, p_aksi text, p_id bigint, p_partai integer, p_pasangan integer, p_taktik text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v jsonb; l public.juragan_laga; nomor bigint; pi boolean; sya boolean; r jsonb := '{}'::jsonb;
begin
  perform public.jp_laga_sapu(p_kini);
  if p_aksi = 'ikut' then
    v := public.jp_laga_lihat(p_user, p_kini);
    if (v->>'boleh')::boolean and (v->>'sisa')::integer > 0 then
      -- yang paling lama menunggu dulu, asal belum sedang bertanding dengan pemain ini
      select q.id into nomor from public.juragan_laga q where q.status = 'cari' and q.a <> p_user
        and not exists (select 1 from public.juragan_laga z where z.status = 'main' and p_user in (z.a, z.b) and q.a in (z.a, z.b)) order by q.id limit 1;
      if nomor is not null then
        update public.juragan_laga q set b = p_user, status = 'main', kuat_b = (public.jp_laga_kuat(p_user)->>'total')::integer, batas = public.jp_laga_batas(p_kini) where q.id = nomor;
      else
        pi := random() < 0.5;
        insert into public.juragan_laga(a, putri, kuat_a, pas_a, pas_b, batas, dibuat)
          values (p_user, pi, (public.jp_laga_kuat(p_user)->>'total')::integer, public.jp_laga_pasangan(pi), public.jp_laga_pasangan(pi), public.jp_laga_batas(p_kini), p_kini) returning id into nomor;
      end if;
      r := jsonb_build_object('baru', nomor);
    else r := '{"tolak":true}'::jsonb; end if;
  elsif p_aksi in ('gerak','komputer','batal') then
    select * into l from public.juragan_laga where id = p_id and p_user in (a, b) and status in ('cari','main') for update;
    if not found then r := '{"basi":true}'::jsonb;
    elsif p_aksi = 'gerak' then
      sya := l.a is not distinct from p_user;
      if p_pasangan is null or p_pasangan not between 1 and 3 or p_taktik is null or p_taktik not in ('lob','net','sabar') then raise exception 'Strategi tidak sah'; end if;
      if p_partai is distinct from jsonb_array_length(l.langkah) + 1 or (case when sya then l.gerak_a else l.gerak_b end) is not null
         or exists (select 1 from jsonb_array_elements(l.langkah) e where (e->>(case when sya then 0 else 1 end))::integer = p_pasangan) then r := '{"basi":true}'::jsonb;
      else
        update public.juragan_laga set gerak_a = case when sya then jsonb_build_array(p_pasangan, p_taktik) else gerak_a end, gerak_b = case when sya then gerak_b else jsonb_build_array(p_pasangan, p_taktik) end,
          batas = case when status = 'main' then public.jp_laga_batas(p_kini) else batas end where id = p_id;
        perform public.jp_laga_adu(p_id, p_kini);
      end if;
    elsif l.status <> 'cari' then r := '{"basi":true}'::jsonb;
    elsif p_aksi = 'komputer' then perform public.jp_laga_isi_bot(p_id, p_kini);
    else update public.juragan_laga set status = 'batal', gerak_a = null where id = p_id; end if;
  end if;
  return public.jp_laga_lihat(p_user, p_kini) || r;
end $$;

-- ---- satu-satunya pintu untuk pemain
create or replace function public.jp_laga(p_aksi text default 'lihat', p_id bigint default null, p_partai integer default null, p_pasangan integer default null, p_taktik text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'Belum masuk'; end if;
  return public.jp_laga_aksi(u, now(), p_aksi, p_id, p_partai, p_pasangan, p_taktik);
end $$;

revoke all on function public.jp_laga_batas(timestamptz), public.jp_laga_kuat(uuid), public.jp_laga_pasangan(boolean), public.jp_laga_nama(uuid, text), public.jp_laga_tutup(bigint, text, boolean, timestamptz),
  public.jp_laga_adu(bigint, timestamptz), public.jp_laga_isi_bot(bigint, timestamptz), public.jp_laga_sapu(timestamptz), public.jp_laga_lihat(uuid, timestamptz),
  public.jp_laga_aksi(uuid, timestamptz, text, bigint, integer, integer, text), public.jp_laga(text, bigint, integer, integer, text) from public, anon, authenticated;
grant execute on function public.jp_laga(text, bigint, integer, integer, text) to authenticated;
