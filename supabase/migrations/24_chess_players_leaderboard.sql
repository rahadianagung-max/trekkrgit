-- ============================================================================
-- 24 · It's Just Battle Chess (/chess) — pemain terdaftar, histori, leaderboard
--
-- Butuh 23_chibi_chess.sql. Mandiri: tidak menyentuh tabel Trekkr lain; ELO catur
-- tidak ada hubungannya dengan ELO padel.
--
-- Daftar cukup nama + email. Perangkat menyimpan token rahasia; untuk masuk di
-- perangkat lain dipakai email + kode masuk. Email belum diverifikasi dan tidak
-- pernah dikirim ke pemain lain.
--
-- Dua peringkat: online (antarpemain terdaftar) dan lawan AI. Semua ELO dihitung
-- di sini. Mulai migration ini server juga memeriksa legalitas langkah dan akhir
-- partai (chess_replay), jadi hasil tidak bisa dikarang dari browser.
-- ============================================================================

create table if not exists public.chess_players (
  id         uuid primary key default gen_random_uuid(),
  token      uuid not null unique default gen_random_uuid(),   -- rahasia, bukti login di perangkat
  code       text not null check (code ~ '^[A-HJ-NP-Z2-9]{8}$'), -- kode masuk untuk perangkat lain
  name       text not null check (length(name) between 2 and 20),
  email      text not null check (email = lower(email) and length(email) <= 254),
  elo        integer not null default 1200, wins    integer not null default 0, draws    integer not null default 0, losses    integer not null default 0,
  ai_elo     integer not null default 1200, ai_wins integer not null default 0, ai_draws integer not null default 0, ai_losses integer not null default 0,
  ai_game    jsonb,                                             -- partai AI yang sedang berjalan
  created_at timestamptz not null default now()
);
create unique index if not exists chess_players_name  on public.chess_players(lower(name));
create unique index if not exists chess_players_email on public.chess_players(email);

create table if not exists public.chess_games (
  id        bigint generated always as identity primary key,
  mode      text not null check (mode in ('online','ai')),
  w_id      uuid references public.chess_players(id) on delete set null,   -- null = tamu / AI
  b_id      uuid references public.chess_players(id) on delete set null,
  w_name    text not null, b_name text not null,
  result    text not null check (result in ('w','b','draw')),
  reason    text not null,
  rated     boolean not null,
  w_elo     integer, b_elo integer,                             -- ELO sebelum partai
  w_diff    integer, b_diff integer,
  base_sec  integer not null, inc_sec integer not null,
  moves     text[] not null,
  ended_at  timestamptz not null default now()
);
create index if not exists chess_games_w on public.chess_games(w_id, ended_at desc);
create index if not exists chess_games_b on public.chess_games(b_id, ended_at desc);

alter table public.chess_players enable row level security;
alter table public.chess_games   enable row level security;
revoke all on public.chess_players, public.chess_games from anon, authenticated;
comment on table public.chess_players is 'Pemain catur /chess. Berisi email, token, dan kode masuk: jangan diberi policy baca. Akses hanya lewat fungsi chess_*.';
comment on table public.chess_games is 'Histori partai /chess yang diikuti pemain terdaftar.';

alter table public.chess_rooms
  add column if not exists w_player uuid references public.chess_players(id) on delete set null,
  add column if not exists b_player uuid references public.chess_players(id) on delete set null,
  add column if not exists rating jsonb;                        -- {"w":[1200,16],"b":[1200,-16]} atau {"skip":"alasan"}

-- ── Aturan catur di server (padanan chess/engine.js) ────────────────────────
-- Papan 0x88 dalam array: petak s ada di b[s+1]; 1..6 = p n b r q k, putih positif.
create or replace function public.chess_hit(b integer[], s integer, by_ integer) returns boolean
language plpgsql immutable set search_path = public as $$
declare d integer; x integer; p integer;
begin
  foreach d in array array[15, 17] loop x := s + d * by_; if x >= 0 and x & 136 = 0 and b[x+1] = by_ then return true; end if; end loop;
  foreach d in array array[-33,-31,-18,-14,14,18,31,33] loop x := s + d; if x >= 0 and x & 136 = 0 and b[x+1] = 2 * by_ then return true; end if; end loop;
  foreach d in array array[-17,-15,15,17,-16,-1,1,16] loop
    x := s + d;
    if x >= 0 and x & 136 = 0 and b[x+1] = 6 * by_ then return true; end if;
    while x >= 0 and x & 136 = 0 loop
      p := b[x+1] * by_;
      if p <> 0 then
        if p = 5 or p = (case when d in (-16,-1,1,16) then 4 else 3 end) then return true; end if;
        exit;
      end if;
      x := x + d;
    end loop;
  end loop;
  return false;
end $$;

-- Legalkah langkah f→t (promosi pr, 0 = tidak)? cas: 1 K, 2 Q, 4 k, 8 q; ep = petak en passant atau -1.
create or replace function public.chess_legal(b integer[], us integer, cas integer, ep integer, f integer, t integer, pr integer) returns boolean
language plpgsql immutable set search_path = public as $$
declare p integer := b[f+1] * us; q integer := b[t+1] * us; dr integer := (t >> 4) - (f >> 4); dc integer := (t & 7) - (f & 7); d integer; x integer; k integer;
begin
  if p <= 0 or q > 0 or f = t then return false; end if;
  if (p = 1 and t >> 4 in (0, 7)) <> (pr <> 0) or pr not in (0, 2, 3, 4, 5) then return false; end if;
  if p = 1 then
    if dc = 0 then
      if q <> 0 then return false; end if;
      if dr = -us then null;
      elsif dr = -2 * us and f >> 4 = (case us when 1 then 6 else 1 end) and b[f - 16 * us + 1] = 0 then null;
      else return false; end if;
    elsif abs(dc) = 1 and dr = -us then
      if q = 0 and t <> ep then return false; end if;
      if q = 0 then b[t + 16 * us + 1] := 0; end if;
    else return false; end if;
  elsif p = 2 then
    if abs(dr * dc) <> 2 then return false; end if;
  elsif p = 6 and abs(dc) = 2 and dr = 0 then                  -- rokade
    if f <> (case us when 1 then 116 else 4 end) or cas & (case when dc > 0 then 1 else 2 end * case us when 1 then 1 else 4 end) = 0 then return false; end if;
    if b[f + sign(dc)::integer + 1] <> 0 or q <> 0 or (dc < 0 and b[f - 3 + 1] <> 0) then return false; end if;
    if public.chess_hit(b, f, -us) or public.chess_hit(b, f + sign(dc)::integer, -us) then return false; end if;
  elsif p = 6 then
    if abs(dr) > 1 or abs(dc) > 1 then return false; end if;
  else
    if not ((p in (3, 5) and abs(dr) = abs(dc)) or (p in (4, 5) and (dr = 0 or dc = 0))) then return false; end if;
    d := sign(dr)::integer * 16 + sign(dc)::integer; x := f + d;
    while x <> t loop if b[x+1] <> 0 then return false; end if; x := x + d; end loop;
  end if;
  b[t+1] := b[f+1]; b[f+1] := 0;
  k := case when p = 6 then t else array_position(b, 6 * us) - 1 end;
  return not public.chess_hit(b, k, -us);
end $$;

-- Mainkan ulang partai. p_trust langkah pertama sudah pernah diperiksa.
-- Hasil: {ok, end: null|checkmate|stalemate|material|repetition|fifty, mat: materi putih − hitam}
create or replace function public.chess_replay(p_moves text[], p_trust integer default 0) returns jsonb
language plpgsql immutable set search_path = public as $$
declare
  b integer[] := array[-4,-2,-3,-5,-6,-3,-2,-4,0,0,0,0,0,0,0,0] || array_fill(-1, array[8]) || array_fill(0, array[72]) || array_fill(1, array[8]) || array_fill(0, array[8]) || array[4,2,3,5,6,3,2,4,0,0,0,0,0,0,0,0];
  us integer := 1; cas integer := 15; ep integer := -1; half integer := 0; keys text[] := '{}'; k text;
  u text; i integer := 0; f integer; t integer; pr integer; p integer; cap integer; s integer; d integer; x integer; ds integer[];
  free boolean := false; heavy integer := 0; knights integer := 0; lightb integer := 0; darkb integer := 0; mat integer := 0;
begin
  keys := array[array_to_string(b, '') || '1/15/-'];
  foreach u in array p_moves loop
    i := i + 1;
    if u !~ '^[a-h][1-8][a-h][1-8][qrbn]?$' then return jsonb_build_object('ok', false); end if;
    f := ascii(u) - 97 + (56 - ascii(substr(u, 2))) * 16;
    t := ascii(substr(u, 3)) - 97 + (56 - ascii(substr(u, 4))) * 16;
    pr := case substr(u, 5) when 'n' then 2 when 'b' then 3 when 'r' then 4 when 'q' then 5 else 0 end;
    if i > p_trust and not public.chess_legal(b, us, cas, ep, f, t, pr) then return jsonb_build_object('ok', false); end if;
    p := b[f+1] * us; cap := b[t+1];
    if p = 1 and t = ep then cap := -us; b[t + 16 * us + 1] := 0; end if;
    b[f+1] := 0; b[t+1] := us * case when pr > 0 then pr else p end;
    if p = 6 and t - f = 2 then b[t] := b[t+2]; b[t+2] := 0; end if;
    if p = 6 and t - f = -2 then b[t+2] := b[t-1]; b[t-1] := 0; end if;
    foreach s in array array[f, t] loop
      cas := cas & ~(case s when 112 then 2 when 116 then 3 when 119 then 1 when 0 then 8 when 4 then 12 when 7 then 4 else 0 end);
    end loop;
    ep := case when p = 1 and abs(t - f) = 32 then (f + t) / 2 else -1 end;
    us := -us;
    if cap <> 0 or p = 1 then half := 0; keys := '{}'; else half := half + 1; end if;
    -- En passant hanya membedakan posisi bila benar-benar bisa dimakan
    k := '-';
    if ep >= 0 then
      foreach d in array array[15, 17] loop
        x := ep + d * us;
        if x & 136 = 0 and b[x+1] = us and public.chess_legal(b, us, cas, ep, x, ep, 0) then k := ep::text; end if;
      end loop;
    end if;
    keys := keys || (array_to_string(b, '') || us || '/' || cas || '/' || k);
  end loop;

  for s in 0..119 loop
    continue when s & 136 <> 0 or b[s+1] = 0;
    p := abs(b[s+1]);
    mat := mat + sign(b[s+1])::integer * (array[1,3,3,5,9,0])[p];
    if p in (1, 4, 5) then heavy := heavy + 1; elsif p = 2 then knights := knights + 1;
    elsif p = 3 then if ((s >> 4) + s) & 1 = 1 then darkb := darkb + 1; else lightb := lightb + 1; end if; end if;
    -- Adakah langkah legal? (rokade tak perlu dicek: kalau bisa rokade, raja juga bisa geser satu)
    if not free and b[s+1] * us > 0 then
      ds := case p when 1 then array[-16*us, -32*us, -15*us, -17*us] when 2 then array[-33,-31,-18,-14,14,18,31,33]
                   when 3 then array[-17,-15,15,17] when 4 then array[-16,-1,1,16] else array[-17,-15,15,17,-16,-1,1,16] end;
      foreach d in array ds loop
        x := s + d;
        while x >= 0 and x & 136 = 0 loop
          if public.chess_legal(b, us, cas, ep, s, x, case when p = 1 and x >> 4 in (0, 7) then 5 else 0 end) then free := true; exit; end if;
          exit when p not in (3, 4, 5) or b[x+1] <> 0;
          x := x + d;
        end loop;
        exit when free;
      end loop;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'mat', mat, 'end', case
    when not free then case when public.chess_hit(b, array_position(b, 6 * us) - 1, -us) then 'checkmate' else 'stalemate' end
    when heavy = 0 and (knights + lightb + darkb <= 1 or (knights = 0 and (lightb = 0 or darkb = 0))) then 'material'
    when (select count(*) from unnest(keys) q where q = keys[cardinality(keys)]) >= 3 then 'repetition'
    when half >= 100 then 'fifty' end);
end $$;

-- ── ELO & histori ───────────────────────────────────────────────────────────
create or replace function public.chess_diff(p_elo integer, p_opp integer, p_score numeric) returns integer
language sql immutable set search_path = public as $$
  select greatest(100 - p_elo, round(32 * (p_score - 1 / (1 + power(10::numeric, (p_opp - p_elo) / 400.0))))::integer)
$$;

-- Dijalankan sekali setiap partai online selesai, apa pun sebabnya.
create or replace function public.chess_rate() returns trigger
language plpgsql security definer set search_path = public as $$
declare w public.chess_players; b public.chess_players; sc numeric; dw integer; db integer; skip text;
begin
  if new.w_player is null and new.b_player is null then return new; end if;
  perform 1 from public.chess_players where id in (new.w_player, new.b_player) order by id for update;
  select * into w from public.chess_players where id = new.w_player;
  select * into b from public.chess_players where id = new.b_player;
  skip := case
    when w.id is null or b.id is null then 'guest'
    when w.id = b.id then 'self'
    when cardinality(new.moves) < 4 then 'short'
    when (select count(*) from public.chess_games where rated and mode = 'online' and ended_at > now() - interval '24 hours'
          and ((w_id = w.id and b_id = b.id) or (w_id = b.id and b_id = w.id))) >= 10 then 'limit' end;
  if skip is null then
    sc := case new.result when 'w' then 1 when 'b' then 0 else 0.5 end;
    dw := public.chess_diff(w.elo, b.elo, sc); db := public.chess_diff(b.elo, w.elo, 1 - sc);
    update public.chess_players set elo = elo + dw, wins = wins + (sc = 1)::integer, draws = draws + (sc = 0.5)::integer, losses = losses + (sc = 0)::integer where id = w.id;
    update public.chess_players set elo = elo + db, wins = wins + (sc = 0)::integer, draws = draws + (sc = 0.5)::integer, losses = losses + (sc = 1)::integer where id = b.id;
    new.rating := jsonb_build_object('w', jsonb_build_array(w.elo, dw), 'b', jsonb_build_array(b.elo, db));
  else
    new.rating := jsonb_build_object('skip', skip);
  end if;
  if cardinality(new.moves) > 0 then
    insert into public.chess_games(mode, w_id, b_id, w_name, b_name, result, reason, rated, w_elo, b_elo, w_diff, b_diff, base_sec, inc_sec, moves)
    values ('online', w.id, b.id, coalesce(new.w_name, 'Pemain'), coalesce(new.b_name, 'Pemain'), new.result, new.reason, skip is null, w.elo, b.elo, dw, db, new.base_sec, new.inc_sec, new.moves);
  end if;
  return new;
end $$;
drop trigger if exists chess_rooms_rate on public.chess_rooms;
create trigger chess_rooms_rate before update on public.chess_rooms
  for each row when (old.status = 'playing' and new.status = 'ended') execute function public.chess_rate();

-- ── Fungsi room yang diperbarui (dari migration 23) ─────────────────────────
create or replace function public.chess_view(r public.chess_rooms, p_token uuid) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'code', r.code, 'status', r.status, 'game', r.game_no, 'you', public.chess_seat(r, p_token),
    'w', r.w_name, 'b', r.b_name, 'base', r.base_sec, 'inc', r.inc_sec,
    'w_ms', case when public.chess_turn(r) = 'w' then greatest(0, public.chess_left(r)) else r.w_ms end,
    'b_ms', case when public.chess_turn(r) = 'b' then greatest(0, public.chess_left(r)) else r.b_ms end,
    'moves', to_jsonb(r.moves), 'result', r.result, 'reason', r.reason,
    'w_elo', (select elo from public.chess_players where id = r.w_player), 'b_elo', (select elo from public.chess_players where id = r.b_player),
    'rated', coalesce(r.w_player <> r.b_player, false), 'rating', r.rating,
    'draw_offer', r.draw_offer, 'rematch', r.rematch,
    'w_away', extract(epoch from now() - r.w_seen)::integer,
    'b_away', extract(epoch from now() - r.b_seen)::integer)
$$;

-- Parameter baru p_player opsional, jadi halaman versi lama tetap bisa memanggilnya.
drop function if exists public.chess_create(text, integer, integer, text, text);
drop function if exists public.chess_join(text, text);
create or replace function public.chess_create(p_name text, p_base integer, p_inc integer, p_side text, p_invited text default null, p_player uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  r public.chess_rooms; tok uuid := gen_random_uuid(); side text; c text; rnd bytea; pl public.chess_players;
begin
  delete from public.chess_rooms where updated_at < now() - interval '3 days';
  -- Rem darurat terhadap banjir room; jauh di atas pemakaian wajar
  if (select count(*) from public.chess_rooms where created_at > now() - interval '10 minutes') >= 300 then
    raise exception 'Server sedang ramai. Coba lagi beberapa menit lagi.';
  end if;
  select * into pl from public.chess_players where token = p_player;
  if found then p_name := pl.name; end if;
  side := case when p_side in ('w','b') then p_side when random() < 0.5 then 'w' else 'b' end;
  loop
    rnd := uuid_send(gen_random_uuid());
    select string_agg(substr(abc, get_byte(rnd, i) % 32 + 1, 1), '') into c from generate_series(0, 5) i;
    exit when not exists (select 1 from public.chess_rooms where code = c);
  end loop;
  insert into public.chess_rooms(code, w_token, b_token, w_name, b_name, base_sec, inc_sec, w_ms, b_ms, w_seen, b_seen, invited_id, w_player, b_player)
  values (c, case when side = 'w' then tok end, case when side = 'b' then tok end,
          case when side = 'w' then public.chess_name(p_name) end, case when side = 'b' then public.chess_name(p_name) end,
          p_base, p_inc, p_base * 1000, p_base * 1000,
          case when side = 'w' then now() end, case when side = 'b' then now() end,
          nullif(left(upper(btrim(p_invited)), 16), ''),
          case when side = 'w' then pl.id end, case when side = 'b' then pl.id end)
  returning * into r;
  return public.chess_view(r, tok) || jsonb_build_object('token', tok);
end $$;

create or replace function public.chess_join(p_code text, p_name text, p_player uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.chess_rooms; tok uuid := gen_random_uuid(); pl public.chess_players;
begin
  select * into r from public.chess_rooms where code = upper(btrim(p_code)) for update;
  if not found then raise exception 'Room tidak ditemukan. Cek lagi kodenya.'; end if;
  if r.status <> 'waiting' then raise exception 'Room ini sudah penuh.'; end if;
  select * into pl from public.chess_players where token = p_player;
  if found then p_name := pl.name; end if;
  if r.w_token is null then
    update public.chess_rooms set w_token = tok, w_player = pl.id, w_name = public.chess_name(p_name), w_seen = now(), status = 'playing', turn_at = now(), updated_at = now() where code = r.code returning * into r;
  else
    update public.chess_rooms set b_token = tok, b_player = pl.id, b_name = public.chess_name(p_name), b_seen = now(), status = 'playing', turn_at = now(), updated_at = now() where code = r.code returning * into r;
  end if;
  return public.chess_view(r, tok) || jsonb_build_object('token', tok);
end $$;

-- p_end dari browser tidak dipakai lagi (server menghitung sendiri), tetap ada demi halaman versi lama.
create or replace function public.chess_move(p_code text, p_token uuid, p_ply integer, p_uci text, p_end text default null, p_battle boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.chess_rooms; me text; n integer; ms integer; chk jsonb;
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

  ms := public.chess_left(r);
  if r.base_sec > 0 and ms <= 0 then
    update public.chess_rooms set status = 'ended', reason = 'timeout', result = case me when 'w' then 'b' else 'w' end,
      w_ms = case me when 'w' then 0 else w_ms end, b_ms = case me when 'b' then 0 else b_ms end,
      draw_offer = null, updated_at = now() where code = r.code returning * into r;
    return public.chess_view(r, p_token);
  end if;
  -- Server memutuskan sendiri: langkah legal atau tidak, dan partai selesai atau belum.
  chk := public.chess_replay(r.moves || p_uci, n);
  if not (chk->>'ok')::boolean then raise exception 'Langkah itu tidak sesuai aturan catur.'; end if;
  p_end := chk->>'end';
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
        w_player = b_player, b_player = w_player, rating = null,
        moves = '{}', w_ms = base_sec * 1000, b_ms = base_sec * 1000, turn_at = now() where code = r.code;
    else
      update public.chess_rooms set rematch = me where code = r.code;
    end if;
  end if;
  -- Aksi yang sudah tidak berlaku (mis. dua klik) diabaikan; klien menerima keadaan terbaru
  update public.chess_rooms set updated_at = now() where code = r.code returning * into r;
  return public.chess_view(r, p_token);
end $$;

-- ── Akun ────────────────────────────────────────────────────────────────────
create or replace function public.chess_me(p_player uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', p.name, 'email', p.email, 'code', p.code,
    'elo', p.elo, 'wins', p.wins, 'draws', p.draws, 'losses', p.losses,
    'ai_elo', p.ai_elo, 'ai_wins', p.ai_wins, 'ai_draws', p.ai_draws, 'ai_losses', p.ai_losses)
  from public.chess_players p where p.token = p_player
$$;

create or replace function public.chess_register(p_name text, p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  nm text := btrim(left(btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]<>]', '', 'g'), '\s+', ' ', 'g')), 20)); em text := lower(btrim(coalesce(p_email, '')));
  rnd bytea := uuid_send(gen_random_uuid()); c text; tok uuid;
begin
  if length(nm) < 2 then raise exception 'Nama minimal 2 huruf.'; end if;
  if em !~ '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>.]{2,}$' or length(em) > 254 then raise exception 'Alamat email belum benar. Cek lagi.'; end if;
  if (select count(*) from public.chess_players where created_at > now() - interval '10 minutes') >= 200 then
    raise exception 'Pendaftaran sedang ramai. Coba lagi beberapa menit lagi.';
  end if;
  if exists (select 1 from public.chess_players where email = em) then raise exception 'Email ini sudah terdaftar. Pilih Masuk, lalu pakai kode masukmu.'; end if;
  if exists (select 1 from public.chess_players where lower(name) = lower(nm)) then raise exception 'Nama itu sudah dipakai. Coba nama lain.'; end if;
  -- Byte 6 dan 8 uuid v4 tidak sepenuhnya acak, jadi dilewati
  select string_agg(substr(abc, get_byte(rnd, i) % 32 + 1, 1), '') into c from unnest(array[0,1,2,3,4,5,9,10]) i;
  begin
    insert into public.chess_players(name, email, code) values (nm, em, c) returning token into tok;
  exception when unique_violation then raise exception 'Nama atau email itu baru saja terdaftar. Coba lagi.';
  end;
  return public.chess_me(tok) || jsonb_build_object('token', tok);
end $$;

create or replace function public.chess_login(p_email text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tok uuid;
begin
  select token into tok from public.chess_players
  where email = lower(btrim(p_email)) and code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then raise exception 'Email atau kode masuk tidak cocok.'; end if;
  return public.chess_me(tok) || jsonb_build_object('token', tok);
end $$;

-- ── Leaderboard & histori ───────────────────────────────────────────────────
-- Hanya pemain yang sudah punya partai berperingkat. Tidak memuat email atau id.
create or replace function public.chess_top(p_kind text, p_player uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  with x as (
    select name, token, case p_kind when 'ai' then ai_elo else elo end e, case p_kind when 'ai' then ai_wins else wins end w,
           case p_kind when 'ai' then ai_draws else draws end d, case p_kind when 'ai' then ai_losses else losses end l, created_at
    from public.chess_players),
  r as (select *, rank() over (order by e desc) rk, row_number() over (order by e desc, w desc, created_at) n from x where w + d + l > 0)
  select jsonb_build_object('total', (select count(*) from r), 'rows', coalesce((select jsonb_agg(
      jsonb_build_object('rank', rk, 'name', name, 'elo', e, 'w', w, 'd', d, 'l', l, 'me', coalesce(token = p_player, false)) order by n)
    from r where n <= 50 or token = p_player), '[]'::jsonb))
$$;

create or replace function public.chess_history(p_player uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('mode', g.mode, 'opp', case when g.w_id = p.id then g.b_name else g.w_name end, 'side', case when g.w_id = p.id then 'w' else 'b' end,
      'score', case when g.result = 'draw' then 'd' when (g.result = 'w') = (g.w_id is not distinct from p.id) then 'w' else 'l' end,
      'reason', g.reason, 'rated', g.rated, 'diff', case when g.w_id = p.id then g.w_diff else g.b_diff end,
      'n', cardinality(g.moves), 'at', g.ended_at) order by g.ended_at desc), '[]'::jsonb)
  from public.chess_players p
  cross join lateral (select * from public.chess_games where w_id = p.id or b_id = p.id order by ended_at desc limit 50) g
  where p.token = p_player
$$;

-- ── Partai lawan AI ─────────────────────────────────────────────────────────
create or replace function public.chess_ai_start(p_player uuid, p_level integer, p_side text, p_base integer, p_inc integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare g uuid := gen_random_uuid();
begin
  if p_level not between 100 and 2800 or p_side not in ('w','b') or p_base not between 0 and 7200 or p_inc not between 0 and 60 then raise exception 'Pengaturan partai tidak dikenal.'; end if;
  update public.chess_players set ai_game = jsonb_build_object('id', g, 'level', p_level, 'side', p_side, 'base', p_base, 'inc', p_inc, 'at', now()) where token = p_player;
  if not found then raise exception 'Akun tidak ditemukan. Masuk lagi.'; end if;
  return g;
end $$;

-- AI berjalan di browser, jadi yang bisa dijaga: langkah legal, hasil sesuai papan,
-- waktu masuk akal, dan satu partai hanya dihitung sekali. p_undo = tidak berperingkat.
create or replace function public.chess_ai_finish(p_player uuid, p_game uuid, p_moves text[], p_result text, p_reason text, p_undo boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.chess_players; g jsonb; chk jsonb; me text; n integer := coalesce(cardinality(p_moves), 0); won boolean; sc numeric; diff integer; secs numeric; ok boolean;
begin
  select * into p from public.chess_players where token = p_player for update;
  if not found then raise exception 'Akun tidak ditemukan. Masuk lagi.'; end if;
  g := p.ai_game;
  if g is null or (g->>'id')::uuid is distinct from p_game then raise exception 'Partai ini tidak tercatat di server.'; end if;
  if g ? 'done' then return g->'done'; end if;                  -- kiriman ulang karena jaringan putus
  if n not between 1 and 1000 or p_result not in ('w','b','draw') then raise exception 'Hasil partai tidak dikenal.'; end if;
  me := g->>'side'; won := p_result = me; secs := extract(epoch from now() - (g->>'at')::timestamptz);
  chk := public.chess_replay(p_moves);
  ok := (chk->>'ok')::boolean and secs >= n * 0.15 and case
    when chk->>'end' is not null then p_reason = chk->>'end' and p_result = case when p_reason = 'checkmate' then case when n % 2 = 1 then 'w' else 'b' end else 'draw' end
    when p_reason = 'resign' then p_result <> 'draw' and not won
    when p_reason = 'timeout' then p_result = case when n % 2 = 1 then 'w' else 'b' end and (g->>'base')::integer > 0 and (not won or secs >= (g->>'base')::integer * 0.8)
    when p_reason = 'agreement' then p_result = 'draw' and (p_undo or n >= 60 or (chk->>'mat')::integer * case me when 'w' then 1 else -1 end >= 3)
    else false end;
  if not coalesce(ok, false) then raise exception 'Hasil partai tidak bisa diverifikasi, jadi tidak dicatat.'; end if;

  if not p_undo and n >= 4 then
    sc := case when p_result = 'draw' then 0.5 when won then 1 else 0 end;
    diff := public.chess_diff(p.ai_elo, (g->>'level')::integer, sc);
  end if;
  insert into public.chess_games(mode, w_id, b_id, w_name, b_name, result, reason, rated, w_elo, b_elo, w_diff, b_diff, base_sec, inc_sec, moves)
  values ('ai', case me when 'w' then p.id end, case me when 'b' then p.id end,
    case me when 'w' then p.name else 'AI ' || (g->>'level') end, case me when 'b' then p.name else 'AI ' || (g->>'level') end,
    p_result, p_reason, diff is not null, case me when 'w' then p.ai_elo else (g->>'level')::integer end, case me when 'b' then p.ai_elo else (g->>'level')::integer end,
    case me when 'w' then diff end, case me when 'b' then diff end, (g->>'base')::integer, (g->>'inc')::integer, p_moves);
  g := g || jsonb_build_object('done', jsonb_build_object('elo', p.ai_elo, 'diff', diff));
  update public.chess_players set ai_game = g, ai_elo = ai_elo + coalesce(diff, 0),
    ai_wins = ai_wins + coalesce(sc = 1, false)::integer, ai_draws = ai_draws + coalesce(sc = 0.5, false)::integer, ai_losses = ai_losses + coalesce(sc = 0, false)::integer where id = p.id;
  return g->'done';
end $$;

revoke execute on function public.chess_hit(integer[], integer, integer) from public, anon, authenticated;
revoke execute on function public.chess_legal(integer[], integer, integer, integer, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.chess_replay(text[], integer) from public, anon, authenticated;
revoke execute on function public.chess_diff(integer, integer, numeric) from public, anon, authenticated;
revoke execute on function public.chess_rate() from public, anon, authenticated;
revoke execute on function public.chess_create(text, integer, integer, text, text, uuid) from public;
revoke execute on function public.chess_join(text, text, uuid) from public;
revoke execute on function public.chess_me(uuid) from public;
revoke execute on function public.chess_register(text, text) from public;
revoke execute on function public.chess_login(text, text) from public;
revoke execute on function public.chess_top(text, uuid) from public;
revoke execute on function public.chess_history(uuid) from public;
revoke execute on function public.chess_ai_start(uuid, integer, text, integer, integer) from public;
revoke execute on function public.chess_ai_finish(uuid, uuid, text[], text, text, boolean) from public;
grant execute on function public.chess_create(text, integer, integer, text, text, uuid) to anon, authenticated;
grant execute on function public.chess_join(text, text, uuid) to anon, authenticated;
grant execute on function public.chess_me(uuid) to anon, authenticated;
grant execute on function public.chess_register(text, text) to anon, authenticated;
grant execute on function public.chess_login(text, text) to anon, authenticated;
grant execute on function public.chess_top(text, uuid) to anon, authenticated;
grant execute on function public.chess_history(uuid) to anon, authenticated;
grant execute on function public.chess_ai_start(uuid, integer, text, integer, integer) to anon, authenticated;
grant execute on function public.chess_ai_finish(uuid, uuid, text[], text, text, boolean) to anon, authenticated;
notify pgrst, 'reload schema';
