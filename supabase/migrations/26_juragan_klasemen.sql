-- ============================================================================
-- 26 · Juragan Padel: Klasemen Juragan (juragan.trekkr.online)
--
-- Pemain memilih sendiri mau ikut (jp_ikut). Yang terlihat pemain lain hanya
-- nama lapangan, level, jumlah court dan cabang, bulan, dan laba di game.
-- Nama orang, email, dan id akun tidak pernah dikirim.
--
-- laba   = rekor total laba. Mulai dari nol tidak menghapus rekor.
-- laba12 = rekor total laba di akhir bulan 12 ("Tahun Pertama").
--
-- Angkanya dihitung di browser pemain. Yang tidak masuk akal diabaikan, tapi
-- kecurangan tidak bisa dicegah sepenuhnya: JANGAN dipakai untuk hadiah.
-- Menyembunyikan nama: update public.juragan_klasemen set sembunyi = true where nama = '...';
-- ============================================================================

create table if not exists public.juragan_klasemen (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  ikut       boolean not null default true,
  sembunyi   boolean not null default false,       -- diisi pengelola; tetap berlaku walau pemain keluar lalu ikut lagi
  nama       text not null default '',
  level      integer not null default 1,
  laba       numeric(14,2),
  bulan      integer not null default 0,           -- bulan, court, cabang saat rekor laba tercapai
  court      integer not null default 0,
  cabang     integer not null default 0,
  laba_at    timestamptz,
  laba12     numeric(14,2),
  laba12_at  timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.juragan_klasemen is 'Juragan Padel: klasemen seru-seruan, hanya pemain yang memilih ikut. Angka dari browser, jangan untuk hadiah.';
alter table public.juragan_klasemen enable row level security;
revoke all on public.juragan_klasemen from anon, authenticated;

-- nama kasar, judi, nomor telepon, dan alamat situs diganti
create or replace function public.jp_nama(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare t text := btrim(regexp_replace(left(coalesce(p, ''), 40), '[[:cntrl:][:space:]]+', ' ', 'g')); w text; r text;
begin
  if t = '' then return 'Lapangan Tanpa Nama'; end if;
  w := regexp_replace(translate(lower(t), '013457@$', 'oieastas'), '(.)\1+', '\1', 'g');   -- k0nt0lll -> kontol
  r := regexp_replace(w, '[^a-z]', '', 'g');
  if r ~ '(kontol|memek|ngentot|ngentod|jembut|bangsat|bajingan|pelacur|jancok|jancuk|goblok|fuck|gacor|togel|porno|bokep)'
     or w ~ '\m(anjing|anjeng|babi|asu|tai|taik|itil|puki|pukimak|pler|peler|pepek|ngewe|lonte|perek|kafir|bitch|shit|dick|sex|seks|porn|slot|judi|entot|niger)\M'
     or regexp_replace(t, '[^0-9]', '', 'g') ~ '[0-9]{7}' or lower(t) ~ '(https?:|www\.|@|\.(com|net|org|id|io|me|xyz|online)\M)'
  then return 'Lapangan Rahasia'; end if;
  return t;
end $$;

-- salin angka dari simpanan ke klasemen. Tidak melakukan apa-apa kalau pemain tidak ikut.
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

-- tiap simpanan masuk, klasemen ikut diperbarui. Kegagalan di sini tidak boleh menggagalkan simpanan.
create or replace function public.jp_klasemen_picu() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin perform public.jp_klasemen_isi(new.user_id); exception when others then raise warning 'klasemen juragan: %', sqlerrm; end;
  return null;
end $$;
drop trigger if exists juragan_saves_klasemen on public.juragan_saves;
create trigger juragan_saves_klasemen after insert or update on public.juragan_saves
  for each row execute function public.jp_klasemen_picu();

-- isi papan: 20 besar dan posisi pemanggil. Papan baru dibuka setelah 10 peserta.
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
    'aku', (select jsonb_build_object('nama', q.nama, 'level', q.level, 'laba', q.laba, 'bulan', q.bulan, 'court', q.court, 'cabang', q.cabang, 'laba12', q.laba12, 'sembunyi', q.sembunyi,
              'no', (select no from a where a.user_id = u), 'no12', (select no from t where t.user_id = u))
            from public.juragan_klasemen q where q.user_id = u and q.ikut)) into n, hasil;
  if n < 10 then hasil := hasil || jsonb_build_object('terkaya', '[]'::jsonb, 'tahun', '[]'::jsonb); end if;
  return hasil || jsonb_build_object('min', 10, 'buka', n >= 10);
end $$;

-- ikut atau keluar. Keluar menghapus rekor; yang disembunyikan pengelola tetap tercatat supaya tidak lolos dengan ikut ulang.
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
    delete from public.juragan_klasemen where user_id = u and not sembunyi;
    update public.juragan_klasemen set ikut = false, nama = '', laba = null, laba12 = null, laba_at = null, laba12_at = null, bulan = 0, court = 0, cabang = 0, level = 1 where user_id = u;
  end if;
  return public.jp_klasemen();
end $$;

revoke all on function public.jp_nama(text), public.jp_klasemen_isi(uuid), public.jp_klasemen_picu(), public.jp_klasemen(), public.jp_ikut(boolean) from public, anon, authenticated;
grant execute on function public.jp_klasemen(), public.jp_ikut(boolean) to authenticated;
