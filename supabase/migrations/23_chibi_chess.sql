-- ============================================================================
-- 23 · Chibi Battle Chess (/chess) — room online
--
-- Bermain tanpa akun: siapa pun yang memegang kode/tautan room bisa bergabung.
-- Kursi dibuktikan dengan token rahasia (uuid) yang hanya dikirim ke pemiliknya.
-- Tabel tertutup untuk klien (RLS tanpa policy); semua akses lewat fungsi chess_*.
--
-- Server menjaga: giliran, urutan langkah, jam, menyerah/remis/rematch.
-- Legalitas langkah diperiksa browser kedua pemain (chess/engine.js): langkah
-- ilegal tidak akan diterima papan lawan. Partai online tidak mengubah ELO.
-- Mandiri: tidak menyentuh tabel Trekkr lain.
-- ============================================================================

create table if not exists public.chess_rooms (
  code         text primary key check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  status       text not null default 'waiting' check (status in ('waiting','playing','ended')),
  game_no      integer not null default 1,             -- naik setiap rematch
  w_token      uuid,
  b_token      uuid,
  w_name       text,
  b_name       text,
  base_sec     integer not null check (base_sec between 0 and 7200),  -- 0 = tanpa waktu
  inc_sec      integer not null check (inc_sec between 0 and 60),
  w_ms         integer not null,
  b_ms         integer not null,
  turn_at      timestamptz,                            -- kapan giliran berjalan dimulai
  moves        text[] not null default '{}',           -- UCI: e2e4, a7a8q
  result       text check (result in ('w','b','draw')),
  reason       text,
  draw_offer   text check (draw_offer in ('w','b')),
  rematch      text check (rematch in ('w','b')),
  invited_id   text,                                   -- Player ID teman yang diajak
  w_seen       timestamptz,
  b_seen       timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check ((status = 'ended') = (result is not null))
);
create index if not exists chess_rooms_updated on public.chess_rooms(updated_at);
create index if not exists chess_rooms_invited on public.chess_rooms(invited_id) where status = 'waiting';
alter table public.chess_rooms enable row level security;
revoke all on public.chess_rooms from anon, authenticated;
comment on table public.chess_rooms is 'Chibi Battle Chess: room online. Berisi token kursi, jangan diberi policy baca. Ubah hanya lewat fungsi chess_*.';

-- ── Pembantu (tidak bisa dipanggil klien) ───────────────────────────────────
create or replace function public.chess_name(p text) returns text
language sql immutable set search_path = public as $$
  select coalesce(nullif(left(btrim(regexp_replace(coalesce(p, ''), '[[:cntrl:]<>]', '', 'g')), 20), ''), 'Pemain')
$$;

create or replace function public.chess_seat(r public.chess_rooms, p_token uuid) returns text
language sql immutable set search_path = public as $$
  select case when p_token is null then null when r.w_token = p_token then 'w' when r.b_token = p_token then 'b' end
$$;

create or replace function public.chess_turn(r public.chess_rooms) returns text
language sql immutable set search_path = public as $$
  select case when cardinality(r.moves) % 2 = 0 then 'w' else 'b' end
$$;

-- Sisa waktu pihak yang sedang melangkah. Langkah pertama tiap pihak tidak dipotong.
create or replace function public.chess_left(r public.chess_rooms) returns integer
language sql stable set search_path = public as $$
  select case when public.chess_turn(r) = 'w' then r.w_ms else r.b_ms end
       - case when r.status = 'playing' and r.base_sec > 0 and cardinality(r.moves) >= 2
              then least(1000000000, greatest(0, extract(epoch from clock_timestamp() - r.turn_at) * 1000))::integer else 0 end
$$;

-- Bentuk publik room: tidak pernah memuat token.
create or replace function public.chess_view(r public.chess_rooms, p_token uuid) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'code', r.code, 'status', r.status, 'game', r.game_no, 'you', public.chess_seat(r, p_token),
    'w', r.w_name, 'b', r.b_name, 'base', r.base_sec, 'inc', r.inc_sec,
    'w_ms', case when public.chess_turn(r) = 'w' then greatest(0, public.chess_left(r)) else r.w_ms end,
    'b_ms', case when public.chess_turn(r) = 'b' then greatest(0, public.chess_left(r)) else r.b_ms end,
    'moves', to_jsonb(r.moves), 'result', r.result, 'reason', r.reason,
    'draw_offer', r.draw_offer, 'rematch', r.rematch,
    'w_away', extract(epoch from now() - r.w_seen)::integer,
    'b_away', extract(epoch from now() - r.b_seen)::integer)
$$;

-- ── Fungsi publik ───────────────────────────────────────────────────────────
create or replace function public.chess_create(p_name text, p_base integer, p_inc integer, p_side text, p_invited text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  r public.chess_rooms; tok uuid := gen_random_uuid(); side text; c text; rnd bytea;
begin
  delete from public.chess_rooms where updated_at < now() - interval '3 days';
  -- Rem darurat terhadap banjir room; jauh di atas pemakaian wajar
  if (select count(*) from public.chess_rooms where created_at > now() - interval '10 minutes') >= 300 then
    raise exception 'Server sedang ramai. Coba lagi beberapa menit lagi.';
  end if;
  side := case when p_side in ('w','b') then p_side when random() < 0.5 then 'w' else 'b' end;
  loop
    rnd := uuid_send(gen_random_uuid());
    select string_agg(substr(abc, get_byte(rnd, i) % 32 + 1, 1), '') into c from generate_series(0, 5) i;
    exit when not exists (select 1 from public.chess_rooms where code = c);
  end loop;
  insert into public.chess_rooms(code, w_token, b_token, w_name, b_name, base_sec, inc_sec, w_ms, b_ms, w_seen, b_seen, invited_id)
  values (c, case when side = 'w' then tok end, case when side = 'b' then tok end,
          case when side = 'w' then public.chess_name(p_name) end, case when side = 'b' then public.chess_name(p_name) end,
          p_base, p_inc, p_base * 1000, p_base * 1000,
          case when side = 'w' then now() end, case when side = 'b' then now() end,
          nullif(left(upper(btrim(p_invited)), 16), ''))
  returning * into r;
  return public.chess_view(r, tok) || jsonb_build_object('token', tok);
end $$;

create or replace function public.chess_join(p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.chess_rooms; tok uuid := gen_random_uuid();
begin
  select * into r from public.chess_rooms where code = upper(btrim(p_code)) for update;
  if not found then raise exception 'Room tidak ditemukan. Cek lagi kodenya.'; end if;
  if r.status <> 'waiting' then raise exception 'Room ini sudah penuh.'; end if;
  if r.w_token is null then
    update public.chess_rooms set w_token = tok, w_name = public.chess_name(p_name), w_seen = now(), status = 'playing', turn_at = now(), updated_at = now() where code = r.code returning * into r;
  else
    update public.chess_rooms set b_token = tok, b_name = public.chess_name(p_name), b_seen = now(), status = 'playing', turn_at = now(), updated_at = now() where code = r.code returning * into r;
  end if;
  return public.chess_view(r, tok) || jsonb_build_object('token', tok);
end $$;

-- Baca room. Dengan token: sekaligus menandai pemain masih hadir.
create or replace function public.chess_state(p_code text, p_token uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.chess_rooms; me text;
begin
  select * into r from public.chess_rooms where code = upper(btrim(p_code));
  if not found then raise exception 'Room tidak ditemukan. Cek lagi kodenya.'; end if;
  me := public.chess_seat(r, p_token);
  if me = 'w' and r.w_seen < now() - interval '8 seconds' then update public.chess_rooms set w_seen = now() where code = r.code;
  elsif me = 'b' and r.b_seen < now() - interval '8 seconds' then update public.chess_rooms set b_seen = now() where code = r.code;
  end if;
  return public.chess_view(r, p_token);
end $$;

-- p_ply = jumlah langkah sebelum langkah ini; p_end = akhir partai hasil hitungan papan;
-- p_battle = ada animasi pertarungan, jam lawan baru jalan sesudahnya.
create or replace function public.chess_move(p_code text, p_token uuid, p_ply integer, p_uci text, p_end text default null, p_battle boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.chess_rooms; me text; n integer; ms integer;
begin
  select * into r from public.chess_rooms where code = upper(btrim(p_code)) for update;
  if not found then raise exception 'Room tidak ditemukan. Cek lagi kodenya.'; end if;
  me := public.chess_seat(r, p_token);
  if me is null then raise exception 'Kamu bukan pemain di room ini.'; end if;
  n := cardinality(r.moves);
  -- Kirim ulang karena jaringan putus: langkahnya sudah tercatat
  if p_ply = n - 1 and r.moves[n] = p_uci and me <> public.chess_turn(r) then return public.chess_view(r, p_token); end if;
  if r.status <> 'playing' then raise exception 'Partai sudah selesai.'; end if;
  if p_ply is distinct from n or me <> public.chess_turn(r) then raise exception 'Belum giliranmu.'; end if;
  if p_uci !~ '^[a-h][1-8][a-h][1-8][qrbn]?$' then raise exception 'Langkah tidak dikenal.'; end if;
  if p_end is not null and p_end not in ('checkmate','stalemate','material','repetition','fifty') then raise exception 'Hasil tidak dikenal.'; end if;

  ms := public.chess_left(r);
  if r.base_sec > 0 and ms <= 0 then
    update public.chess_rooms set status = 'ended', reason = 'timeout', result = case me when 'w' then 'b' else 'w' end,
      w_ms = case me when 'w' then 0 else w_ms end, b_ms = case me when 'b' then 0 else b_ms end,
      draw_offer = null, updated_at = now() where code = r.code returning * into r;
    return public.chess_view(r, p_token);
  end if;
  ms := ms + r.inc_sec * 1000;
  if p_end is null and n + 1 >= 1000 then p_end := 'fifty'; end if;
  update public.chess_rooms set
    moves = moves || p_uci,
    w_ms = case me when 'w' then ms else w_ms end, b_ms = case me when 'b' then ms else b_ms end,
    turn_at = clock_timestamp() + case when p_battle then interval '1.2 seconds' else interval '0' end,
    draw_offer = case when draw_offer = me then draw_offer end,   -- melangkah = menolak tawaran lawan
    status = case when p_end is null then 'playing' else 'ended' end,
    result = case when p_end is null then null when p_end = 'checkmate' then me else 'draw' end,
    reason = p_end, updated_at = now()
  where code = r.code returning * into r;
  return public.chess_view(r, p_token);
end $$;

create or replace function public.chess_act(p_code text, p_token uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.chess_rooms; me text; opp text;
begin
  select * into r from public.chess_rooms where code = upper(btrim(p_code)) for update;
  if not found then raise exception 'Room tidak ditemukan. Cek lagi kodenya.'; end if;
  me := public.chess_seat(r, p_token);
  if me is null then raise exception 'Kamu bukan pemain di room ini.'; end if;
  opp := case me when 'w' then 'b' else 'w' end;

  if p_action = 'cancel' and r.status = 'waiting' then
    delete from public.chess_rooms where code = r.code;
    return jsonb_build_object('code', r.code, 'status', 'cancelled');
  elsif p_action = 'resign' and r.status = 'playing' then
    update public.chess_rooms set status = 'ended', result = opp, reason = 'resign', draw_offer = null where code = r.code;
  elsif p_action = 'draw_offer' and r.status = 'playing' then
    if r.draw_offer = opp then
      update public.chess_rooms set status = 'ended', result = 'draw', reason = 'agreement', draw_offer = null where code = r.code;
    else
      update public.chess_rooms set draw_offer = me where code = r.code;
    end if;
  elsif p_action = 'draw_accept' and r.status = 'playing' and r.draw_offer = opp then
    update public.chess_rooms set status = 'ended', result = 'draw', reason = 'agreement', draw_offer = null where code = r.code;
  elsif p_action = 'draw_decline' and r.draw_offer = opp then
    update public.chess_rooms set draw_offer = null where code = r.code;
  elsif p_action = 'timeout' and r.status = 'playing' and r.base_sec > 0 and public.chess_left(r) <= 0 then
    update public.chess_rooms set status = 'ended', reason = 'timeout', draw_offer = null,
      result = case public.chess_turn(r) when 'w' then 'b' else 'w' end,
      w_ms = case public.chess_turn(r) when 'w' then 0 else w_ms end, b_ms = case public.chess_turn(r) when 'b' then 0 else b_ms end
      where code = r.code;
  elsif p_action = 'rematch' and r.status = 'ended' then
    if r.rematch = opp then   -- keduanya setuju: tukar warna, mulai lagi
      update public.chess_rooms set status = 'playing', game_no = game_no + 1, result = null, reason = null, rematch = null, draw_offer = null,
        w_token = b_token, b_token = w_token, w_name = b_name, b_name = w_name, w_seen = b_seen, b_seen = w_seen,
        moves = '{}', w_ms = base_sec * 1000, b_ms = base_sec * 1000, turn_at = now() where code = r.code;
    else
      update public.chess_rooms set rematch = me where code = r.code;
    end if;
  end if;
  -- Aksi yang sudah tidak berlaku (mis. dua klik) diabaikan; klien menerima keadaan terbaru
  update public.chess_rooms set updated_at = now() where code = r.code returning * into r;
  return public.chess_view(r, p_token);
end $$;

-- Undangan yang menunggu untuk sebuah Player ID (dibuat ≤ 10 menit lalu, pengundang masih hadir)
create or replace function public.chess_invites(p_id text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'from', coalesce(w_name, b_name), 'base', base_sec, 'inc', inc_sec) order by created_at desc), '[]'::jsonb)
  from (select * from public.chess_rooms
        where invited_id = upper(btrim(p_id)) and status = 'waiting' and created_at > now() - interval '10 minutes'
          and coalesce(w_seen, b_seen) > now() - interval '75 seconds'
        order by created_at desc limit 3) x
$$;

revoke execute on function public.chess_name(text) from public, anon, authenticated;
revoke execute on function public.chess_seat(public.chess_rooms, uuid) from public, anon, authenticated;
revoke execute on function public.chess_turn(public.chess_rooms) from public, anon, authenticated;
revoke execute on function public.chess_left(public.chess_rooms) from public, anon, authenticated;
revoke execute on function public.chess_view(public.chess_rooms, uuid) from public, anon, authenticated;
revoke execute on function public.chess_create(text, integer, integer, text, text) from public;
revoke execute on function public.chess_join(text, text) from public;
revoke execute on function public.chess_state(text, uuid) from public;
revoke execute on function public.chess_move(text, uuid, integer, text, text, boolean) from public;
revoke execute on function public.chess_act(text, uuid, text) from public;
revoke execute on function public.chess_invites(text) from public;
grant execute on function public.chess_create(text, integer, integer, text, text) to anon, authenticated;
grant execute on function public.chess_join(text, text) to anon, authenticated;
grant execute on function public.chess_state(text, uuid) to anon, authenticated;
grant execute on function public.chess_move(text, uuid, integer, text, text, boolean) to anon, authenticated;
grant execute on function public.chess_act(text, uuid, text) to anon, authenticated;
grant execute on function public.chess_invites(text) to anon, authenticated;
