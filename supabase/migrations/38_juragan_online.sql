-- ============================================================================
-- 38 · Juragan Padel: tanda juragan yang sedang online di Tantang Lapangan Sebelah
--
-- Dibaca dari kapan simpanannya terakhir masuk (juragan_saves.updated_at). Selama
-- main, simpanan terkirim tiap ganti minggu, jadi beberapa kali per menit.
--   2 = sedang online (5 menit terakhir), 1 = baru main (sejam terakhir), 0 = lainnya
-- Yang online dan bisa ditantang didahulukan di daftar lawan. Pemain lain hanya
-- menerima angka 0-2 itu, tidak pernah jamnya. Yang menyembunyikan diri di Klasemen
-- Juragan selalu 0.
--
-- Aturan aman: satu fungsi baru dan isi jp_tantang_lihat dari migrasi 34 ditambah
-- kolom "on". Tidak mengubah tabel. Game versi lama tetap jalan. Aman diulang.
-- ============================================================================
create or replace function public.jp_tantang_hadir(p_user uuid, p_kini timestamptz) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce((select case when k.sembunyi then 0 when s.updated_at > p_kini - interval '5 minutes' then 2 when s.updated_at > p_kini - interval '1 hour' then 1 else 0 end
                   from public.juragan_saves s join public.juragan_klasemen k on k.user_id = s.user_id where s.user_id = p_user), 0)
$$;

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
          'atur', case when status = 'selesai' and not wo then case when sya then atur_b else atur_a end end)
          || case when status = 'tunggu' then jsonb_build_object('on', public.jp_tantang_hadir(case when sya then b else a end, p_kini)) else '{}'::jsonb end) end order by n)
    into laga from m;
  with p as (select a u, poin_a poin, menang = 'a' me, case when wo then 0 when menang = 'a' then taruhan else -taruhan end uang, selesai from public.juragan_tantang where status = 'selesai' and selesai >= lalu and a is not null
             union all select b, poin_b, menang = 'b', case when wo then 0 when menang = 'b' then taruhan else -taruhan end, selesai from public.juragan_tantang where status = 'selesai' and selesai >= lalu and b is not null),
  t as (select u, selesai >= w ini, sum(poin) poin, sum(uang) uang, count(*) main, count(*) filter (where me) menang, max(selesai) akhir from p group by 1, 2),
  k as (select t.*, row_number() over (partition by ini order by poin desc, uang desc, main, akhir, u) no from t where public.jp_tantang_layak(u))
  select (select coalesce(jsonb_agg(public.jp_tantang_nama(u) || jsonb_build_object('no', no, 'poin', poin, 'uang', uang, 'main', main, 'menang', menang, 'aku', u = p_user) order by no), '[]'::jsonb) from k where ini and (no <= 10 or u = p_user)),
         (select jsonb_build_object('pekan', (lalu at time zone 'Asia/Jakarta')::date, 'no', no) from k where not ini and u = p_user and no <= 3 and poin >= 3)
    into tabel, juara;
  -- lawan yang bisa dipilih: delapan, yang sedang online didahulukan, lalu yang peringkat labanya paling dekat
  if layak then
    with r as (select q.user_id u, q.level, row_number() over (order by q.laba desc nulls last, q.laba_at, q.user_id) no from public.juragan_klasemen q join public.juragan_saves s on s.user_id = q.user_id where q.ikut and not q.sembunyi and (q.user_id = p_user or s.updated_at > p_kini - interval '7 days')),
    c as (select r.*, public.jp_tantang_halang(p_user, r.u, p_kini) halang, abs(r.no - (select no from r where u = p_user)) jauh from r where r.u <> p_user),
    h as (select c.*, public.jp_tantang_hadir(c.u, p_kini) hadir from c where halang is null or halang not in ('tidak','pergi')),
    d as (select h.*, case when halang is null then hadir else 0 end dulu from h order by dulu desc, jauh, no limit 8)
    select jsonb_agg(public.jp_tantang_nama(u) || jsonb_build_object('kode', public.jp_tantang_kode(u), 'no', no, 'level', level, 'dasar', public.jp_tantang_dasar(p_user, u), 'halang', halang, 'on', hadir, 'tim', public.jp_tantang_tim(u, p_kini)) order by dulu desc, no) into calon from d;
  end if;
  return jsonb_build_object('laga', coalesce(laga, '[]'::jsonb), 'calon', coalesce(calon, '[]'::jsonb), 'tabel', tabel, 'juara', juara, 'tim', public.jp_tantang_tim(p_user, p_kini), 'boleh', layak,
    'sisa', greatest(0, 3 - (select count(*) from public.juragan_tantang l where l.a = p_user and l.dibuat >= hari and l.status <> 'batal')));
end $$;

revoke all on function public.jp_tantang_hadir(uuid, timestamptz), public.jp_tantang_lihat(uuid, timestamptz) from public, anon, authenticated;
