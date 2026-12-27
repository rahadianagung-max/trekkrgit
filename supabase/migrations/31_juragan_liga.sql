-- ============================================================================
-- 31 · Juragan Padel: Liga Antar Juragan (juragan.trekkr.online)
--
-- Antar pemain, mingguan, memakai hari sungguhan (WIB):
--   Minggu        pendaftaran musim yang mulai besoknya
--   Senin-Jumat   satu laga per hari, hasilnya keluar jam 20.00
--   Sabtu         final dua klub teratas tiap grup, jam 20.00
-- Satu grup 6 klub. Kursi kosong diisi klub komputer (user_id null) dan boleh
-- diambil pemain di tengah musim.
--
-- Hasil diundi di sini, sekali, saat fungsi pertama dipanggil sesudah jam 20.00.
-- Semua fungsi menjalankan laga yang jatuh tempo LEBIH DULU, jadi susunan tidak
-- bisa diubah sesudah jam 20.00. Susunan lawan tidak pernah dikirim sebelum itu.
--
-- Kekuatan dihitung dari simpanan game, yang berasal dari browser pemain.
-- Dibatasi 50 sampai 80. JANGAN dipakai untuk hadiah sungguhan.
-- Yang terlihat pemain lain: nama juragan, nama lapangan, kekuatan, hasil.
-- Nama pasangan karangan. Satu grup satu kategori: semua putra atau semua putri.
-- ============================================================================

create table if not exists public.juragan_liga (
  id         bigint generated always as identity primary key,
  musim      date not null,                         -- hari Senin
  user_id    uuid references auth.users(id) on delete set null,
  grup       integer,                               -- null = terdaftar, belum dibagi
  slot       integer check (slot between 1 and 6),  -- juga giliran jadi tuan rumah
  bot        text,                                  -- nama klub komputer
  kuat       integer not null default 50,
  pasangan   jsonb not null default '[]'::jsonb,
  urut       integer[] not null default '{1,2,3}',  -- pasangan yang turun di partai 1, 2, 3 (1 andalan, 2 inti, 3 cadangan)
  taktik     text[] not null default '{lob,net,sabar}',
  sejak      integer not null default 1,            -- laga pertama milik pemain ini
  created_at timestamptz not null default now(),
  unique (musim, user_id),
  unique (musim, grup, slot)
);
create table if not exists public.juragan_liga_laga (
  musim date not null, grup integer not null, hari integer not null check (hari between 1 and 6),
  a integer not null, b integer not null,           -- slot
  tuan  integer not null,                           -- slot tuan rumah hari itu
  sa integer not null, sb integer not null,         -- partai yang dimenangkan
  partai jsonb not null,
  primary key (musim, grup, hari, a)
);
create index if not exists juragan_liga_user on public.juragan_liga(user_id);
comment on table public.juragan_liga is 'Juragan Padel: klub peserta Liga Antar Juragan per musim. Akses hanya lewat fungsi jp_liga*. Angka dari browser, jangan untuk hadiah.';
comment on table public.juragan_liga_laga is 'Juragan Padel: hasil laga Liga Antar Juragan, diundi sekali di server.';
alter table public.juragan_liga enable row level security;
alter table public.juragan_liga_laga enable row level security;
revoke all on public.juragan_liga, public.juragan_liga_laga from anon, authenticated;

-- kekuatan klub dari program yang dijalankan bulan terakhir, bukan dari uang. [kunci, poin, maksimal]
create or replace function public.jp_liga_kuat(p_user uuid) returns jsonb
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
create or replace function public.jp_liga_pasangan(p_putri boolean) returns jsonb
language sql volatile set search_path = '' as $$
  with n as (select x, row_number() over (order by random()) - 1 i from unnest(case when p_putri
    then array['Rani','Dewi','Maya','Putri','Lia','Nina','Sari','Tari','Wulan','Gita','Mega','Intan','Citra','Yuni']
    else array['Bayu','Reza','Tomi','Yoga','Fajar','Galih','Hendra','Ivan','Niko','Oki','Rio','Surya','Dito','Adit'] end) x)
  select jsonb_agg(s order by g) from (select i / 2 g, string_agg(x, '/' order by i) s from n where i < 6 group by i / 2) z
$$;

create or replace function public.jp_liga_bot(p_musim date, p_grup integer, p_slot integer) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.juragan_liga(musim, grup, slot, bot, kuat, pasangan)
  select p_musim, p_grup, p_slot, n, 54 + floor(random() * 15)::integer, public.jp_liga_pasangan((p_musim - date '2026-12-28') / 7 % 2 <> p_grup % 2)
    from unnest(array['Padel Otomatis','Klub Tanpa Owner','Court Autopilot','Smash dot Exe','Padel Setelan Pabrik','Robot Bandeja','Klub Default','Lob Berulang','Padel Mode Pesawat','Kaca Error 404','Klub Belum Diisi','Padel Versi Demo']) n
   where not exists (select 1 from public.juragan_liga q where q.musim = p_musim and q.grup = p_grup and q.bot = n)
   order by random() limit 1
$$;

-- satu laga: tiga partai, semuanya dimainkan
create or replace function public.jp_liga_main(p_musim date, p_grup integer, p_hari integer, p_a integer, p_b integer, p_tuan integer) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  x public.juragan_liga; y public.juragan_liga; i integer; d numeric; m boolean; sa integer := 0; sb integer := 0; h jsonb := '[]'::jsonb; s text;
  peran constant integer[] := '{6,0,-6}';
  lawan constant jsonb := '{"lob":"net","net":"sabar","sabar":"lob"}';          -- kunci mengalahkan nilainya
  skor constant text[] := '{"6-3, 6-4","7-5, 6-2","6-4, 3-6, 6-4","7-6, 4-6, 7-5","6-1, 6-3","6-4, 7-6","2-6, 6-3, 7-5"}';
begin
  select * into x from public.juragan_liga where musim = p_musim and grup = p_grup and slot = p_a;
  select * into y from public.juragan_liga where musim = p_musim and grup = p_grup and slot = p_b;
  for i in 1..3 loop
    d := (x.kuat - y.kuat) * 0.6 + peran[x.urut[i]] - peran[y.urut[i]]
       + case when p_tuan = p_a then 3 when p_tuan = p_b then -3 else 0 end
       + case when lawan->>(x.taktik[i]) = y.taktik[i] then 9 when lawan->>(y.taktik[i]) = x.taktik[i] then -9 else 0 end;
    m := random() < least(greatest(1 / (1 + exp(-d / 14.0)), 0.1), 0.9);
    if m then sa := sa + 1; else sb := sb + 1; end if;
    s := skor[1 + floor(random() * 7)::integer];                                -- ditulis dari sisi pemenang
    h := h || jsonb_build_array(jsonb_build_array(x.urut[i], y.urut[i], x.taktik[i], y.taktik[i], case when m then 'a' else 'b' end, s));
  end loop;
  insert into public.juragan_liga_laga(musim, grup, hari, a, b, tuan, sa, sb, partai)
    values (p_musim, p_grup, p_hari, p_a, p_b, p_tuan, sa, sb, h) on conflict do nothing;
end $$;

-- urutan grup: menang, lalu selisih partai, lalu kekuatan. Final tidak dihitung
create or replace function public.jp_liga_tabel(p_musim date, p_grup integer) returns table(slot integer, main integer, menang integer, selisih integer, no bigint)
language sql stable security definer set search_path = '' as $$
  with h as (select l.a s, l.sa u, l.sb k from public.juragan_liga_laga l where l.musim = p_musim and l.grup = p_grup and l.hari <= 5
             union all select l.b, l.sb, l.sa from public.juragan_liga_laga l where l.musim = p_musim and l.grup = p_grup and l.hari <= 5),
  t as (select q.slot, q.kuat, count(h.s)::integer main, count(*) filter (where h.u > h.k)::integer menang, coalesce(sum(h.u - h.k), 0)::integer selisih
          from public.juragan_liga q left join h on h.s = q.slot where q.musim = p_musim and q.grup = p_grup group by q.slot, q.kuat)
  select t.slot, t.main, t.menang, t.selisih, row_number() over (order by t.menang desc, t.selisih desc, t.kuat desc, t.slot) from t
$$;

-- bagi grup dan mainkan semua laga yang sudah jatuh tempo. Dipanggil di awal setiap fungsi publik
create or replace function public.jp_liga_jalan(p_kini timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  w timestamp := p_kini at time zone 'Asia/Jakarta'; m date; g integer; n integer; k integer; j integer; i integer; tempo integer; t1 integer; t2 integer; r record;
  jadwal constant integer[] := '{{1,6,2,5,3,4},{6,4,5,3,1,2},{2,6,3,1,4,5},{6,5,1,4,2,3},{3,6,4,2,5,1}}';
begin
  perform pg_catalog.pg_advisory_xact_lock(3120261228);
  for m in select distinct q.musim from public.juragan_liga q where q.musim <= w::date and q.musim > w::date - 21 order by 1 loop
    tempo := least(6, (w::date - m) + case when w::time >= time '20:00' then 1 else 0 end);          -- laga ke berapa yang sudah lewat jam 20.00
    -- 1. bagi grup, sekali, dari yang terdaftar: kekuatan berdekatan jadi satu grup
    if exists (select 1 from public.juragan_liga q where q.musim = m and q.grup is null) and not exists (select 1 from public.juragan_liga q where q.musim = m and q.grup is not null) then
      update public.juragan_liga q set kuat = (public.jp_liga_kuat(q.user_id)->>'total')::integer where q.musim = m and q.user_id is not null;
      select ceil(count(*) / 6.0) into n from public.juragan_liga q where q.musim = m;
      with u as (select q.id, ntile(n) over (order by q.kuat desc, q.id) gr from public.juragan_liga q where q.musim = m),
           v as (select u.id, u.gr, row_number() over (partition by u.gr order by random()) sl from u)
      update public.juragan_liga q set grup = v.gr, slot = v.sl, pasangan = public.jp_liga_pasangan((m - date '2026-12-28') / 7 % 2 <> v.gr % 2) from v where q.id = v.id;
      for r in select x.gr, s.sl from generate_series(1, n) x(gr) cross join generate_series(1, 6) s(sl)
               where not exists (select 1 from public.juragan_liga q where q.musim = m and q.grup = x.gr and q.slot = s.sl) loop
        perform public.jp_liga_bot(m, r.gr, r.sl);
      end loop;
    end if;
    -- 2. laga yang belum dimainkan
    for g in select distinct q.grup from public.juragan_liga q where q.musim = m and q.grup is not null order by 1 loop
      for j in 1..tempo loop
        if exists (select 1 from public.juragan_liga_laga l where l.musim = m and l.grup = g and l.hari = j) then continue; end if;
        update public.juragan_liga q set kuat = (public.jp_liga_kuat(q.user_id)->>'total')::integer where q.musim = m and q.grup = g and q.user_id is not null;
        update public.juragan_liga q set urut = (select array_agg(x order by random()) from generate_series(1, 3) x where q.id is not null),
               taktik = array[(array['lob','net','sabar'])[1 + floor(random() * 3)::integer], (array['lob','net','sabar'])[1 + floor(random() * 3)::integer], (array['lob','net','sabar'])[1 + floor(random() * 3)::integer]]
          where q.musim = m and q.grup = g and q.user_id is null;
        if j <= 5 then
          for i in 0..2 loop perform public.jp_liga_main(m, g, j, jadwal[j][i * 2 + 1], jadwal[j][i * 2 + 2], j); end loop;
        else
          select x.slot into t1 from public.jp_liga_tabel(m, g) x where x.no = 1; select x.slot into t2 from public.jp_liga_tabel(m, g) x where x.no = 2;
          perform public.jp_liga_main(m, g, 6, t1, t2, 6);
        end if;
      end loop;
    end loop;
  end loop;
end $$;

-- nama yang boleh dilihat pemain lain
create or replace function public.jp_liga_nama(p_user uuid, p_bot text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p_user is null then jsonb_build_object('nama', coalesce(p_bot, 'Klub Tanpa Owner'), 'bot', true)
    else jsonb_build_object('nama', case when k.sembunyi then 'Lapangan Rahasia' else public.jp_nama(s.data->>'merek') end, 'juragan', case when k.sembunyi then null else k.juragan end) end
  from (select 1) o left join public.juragan_saves s on s.user_id = p_user left join public.juragan_klasemen k on k.user_id = p_user
$$;

-- satu musim dari sisi seorang pemain. null kalau dia tidak ikut
create or replace function public.jp_liga_musim(p_user uuid, p_musim date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('musim', q.musim, 'grup', q.grup, 'slot', q.slot, 'sejak', q.sejak, 'pasangan', q.pasangan, 'urut', q.urut, 'taktik', q.taktik,
    'putri', (q.musim - date '2026-12-28') / 7 % 2 <> q.grup % 2,
    'klub', (select jsonb_agg(public.jp_liga_nama(x.user_id, x.bot) || jsonb_build_object('slot', x.slot, 'kuat', x.kuat, 'pasangan', x.pasangan, 'aku', x.id = q.id, 'no', t.no, 'main', t.main, 'menang', t.menang, 'selisih', t.selisih) order by t.no)
               from public.juragan_liga x join public.jp_liga_tabel(q.musim, q.grup) t on t.slot = x.slot where x.musim = q.musim and x.grup = q.grup),
    'laga', coalesce((select jsonb_agg(jsonb_build_object('hari', l.hari, 'a', l.a, 'b', l.b, 'tuan', l.tuan, 'sa', l.sa, 'sb', l.sb, 'partai', l.partai) order by l.hari, l.a)
               from public.juragan_liga_laga l where l.musim = q.musim and l.grup = q.grup), '[]'::jsonb))
  from public.juragan_liga q where q.user_id = p_user and q.musim = p_musim and q.grup is not null
$$;

create or replace function public.jp_liga_lihat(p_user uuid, p_kini timestamptz) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w timestamp := p_kini at time zone 'Asia/Jakarta'; m date := date_trunc('week', p_kini at time zone 'Asia/Jakarta')::date; tempo integer; daftar date;
begin
  perform public.jp_liga_jalan(p_kini);
  tempo := least(6, (w::date - m) + case when w::time >= time '20:00' then 1 else 0 end);
  daftar := case when tempo >= 5 then m + 7 else m end;                       -- setelah laga kelima, pendaftaran untuk musim depan
  return jsonb_build_object('kini', to_char(w, 'YYYY-MM-DD"T"HH24:MI:SS'), 'musim', m, 'tempo', tempo, 'daftar', daftar,
    'terdaftar', exists (select 1 from public.juragan_liga q where q.user_id = p_user and q.musim = daftar),
    'peserta', (select count(*) from public.juragan_liga q where q.user_id is not null and q.musim = daftar),
    'boleh', exists (select 1 from public.juragan_saves s where s.user_id = p_user and s.month >= 2) and exists (select 1 from public.juragan_klasemen k where k.user_id = p_user and k.juragan is not null),
    'kuat', public.jp_liga_kuat(p_user),
    'ini', public.jp_liga_musim(p_user, m), 'lalu', public.jp_liga_musim(p_user, m - 7));
end $$;

create or replace function public.jp_liga_ikut(p_user uuid, p_kini timestamptz) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v jsonb := public.jp_liga_lihat(p_user, p_kini); m date := (v->>'daftar')::date; g integer; b bigint; i integer;
begin
  if (v->>'terdaftar')::boolean then return v; end if;
  if not (v->>'boleh')::boolean then return v || '{"tolak":true}'::jsonb; end if;
  if m > (p_kini at time zone 'Asia/Jakarta')::date then
    insert into public.juragan_liga(musim, user_id) values (m, p_user);
  else                                                                         -- musim sudah jalan: ambil kursi klub komputer
    select q.id into b from public.juragan_liga q where q.musim = m and q.user_id is null and q.grup is not null
      order by (select count(*) from public.juragan_liga z where z.musim = m and z.grup = q.grup and z.user_id is not null) desc, q.grup, random() limit 1;
    if b is null then
      select coalesce(max(q.grup), 0) + 1 into g from public.juragan_liga q where q.musim = m;
      for i in 1..6 loop perform public.jp_liga_bot(m, g, i); end loop;
      perform public.jp_liga_jalan(p_kini);
      select q.id into b from public.juragan_liga q where q.musim = m and q.grup = g order by random() limit 1;
    end if;
    update public.juragan_liga q set user_id = p_user, bot = null, urut = '{1,2,3}', taktik = '{lob,net,sabar}', sejak = (v->>'tempo')::integer + 1, kuat = (public.jp_liga_kuat(p_user)->>'total')::integer where q.id = b;
  end if;
  return public.jp_liga_lihat(p_user, p_kini);
end $$;

create or replace function public.jp_liga_atur(p_user uuid, p_kini timestamptz, p_urut integer[], p_taktik text[]) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if array_length(p_urut, 1) is distinct from 3 or not (p_urut @> '{1,2,3}'::integer[]) or array_length(p_taktik, 1) is distinct from 3
     or array_position(p_taktik, null) is not null or not (p_taktik <@ '{lob,net,sabar}'::text[]) then raise exception 'Susunan tidak sah'; end if;
  perform public.jp_liga_jalan(p_kini);                                        -- laga yang sudah jatuh tempo memakai susunan lama
  update public.juragan_liga set urut = p_urut, taktik = p_taktik where user_id = p_user and musim = date_trunc('week', p_kini at time zone 'Asia/Jakarta')::date and grup is not null;
  return public.jp_liga_lihat(p_user, p_kini);
end $$;

create or replace function public.jp_liga_keluar(p_user uuid, p_kini timestamptz) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.jp_liga_jalan(p_kini);
  delete from public.juragan_liga where user_id = p_user and grup is null;
  -- musim berjalan: kursinya diteruskan klub komputer, hasil laga tetap
  update public.juragan_liga set user_id = null, bot = 'Klub Tanpa Owner' where user_id = p_user and musim = date_trunc('week', p_kini at time zone 'Asia/Jakarta')::date;
  return public.jp_liga_lihat(p_user, p_kini);
end $$;

-- ---- satu-satunya pintu untuk pemain. p_aksi: lihat | ikut | atur | keluar
create or replace function public.jp_liga(p_aksi text default 'lihat', p_urut integer[] default null, p_taktik text[] default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'Belum masuk'; end if;
  return case p_aksi when 'ikut' then public.jp_liga_ikut(u, now()) when 'atur' then public.jp_liga_atur(u, now(), p_urut, p_taktik)
    when 'keluar' then public.jp_liga_keluar(u, now()) else public.jp_liga_lihat(u, now()) end;
end $$;

revoke all on function public.jp_liga_kuat(uuid), public.jp_liga_pasangan(boolean), public.jp_liga_bot(date, integer, integer), public.jp_liga_main(date, integer, integer, integer, integer, integer),
  public.jp_liga_tabel(date, integer), public.jp_liga_jalan(timestamptz), public.jp_liga_nama(uuid, text), public.jp_liga_musim(uuid, date), public.jp_liga_lihat(uuid, timestamptz),
  public.jp_liga_ikut(uuid, timestamptz), public.jp_liga_atur(uuid, timestamptz, integer[], text[]), public.jp_liga_keluar(uuid, timestamptz), public.jp_liga(text, integer[], text[]) from public, anon, authenticated;
grant execute on function public.jp_liga(text, integer[], text[]) to authenticated;
