-- ============================================================================
-- 34 · Juragan Padel: Tantang Lapangan Sebelah (antar pemain)
--
-- Menggantikan laga giliran di migrasi 32 (dihapus di migrasi 35).
-- Pemain memilih juragan dari klasemen, memasang taruhan uang game, dan menurunkan
-- tiga pasangan sekaligus: putra, putri, fixmix. Tiap pasangan diberi satu strategi.
--   tunggu   penantang sudah mengatur strateginya, yang ditantang belum menjawab
--   selesai  yang ditantang mengirim strateginya, tiga partai langsung diundi.
--            Atau tidak menjawab 6 jam = WO (jam 23.00-07.00 WIB tidak dihitung)
--   tolak    ditolak oleh yang ditantang; batal: ditarik oleh penantang
-- Taruhan hanya berpindah kalau dua-duanya mengirim strategi. Yang WO atau menolak
-- tidak kehilangan uang, karena tidak pernah setuju bertaruh.
--
-- Strategi memutar: lob > depan > sabar > kencang > lob. Pasangan lain imbang.
-- Tiap pasangan punya jurus andalan yang terlihat oleh lawan dan berganti tiap Senin.
--
-- Yang tidak bisa ditantang: yang menyembunyikan diri di Klasemen Juragan, yang
-- tidak bermain 7 hari, yang sedang menghadapi dua tantangan, dan yang baru WO
-- lalu belum bermain lagi. Lawan yang sama paling cepat sehari sekali.
--
-- Batas waktu diperiksa di awal SETIAP panggilan, jadi tidak butuh cron.
-- Kekuatan tim berasal dari simpanan di browser: jangan dipakai untuk hadiah nyata.
-- Uangnya tercatat di simpanan pemain, server hanya menyimpan besar taruhannya.
--
-- Aturan aman: hanya menambah tabel dan fungsi baru. Aman dijalankan berulang.
-- ============================================================================
create table if not exists public.juragan_tantang (
  id       bigint generated always as identity primary key,
  status   text not null default 'tunggu' check (status in ('tunggu','selesai','tolak','batal')),
  a        uuid references auth.users(id) on delete set null,      -- penantang
  b        uuid references auth.users(id) on delete set null,      -- yang ditantang
  taruhan  integer not null check (taruhan between 1 and 1000),    -- juta, uang game
  tim_a    jsonb not null,                                         -- [{nama, kuat, jago}] putra, putri, fixmix saat ditantang
  tim_b    jsonb not null,
  atur_a   jsonb not null,                                         -- ["lob","depan","sabar"], rahasia sampai selesai
  atur_b   jsonb,
  hasil    jsonb not null default '[]'::jsonb,                     -- [['a'|'b', skor dari sisi pemenang]]
  menang   text check (menang in ('a','b')),
  wo       boolean not null default false,
  poin_a   integer not null default 0,
  poin_b   integer not null default 0,
  batas    timestamptz not null,
  dibuat   timestamptz not null default now(),
  selesai  timestamptz
);
create index if not exists juragan_tantang_a on public.juragan_tantang(a, dibuat desc);
create index if not exists juragan_tantang_b on public.juragan_tantang(b, dibuat desc);
create index if not exists juragan_tantang_jalan on public.juragan_tantang(batas) where status = 'tunggu';
create index if not exists juragan_tantang_selesai on public.juragan_tantang(selesai) where status = 'selesai';
comment on table public.juragan_tantang is 'Juragan Padel: tantangan antar lapangan. Akses hanya lewat fungsi jp_tantang. Angka dari browser, jangan untuk hadiah nyata.';
alter table public.juragan_tantang enable row level security;
revoke all on public.juragan_tantang from anon, authenticated;

-- 6 jam lagi, jam 23.00-07.00 WIB dilewati
create or replace function public.jp_tantang_batas(p timestamptz) returns timestamptz
language plpgsql immutable set search_path = '' as $$
declare t timestamp := p at time zone 'Asia/Jakarta'; m timestamp; s interval := interval '6 hours';
begin
  if t::time >= time '23:00' then t := t::date + 1 + time '07:00'; elsif t::time < time '07:00' then t := t::date + time '07:00'; end if;
  m := t::date + time '23:00';
  if t + s > m then t := t::date + 1 + time '07:00' + (s - (m - t)); else t := t + s; end if;
  return t at time zone 'Asia/Jakarta';
end $$;

-- tim seorang pemain. Namanya karangan dan tetap, jurus andalannya berganti tiap Senin.
-- Kekuatan dari program bulan terakhir, bukan dari uang: Liga menguatkan putra, Academy putri, Leaderboard fixmix
create or replace function public.jp_tantang_tim(p_user uuid, p_kini timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d jsonb; p jsonb; s integer; kpa text[]; kpi text[]; j text[] := '{}'; w text := date_trunc('week', p_kini at time zone 'Asia/Jakarta')::date::text;
begin
  select data into d from public.juragan_saves where user_id = p_user;
  d := coalesce(d, '{}'::jsonb);
  p := case when jsonb_typeof(d->'pst') = 'object' then d->'pst' else d end;   -- sedang memegang cabang: data pusat ada di pst
  s := 50 + case when p->'progB'->>'youth' = '1' then 4 else 0 end
          + case when jsonb_typeof(p->'loyal') = 'number' then round(least(greatest((p->>'loyal')::numeric, 0), 1) * 6)::integer else 0 end;
  select array_agg(x order by md5(p_user::text || x)) into kpa from unnest(array['Bayu','Reza','Tomi','Yoga','Fajar','Galih','Hendra','Ivan','Niko','Oki','Rio','Surya','Dito','Adit']) x;
  select array_agg(x order by md5(p_user::text || x)) into kpi from unnest(array['Rani','Dewi','Maya','Putri','Lia','Nina','Sari','Tari','Wulan','Gita','Mega','Intan','Citra','Yuni']) x;
  for i in 1..3 loop j[i] := (array['lob','depan','sabar','kencang'])[1 + get_byte(decode(md5(p_user::text || i || w), 'hex'), 0) % 4]; end loop;
  return jsonb_build_array(
    jsonb_build_object('nama', kpa[1] || '/' || kpa[2], 'kuat', s + case when p->'progB'->>'regular' = '1' then 10 else 0 end, 'jago', j[1]),
    jsonb_build_object('nama', kpi[1] || '/' || kpi[2], 'kuat', s + case when p->'progB'->>'academy' = '1' then 10 else 0 end, 'jago', j[2]),
    jsonb_build_object('nama', kpa[3] || '/' || kpi[3], 'kuat', s + case when d->>'papan' = '1' then 10 else 0 end, 'jago', j[3]));
end $$;

-- nama yang boleh dilihat pemain lain
create or replace function public.jp_tantang_nama(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p_user is null then jsonb_build_object('nama', 'Lapangan Tanpa Juragan')
    else jsonb_build_object('nama', case when k.sembunyi then 'Lapangan Rahasia' else public.jp_nama(s.data->>'merek') end, 'juragan', case when k.sembunyi then null else k.juragan end) end
  from (select 1) o left join public.juragan_saves s on s.user_id = p_user left join public.juragan_klasemen k on k.user_id = p_user
$$;

-- taruhan dasar ikut level yang lebih rendah, jadi pemain baru tidak ditantang dengan taruhan sultan
create or replace function public.jp_tantang_dasar(p_a uuid, p_b uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select (array[5,10,20,40,60])[coalesce(min(case when jsonb_typeof(data->'pk') = 'number' then least(greatest((data->>'pk')::numeric, 0), 4)::integer else 0 end), 0) + 1]
  from public.juragan_saves where user_id in (p_a, p_b)
$$;

-- pengenal lawan yang tidak membuka id akunnya
create or replace function public.jp_tantang_kode(p_user uuid) returns text
language sql immutable set search_path = '' as $$ select left(md5(p_user::text || ':tantang'), 16) $$;

-- boleh bertanding: sudah lewat bulan pertama, punya nama juragan, tidak bersembunyi di klasemen
create or replace function public.jp_tantang_layak(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.juragan_saves s join public.juragan_klasemen k on k.user_id = s.user_id
                 where s.user_id = p_user and s.month >= 2 and k.juragan is not null and k.ikut and not k.sembunyi)
$$;

-- alasan p_lawan tidak bisa ditantang p_user sekarang, null = bisa
create or replace function public.jp_tantang_halang(p_user uuid, p_lawan uuid, p_kini timestamptz) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_user = p_lawan or not public.jp_tantang_layak(p_lawan) then 'tidak'
    when (select s.updated_at from public.juragan_saves s where s.user_id = p_lawan) < p_kini - interval '7 days' then 'pergi'
    when exists (select 1 from public.juragan_tantang t where t.status = 'selesai' and t.wo and t.b = p_lawan and t.selesai > (select s.updated_at from public.juragan_saves s where s.user_id = p_lawan)) then 'pergi'
    when exists (select 1 from public.juragan_tantang t where t.status = 'tunggu' and ((t.a = p_user and t.b = p_lawan) or (t.a = p_lawan and t.b = p_user))) then 'jalan'
    when exists (select 1 from public.juragan_tantang t where t.a = p_user and t.b = p_lawan and t.status <> 'batal'
                 and t.dibuat >= date_trunc('day', p_kini at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') then 'besok'
    when (select count(*) from public.juragan_tantang t where t.status = 'tunggu' and t.b = p_lawan) >= 2 then 'sibuk'
  end
$$;

-- mainkan tiga partai sekaligus. Strategi paling menentukan, lalu kekuatan, lalu jurus andalan
create or replace function public.jp_tantang_adu(p_id bigint, p_kini timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  l public.juragan_tantang; d numeric; sa text; sb text; na integer := 0; h jsonb := '[]'::jsonb; m boolean;
  kalahkan constant jsonb := '{"lob":"depan","depan":"sabar","sabar":"kencang","kencang":"lob"}';   -- kunci mengalahkan nilainya
  skor constant text[] := '{"6-3, 6-4","7-5, 6-2","6-4, 3-6, 6-4","7-6, 4-6, 7-5","6-1, 6-3","6-4, 7-6","2-6, 6-3, 7-5"}';
begin
  select * into l from public.juragan_tantang where id = p_id for update;
  if l.status <> 'tunggu' or l.atur_b is null then return; end if;
  for i in 0..2 loop
    sa := l.atur_a->>i; sb := l.atur_b->>i;
    d := ((l.tim_a->i->>'kuat')::integer - (l.tim_b->i->>'kuat')::integer) * 0.5
         + (case when kalahkan->>sa = sb then 18 when kalahkan->>sb = sa then -18 else 0 end)
         + (case when l.tim_a->i->>'jago' = sa then 5 else 0 end) - (case when l.tim_b->i->>'jago' = sb then 5 else 0 end);
    m := random() < least(greatest(1 / (1 + exp(-d / 14.0)), 0.07), 0.93);
    if m then na := na + 1; end if;
    h := h || jsonb_build_array(jsonb_build_array(case when m then 'a' else 'b' end, skor[1 + floor(random() * 7)::integer]));
  end loop;
  update public.juragan_tantang set status = 'selesai', hasil = h, menang = case when na >= 2 then 'a' else 'b' end, selesai = p_kini,
    poin_a = case when na >= 2 then 3 else 1 end, poin_b = case when na >= 2 then 1 else 3 end where id = p_id;
end $$;

-- semua yang lewat batas waktu. Dipanggil di awal setiap aksi; kuncinya membuat semua aksi berjalan bergantian
create or replace function public.jp_tantang_sapu(p_kini timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(3420261227);
  -- salah satu akun sudah dihapus: tidak ada yang bisa menjawab
  update public.juragan_tantang set status = 'batal', selesai = p_kini where status = 'tunggu' and (a is null or b is null);
  update public.juragan_tantang set status = 'selesai', menang = 'a', wo = true, poin_a = 1, selesai = batas where status = 'tunggu' and batas <= p_kini;
end $$;

-- semua yang boleh dilihat seorang pemain, dari sudut pandangnya
create or replace function public.jp_tantang_lihat(p_user uuid, p_kini timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  w timestamptz := date_trunc('week', p_kini at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta'; hari timestamptz := date_trunc('day', p_kini at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta';
  lalu timestamptz := (date_trunc('week', p_kini at time zone 'Asia/Jakarta') - interval '7 days') at time zone 'Asia/Jakarta';
  laga jsonb; tabel jsonb; juara jsonb; calon jsonb; layak boolean := public.jp_tantang_layak(p_user);
begin
  with m as (select l.*, (l.a is not distinct from p_user) sya, row_number() over (order by l.status = 'tunggu' desc, coalesce(l.selesai, l.dibuat) desc, l.id desc) n
               from public.juragan_tantang l where p_user in (l.a, l.b) and l.dibuat > p_kini - interval '21 days')
  select jsonb_agg(jsonb_build_object('id', id, 'status', status, 'aku', sya, 'taruhan', taruhan, 'menang', case when menang is null then null else (menang = 'a') = sya end, 'wo', wo, 'poin', case when sya then poin_a else poin_b end)
      || case when n > 10 then '{}'::jsonb else jsonb_build_object('batas', extract(epoch from batas - p_kini)::integer,
        'tim', case when sya then tim_a else tim_b end, 'atur', case when sya then atur_a else atur_b end,
        'hasil', (select coalesce(jsonb_agg(jsonb_build_array((e->>0 = 'a') = sya, e->1) order by o), '[]'::jsonb) from jsonb_array_elements(hasil) with ordinality x(e, o)),
        'lw', public.jp_tantang_nama(case when sya then b else a end) || jsonb_build_object('tim', case when sya then tim_b else tim_a end,
          'atur', case when status = 'selesai' and not wo then case when sya then atur_b else atur_a end end)) end order by n)
    into laga from m;
  with p as (select a u, poin_a poin, menang = 'a' me, case when wo then 0 when menang = 'a' then taruhan else -taruhan end uang, selesai from public.juragan_tantang where status = 'selesai' and selesai >= lalu and a is not null
             union all select b, poin_b, menang = 'b', case when wo then 0 when menang = 'b' then taruhan else -taruhan end, selesai from public.juragan_tantang where status = 'selesai' and selesai >= lalu and b is not null),
  t as (select u, selesai >= w ini, sum(poin) poin, sum(uang) uang, count(*) main, count(*) filter (where me) menang, max(selesai) akhir from p group by 1, 2),
  k as (select t.*, row_number() over (partition by ini order by poin desc, uang desc, main, akhir, u) no from t where public.jp_tantang_layak(u))
  select (select coalesce(jsonb_agg(public.jp_tantang_nama(u) || jsonb_build_object('no', no, 'poin', poin, 'uang', uang, 'main', main, 'menang', menang, 'aku', u = p_user) order by no), '[]'::jsonb) from k where ini and (no <= 10 or u = p_user)),
         (select jsonb_build_object('pekan', (lalu at time zone 'Asia/Jakarta')::date, 'no', no) from k where not ini and u = p_user and no <= 3 and poin >= 3)
    into tabel, juara;
  -- lawan yang bisa dipilih: delapan yang peringkat labanya paling dekat
  if layak then
    with r as (select q.user_id u, q.level, row_number() over (order by q.laba desc nulls last, q.laba_at, q.user_id) no from public.juragan_klasemen q join public.juragan_saves s on s.user_id = q.user_id where q.ikut and not q.sembunyi and (q.user_id = p_user or s.updated_at > p_kini - interval '7 days')),
    c as (select r.*, public.jp_tantang_halang(p_user, r.u, p_kini) halang, abs(r.no - (select no from r where u = p_user)) jauh from r where r.u <> p_user),
    d as (select * from c where halang is null or halang not in ('tidak','pergi') order by jauh, no limit 8)
    select jsonb_agg(public.jp_tantang_nama(u) || jsonb_build_object('kode', public.jp_tantang_kode(u), 'no', no, 'level', level, 'dasar', public.jp_tantang_dasar(p_user, u), 'halang', halang, 'tim', public.jp_tantang_tim(u, p_kini)) order by no) into calon from d;
  end if;
  return jsonb_build_object('laga', coalesce(laga, '[]'::jsonb), 'calon', coalesce(calon, '[]'::jsonb), 'tabel', tabel, 'juara', juara, 'tim', public.jp_tantang_tim(p_user, p_kini), 'boleh', layak,
    'sisa', greatest(0, 3 - (select count(*) from public.juragan_tantang l where l.a = p_user and l.dibuat >= hari and l.status <> 'batal')));
end $$;

-- p_aksi: lihat | tantang (p_kode, p_tingkat, p_atur) | jawab (p_id, p_atur) | tolak (p_id) | batal (p_id)
create or replace function public.jp_tantang_aksi(p_user uuid, p_kini timestamptz, p_aksi text, p_id bigint, p_kode text, p_tingkat integer, p_atur text[]) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v jsonb; l public.juragan_tantang; lawan uuid; nomor bigint; r jsonb := '{}'::jsonb;
begin
  perform public.jp_tantang_sapu(p_kini);
  if p_aksi in ('tantang','jawab') and (p_atur is null or array_length(p_atur, 1) is distinct from 3 or array_position(p_atur, null) is not null or not p_atur <@ array['lob','depan','sabar','kencang']) then raise exception 'Strategi tidak sah'; end if;
  if p_aksi = 'tantang' then
    if p_tingkat is null or p_tingkat not between 1 and 3 then raise exception 'Taruhan tidak sah'; end if;
    v := public.jp_tantang_lihat(p_user, p_kini);
    select k.user_id into lawan from public.juragan_klasemen k where public.jp_tantang_kode(k.user_id) = p_kode;
    if not (v->>'boleh')::boolean or (v->>'sisa')::integer < 1 or lawan is null or public.jp_tantang_halang(p_user, lawan, p_kini) is not null then r := '{"tolak":true}'::jsonb;
    else
      insert into public.juragan_tantang(a, b, taruhan, tim_a, tim_b, atur_a, batas, dibuat)
        values (p_user, lawan, public.jp_tantang_dasar(p_user, lawan) * (array[1,3,6])[p_tingkat], public.jp_tantang_tim(p_user, p_kini), public.jp_tantang_tim(lawan, p_kini), to_jsonb(p_atur), public.jp_tantang_batas(p_kini), p_kini) returning id into nomor;
      r := jsonb_build_object('baru', nomor);
    end if;
  elsif p_aksi in ('jawab','tolak','batal') then
    select * into l from public.juragan_tantang where id = p_id and status = 'tunggu' and case when p_aksi = 'batal' then a else b end = p_user for update;
    if not found then r := '{"basi":true}'::jsonb;
    elsif p_aksi = 'jawab' then
      update public.juragan_tantang set atur_b = to_jsonb(p_atur) where id = p_id;
      perform public.jp_tantang_adu(p_id, p_kini);
      r := jsonb_build_object('baru', p_id);
    else update public.juragan_tantang set status = p_aksi, selesai = p_kini where id = p_id; end if;
  end if;
  return public.jp_tantang_lihat(p_user, p_kini) || r;
end $$;

-- ---- satu-satunya pintu untuk pemain
create or replace function public.jp_tantang(p_aksi text default 'lihat', p_id bigint default null, p_kode text default null, p_tingkat integer default null, p_atur text[] default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'Belum masuk'; end if;
  return public.jp_tantang_aksi(u, now(), p_aksi, p_id, p_kode, p_tingkat, p_atur);
end $$;

revoke all on function public.jp_tantang_batas(timestamptz), public.jp_tantang_tim(uuid, timestamptz), public.jp_tantang_nama(uuid), public.jp_tantang_dasar(uuid, uuid), public.jp_tantang_kode(uuid), public.jp_tantang_layak(uuid),
  public.jp_tantang_halang(uuid, uuid, timestamptz), public.jp_tantang_adu(bigint, timestamptz), public.jp_tantang_sapu(timestamptz), public.jp_tantang_lihat(uuid, timestamptz),
  public.jp_tantang_aksi(uuid, timestamptz, text, bigint, text, integer, text[]), public.jp_tantang(text, bigint, text, integer, text[]) from public, anon, authenticated;
grant execute on function public.jp_tantang(text, bigint, text, integer, text[]) to authenticated;
