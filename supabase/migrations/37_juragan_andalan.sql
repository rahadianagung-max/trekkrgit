-- ============================================================================
-- 37 · Juragan Padel: pemain andalan di Tantang Lapangan Sebelah
--
-- Pemain boleh menurunkan satu pemain dari Trekkr Leaderboard lapangannya untuk
-- tiap pasangan (simpanan: lg.pl = [putra, putri, fixmix], angkanya di kl).
-- Makin tinggi angkanya, makin kuat pasangannya: +1 sampai +5.
-- Hanya berlaku kalau Leaderboard terpasang atau Liga jalan bulan terakhir.
--
-- Nama yang terlihat pemain lain hanya boleh dari daftar di bawah, bukan teks bebas
-- dari simpanan. Hitungannya harus sama dengan src/andalan.js di juragan-padel.
--
-- Aturan aman: hanya mengganti isi fungsi jp_tantang_tim dari migrasi 34, tidak
-- mengubah tabel. Yang belum memilih andalan hasilnya sama seperti sebelumnya.
-- Aman dijalankan berulang.
-- ============================================================================
create or replace function public.jp_tantang_tim(p_user uuid, p_kini timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d jsonb; p jsonb; s integer; kpa text[]; kpi text[]; j text[] := '{}'; w text := date_trunc('week', p_kini at time zone 'Asia/Jakarta')::date::text;
  asli text[]; nama text; tambah integer; prog boolean[]; pl text; e jsonb; jns text; r jsonb := '[]'::jsonb;
  -- a: putra, i: putri, x: sepasang, hanya untuk fixmix
  jenis constant jsonb := '{"Bapak Kompetitif":"a","Anak SCBD":"a","Mantan Tenis":"a","Bocil Akademi":"a","Anak Kos":"a","Founder Startup":"a","Geng Arisan":"i","Selebgram":"i","Tim HRD":"i","Pasutri":"x","Daeng Volley":"a","Kang Smash":"a","Bang Chiquita":"a","Cak Vibora":"a","Bli Bandeja":"a"}';
begin
  select data into d from public.juragan_saves where user_id = p_user;
  d := coalesce(d, '{}'::jsonb);
  p := case when jsonb_typeof(d->'pst') = 'object' then d->'pst' else d end;   -- sedang memegang cabang: data pusat ada di pst
  s := 50 + case when p->'progB'->>'youth' = '1' then 4 else 0 end
          + case when jsonb_typeof(p->'loyal') = 'number' then round(least(greatest((p->>'loyal')::numeric, 0), 1) * 6)::integer else 0 end;
  select array_agg(x order by md5(p_user::text || x)) into kpa from unnest(array['Bayu','Reza','Tomi','Yoga','Fajar','Galih','Hendra','Ivan','Niko','Oki','Rio','Surya','Dito','Adit']) x;
  select array_agg(x order by md5(p_user::text || x)) into kpi from unnest(array['Rani','Dewi','Maya','Putri','Lia','Nina','Sari','Tari','Wulan','Gita','Mega','Intan','Citra','Yuni']) x;
  for i in 1..3 loop j[i] := (array['lob','depan','sabar','kencang'])[1 + get_byte(decode(md5(p_user::text || i || w), 'hex'), 0) % 4]; end loop;
  asli := array[kpa[1] || '/' || kpa[2], kpi[1] || '/' || kpi[2], kpa[3] || '/' || kpi[3]];
  prog := array[coalesce(p->'progB'->>'regular' = '1', false), coalesce(p->'progB'->>'academy' = '1', false), coalesce(d->>'papan' = '1', false)];
  for i in 1..3 loop
    nama := asli[i]; tambah := 0; pl := null; e := null;
    if (prog[1] or prog[3]) and jsonb_typeof(d->'lg') = 'object' and jsonb_typeof(d->'lg'->'pl') = 'array' and jsonb_typeof(d->'kl') = 'array' then
      pl := d->'lg'->'pl'->>(i - 1); jns := jenis->>pl;
      -- satu orang hanya untuk satu pasangan
      if jns is not null and (i = 3 or jns = (array['a','i'])[i]) and not exists (select 1 from generate_series(0, i - 2) g where d->'lg'->'pl'->>g = pl) then
        select x->'e' into e from jsonb_array_elements(d->'kl') x where jsonb_typeof(x) = 'object' and x->>'n' = pl and jsonb_typeof(x->'e') = 'number' limit 1;
      end if;
      if e is not null then
        tambah := least(greatest(round((least(greatest((e#>>'{}')::numeric, 700), 3600) - 1300) / 80), 1), 5)::integer;
        nama := case when jns = 'x' then pl when i = 3 and jns = 'i' then split_part(asli[i], '/', 1) || '/' || pl else pl || '/' || split_part(asli[i], '/', 2) end;
      else pl := null; end if;
    end if;
    r := r || jsonb_build_array(jsonb_build_object('nama', nama, 'kuat', s + case when prog[i] then 10 else 0 end + tambah, 'jago', j[i], 'asli', asli[i], 'pl', coalesce(pl, '')));
  end loop;
  return r;
end $$;
revoke all on function public.jp_tantang_tim(uuid, timestamptz) from public, anon, authenticated;
