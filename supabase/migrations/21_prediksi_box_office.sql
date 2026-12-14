-- ============================================================================
-- 21 · Prediksi Box Office — fase 1 (MVP internal)
-- Spesifikasi: docs/prediksi-box-office-spec.md
--
-- Poin murni ("Tiket"): tidak bisa dibeli, ditransfer, atau dicairkan.
-- Semua perubahan saldo/posisi HANYA lewat fungsi security definer di bawah;
-- tabel tidak punya policy INSERT/UPDATE/DELETE untuk klien.
--
-- Harga: LMSR biner. Satu saham membayar 100 Tiket jika benar.
--   C(qY,qN) = 100·b·ln(e^(qY/b) + e^(qN/b))
--   pY       = e^(qY/b) / (e^(qY/b) + e^(qN/b))
-- b dalam satuan saham (1 saham = 100 Tiket). b=25: modal 300 Tiket menggeser
-- harga ±6 poin di p=50%; rugi maksimal sistem per pasar 100·b·ln2 ≈ 1.733 Tiket.
-- (Diterapkan ke Supabase sebagai 21_prediksi_box_office + 21b/21c/21d.)
-- ============================================================================

-- ── Tabel ───────────────────────────────────────────────────────────────────
create table if not exists public.pm_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.pm_markets (
  id              bigint generated always as identity primary key,
  slug            text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,79}$'),
  question        text not null check (length(question) between 8 and 240),
  rules           text not null default '',
  template        text not null check (template in ('no1_date','no1_days','nat_days','custom')),
  params          jsonb not null default '{}'::jsonb,
  genre           text,
  b               double precision not null default 25 check (b between 5 and 400),
  q_yes           double precision not null default 0,
  q_no            double precision not null default 0,
  p_model         double precision check (p_model > 0 and p_model < 1),
  p_model_note    text,
  opens_at        timestamptz not null default now(),
  closes_at       timestamptz not null,
  resolve_by      date,
  status          text not null default 'open' check (status in ('open','resolved','void')),
  outcome         boolean,
  resolved_at     timestamptz,
  resolution_note text,
  volume          numeric(14,2) not null default 0,
  traders         integer not null default 0,
  created_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint pm_markets_close_after_open check (closes_at > opens_at or status <> 'open'),
  check ((status = 'resolved') = (outcome is not null))
);
create index if not exists pm_markets_status_close on public.pm_markets(status, closes_at);

create table if not exists public.pm_wallets (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  balance       numeric(14,2) not null default 0 check (balance >= 0),
  last_bonus_at timestamptz,
  created_at    timestamptz not null default now()
);

create table if not exists public.pm_positions (
  user_id    uuid not null references auth.users(id) on delete cascade,
  market_id  bigint not null references public.pm_markets(id) on delete cascade,
  shares_yes double precision not null default 0 check (shares_yes >= 0),
  shares_no  double precision not null default 0 check (shares_no >= 0),
  cost       numeric(14,2) not null default 0,   -- Tiket bersih: beli − jual
  payout     numeric(14,2),                      -- diisi saat resolve/void
  updated_at timestamptz not null default now(),
  primary key (user_id, market_id)
);
create index if not exists pm_positions_market on public.pm_positions(market_id);

create table if not exists public.pm_trades (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  market_id    bigint not null references public.pm_markets(id) on delete cascade,
  side         text not null check (side in ('yes','no')),
  shares       double precision not null,          -- + beli, − jual
  tiket        numeric(14,2) not null,             -- + dibayar, − diterima
  price_before double precision not null,          -- harga YA sebelum
  price_after  double precision not null,          -- harga YA sesudah
  p_model_at   double precision,
  created_at   timestamptz not null default now()
);
create index if not exists pm_trades_market_time on public.pm_trades(market_id, created_at);
create index if not exists pm_trades_user on public.pm_trades(user_id, created_at desc);

create table if not exists public.pm_ledger (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  market_id     bigint references public.pm_markets(id) on delete set null,
  kind          text not null check (kind in ('signup','bonus','trade','payout','refund')),
  amount        numeric(14,2) not null,
  balance_after numeric(14,2) not null,
  created_at    timestamptz not null default now()
);
create index if not exists pm_ledger_user on public.pm_ledger(user_id, created_at desc);

comment on table public.pm_markets is 'Prediksi Box Office: pasar biner LMSR (poin Tiket, tanpa nilai uang). Ubah hanya lewat fungsi pm_admin_*.';
comment on table public.pm_ledger  is 'Prediksi Box Office: setiap mutasi Tiket. Hanya ditambah, tidak pernah diubah.';

-- ── RLS: baca saja; tulis hanya lewat fungsi ────────────────────────────────
alter table public.pm_admins    enable row level security;
alter table public.pm_markets   enable row level security;
alter table public.pm_wallets   enable row level security;
alter table public.pm_positions enable row level security;
alter table public.pm_trades    enable row level security;
alter table public.pm_ledger    enable row level security;

drop policy if exists pm_markets_read   on public.pm_markets;
drop policy if exists pm_wallets_own    on public.pm_wallets;
drop policy if exists pm_positions_own  on public.pm_positions;
drop policy if exists pm_trades_own     on public.pm_trades;
drop policy if exists pm_ledger_own     on public.pm_ledger;
drop policy if exists pm_admins_own     on public.pm_admins;
create policy pm_markets_read  on public.pm_markets   for select to anon, authenticated using (true);
create policy pm_wallets_own   on public.pm_wallets   for select to authenticated using (user_id = auth.uid());
create policy pm_positions_own on public.pm_positions for select to authenticated using (user_id = auth.uid());
create policy pm_trades_own    on public.pm_trades    for select to authenticated using (user_id = auth.uid());
create policy pm_ledger_own    on public.pm_ledger    for select to authenticated using (user_id = auth.uid());
create policy pm_admins_own    on public.pm_admins    for select to authenticated using (user_id = auth.uid());

revoke insert, update, delete on public.pm_admins, public.pm_markets, public.pm_wallets,
  public.pm_positions, public.pm_trades, public.pm_ledger from anon, authenticated;
grant select on public.pm_markets to anon, authenticated;
grant select on public.pm_wallets, public.pm_positions, public.pm_trades, public.pm_ledger, public.pm_admins to authenticated;

-- ── Konstanta ekonomi (spec §2) ─────────────────────────────────────────────
create or replace function public.pm_const(k text) returns numeric
language sql immutable set search_path = public as $$
  select case k
    when 'signup'      then 1000
    when 'bonus'       then 100
    when 'bonus_below' then 2000
    when 'cap'         then 300     -- modal maksimal per pasar per orang
    when 'min_trade'   then 1
  end::numeric
$$;

-- ── Matematika LMSR ─────────────────────────────────────────────────────────
-- log-sum-exp stabil
create or replace function public.pm_lse(a double precision, b double precision) returns double precision
language sql immutable set search_path = public as $$
  select greatest(a,b) + ln(exp(a - greatest(a,b)) + exp(b - greatest(a,b)))
$$;

create or replace function public.pm_price(q_yes double precision, q_no double precision, b double precision) returns double precision
language sql immutable set search_path = public as $$
  select 1 / (1 + exp((q_no - q_yes) / b))
$$;

-- biaya (Tiket) untuk mengubah q (positif = bayar)
create or replace function public.pm_cost(qy0 double precision, qn0 double precision, qy1 double precision, qn1 double precision, b double precision) returns double precision
language sql immutable set search_path = public as $$
  select 100 * b * (public.pm_lse(qy1/b, qn1/b) - public.pm_lse(qy0/b, qn0/b))
$$;

-- jumlah saham sisi "s" yang didapat dengan membayar t Tiket
--   Δ = b·ln( e^(t/100b)·(e^(qs/b)+e^(qo/b)) − e^(qo/b) ) − qs
create or replace function public.pm_shares_for(qs double precision, qo double precision, b double precision, t double precision) returns double precision
language sql immutable set search_path = public as $$
  select b * (
      (t/(100*b) + public.pm_lse(qs/b, qo/b))
      + ln(1 - exp(qo/b - (t/(100*b) + public.pm_lse(qs/b, qo/b))))
    ) - qs
$$;

-- ── Helper akses ────────────────────────────────────────────────────────────
create or replace function public.pm_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.pm_admins where user_id = auth.uid())
$$;

create or replace function public.pm_require_user() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'Masuk dulu dengan akun Trekkr.' using errcode = '28000'; end if;
  return u;
end $$;

-- ── Dompet: buat saat pertama kali, bonus mingguan ──────────────────────────
-- Bonus hanya jika email terverifikasi, saldo < 2.000, dan ≥7 hari sejak bonus/daftar terakhir.
create or replace function public.pm_me() returns jsonb
language plpgsql volatile security definer set search_path = public, auth as $$
declare
  u uuid := public.pm_require_user();
  w public.pm_wallets;
  bonus numeric := 0;
  verified boolean;
begin
  select * into w from public.pm_wallets where user_id = u for update;
  if not found then
    insert into public.pm_wallets(user_id, balance, last_bonus_at)
      values (u, public.pm_const('signup'), now()) returning * into w;
    insert into public.pm_ledger(user_id, kind, amount, balance_after)
      values (u, 'signup', public.pm_const('signup'), w.balance);
  else
    select (email_confirmed_at is not null) into verified from auth.users where id = u;
    if coalesce(verified,false)
       and w.balance < public.pm_const('bonus_below')
       and coalesce(w.last_bonus_at, w.created_at) <= now() - interval '7 days' then
      bonus := public.pm_const('bonus');
      update public.pm_wallets set balance = balance + bonus, last_bonus_at = now()
        where user_id = u returning * into w;
      insert into public.pm_ledger(user_id, kind, amount, balance_after)
        values (u, 'bonus', bonus, w.balance);
    end if;
  end if;
  return jsonb_build_object('user_id', u, 'balance', w.balance, 'bonus', bonus,
    'next_bonus_at', coalesce(w.last_bonus_at, w.created_at) + interval '7 days',
    'is_admin', public.pm_is_admin());
end $$;

-- ── Beli ────────────────────────────────────────────────────────────────────
create or replace function public.pm_buy(p_market bigint, p_side text, p_tiket numeric) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  u uuid := public.pm_require_user();
  m public.pm_markets;
  w public.pm_wallets;
  pos public.pm_positions;
  t numeric := round(p_tiket, 2);
  d double precision;
  p0 double precision; p1 double precision;
  new_trader boolean;
begin
  if p_side not in ('yes','no') then raise exception 'Sisi harus yes atau no.'; end if;
  if t is null or t < public.pm_const('min_trade') then raise exception 'Minimal 1 Tiket.'; end if;

  select * into m from public.pm_markets where id = p_market for update;
  if not found then raise exception 'Pasar tidak ditemukan.'; end if;
  if m.status <> 'open' or now() < m.opens_at or now() >= m.closes_at then
    raise exception 'Pasar sudah ditutup.';
  end if;

  perform public.pm_me();  -- pastikan dompet ada
  select * into w from public.pm_wallets where user_id = u for update;
  if w.balance < t then raise exception 'Saldo Tiket tidak cukup (sisa %).', w.balance; end if;

  select * into pos from public.pm_positions where user_id = u and market_id = m.id for update;
  new_trader := not found;
  if coalesce(pos.cost,0) + t > public.pm_const('cap') then
    raise exception 'Batas modal per pasar % Tiket (sisa %).', public.pm_const('cap'),
      greatest(public.pm_const('cap') - coalesce(pos.cost,0), 0);
  end if;

  p0 := public.pm_price(m.q_yes, m.q_no, m.b);
  if p_side = 'yes' then
    d := public.pm_shares_for(m.q_yes, m.q_no, m.b, t);
    update public.pm_markets set q_yes = q_yes + d where id = m.id returning * into m;
  else
    d := public.pm_shares_for(m.q_no, m.q_yes, m.b, t);
    update public.pm_markets set q_no = q_no + d where id = m.id returning * into m;
  end if;
  p1 := public.pm_price(m.q_yes, m.q_no, m.b);
  if d is null or d <= 0 or d <> d then raise exception 'Gagal menghitung harga.'; end if;

  update public.pm_markets set volume = volume + t, traders = traders + (case when new_trader then 1 else 0 end)
    where id = m.id;

  insert into public.pm_positions(user_id, market_id, shares_yes, shares_no, cost)
    values (u, m.id, case when p_side='yes' then d else 0 end, case when p_side='no' then d else 0 end, t)
  on conflict (user_id, market_id) do update set
    shares_yes = pm_positions.shares_yes + excluded.shares_yes,
    shares_no  = pm_positions.shares_no  + excluded.shares_no,
    cost       = pm_positions.cost + excluded.cost,
    updated_at = now();

  update public.pm_wallets set balance = balance - t where user_id = u returning * into w;
  insert into public.pm_trades(user_id, market_id, side, shares, tiket, price_before, price_after, p_model_at)
    values (u, m.id, p_side, d, t, p0, p1, m.p_model);
  insert into public.pm_ledger(user_id, market_id, kind, amount, balance_after)
    values (u, m.id, 'trade', -t, w.balance);

  return jsonb_build_object('shares', d, 'tiket', t, 'price_before', p0, 'price_after', p1, 'balance', w.balance);
end $$;

-- ── Jual ────────────────────────────────────────────────────────────────────
create or replace function public.pm_sell(p_market bigint, p_side text, p_shares double precision) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  u uuid := public.pm_require_user();
  m public.pm_markets;
  w public.pm_wallets;
  pos public.pm_positions;
  have double precision;
  d double precision := p_shares;
  proceeds numeric;
  p0 double precision; p1 double precision;
begin
  if p_side not in ('yes','no') then raise exception 'Sisi harus yes atau no.'; end if;
  if d is null or d <= 0 then raise exception 'Jumlah saham tidak valid.'; end if;

  select * into m from public.pm_markets where id = p_market for update;
  if not found then raise exception 'Pasar tidak ditemukan.'; end if;
  if m.status <> 'open' or now() >= m.closes_at then raise exception 'Pasar sudah ditutup.'; end if;

  select * into pos from public.pm_positions where user_id = u and market_id = m.id for update;
  have := case when p_side='yes' then coalesce(pos.shares_yes,0) else coalesce(pos.shares_no,0) end;
  if d > have + 1e-9 then raise exception 'Saham % kamu hanya %.', upper(p_side), round(have::numeric, 2); end if;
  d := least(d, have);

  p0 := public.pm_price(m.q_yes, m.q_no, m.b);
  if p_side = 'yes' then
    proceeds := round((-public.pm_cost(m.q_yes, m.q_no, m.q_yes - d, m.q_no, m.b))::numeric, 2);
    update public.pm_markets set q_yes = q_yes - d, volume = volume + proceeds where id = m.id returning * into m;
    update public.pm_positions set shares_yes = greatest(shares_yes - d, 0), cost = cost - proceeds, updated_at = now()
      where user_id = u and market_id = m.id;
  else
    proceeds := round((-public.pm_cost(m.q_yes, m.q_no, m.q_yes, m.q_no - d, m.b))::numeric, 2);
    update public.pm_markets set q_no = q_no - d, volume = volume + proceeds where id = m.id returning * into m;
    update public.pm_positions set shares_no = greatest(shares_no - d, 0), cost = cost - proceeds, updated_at = now()
      where user_id = u and market_id = m.id;
  end if;
  p1 := public.pm_price(m.q_yes, m.q_no, m.b);

  update public.pm_wallets set balance = balance + proceeds where user_id = u returning * into w;
  insert into public.pm_trades(user_id, market_id, side, shares, tiket, price_before, price_after, p_model_at)
    values (u, m.id, p_side, -d, -proceeds, p0, p1, m.p_model);
  insert into public.pm_ledger(user_id, market_id, kind, amount, balance_after)
    values (u, m.id, 'trade', proceeds, w.balance);

  return jsonb_build_object('shares', -d, 'tiket', proceeds, 'price_before', p0, 'price_after', p1, 'balance', w.balance);
end $$;

-- ── Riwayat harga publik (tanpa identitas pemain) ───────────────────────────
create or replace function public.pm_series(p_market bigint)
returns table(t timestamptz, p double precision)
language sql stable security definer set search_path = public as $$
  select m.opens_at, public.pm_price(
           case when m.p_model is null then 0 else m.b * ln(greatest(least(m.p_model,.95),.05) / (1 - greatest(least(m.p_model,.95),.05))) end,
           0, m.b)
    from public.pm_markets m where m.id = p_market
  union all
  select tr.created_at, tr.price_after from public.pm_trades tr where tr.market_id = p_market
  order by 1
$$;

-- ── Admin ───────────────────────────────────────────────────────────────────
create or replace function public.pm_require_admin() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.pm_is_admin() then raise exception 'Khusus admin Prediksi.' using errcode = '42501'; end if;
  return auth.uid();
end $$;

create or replace function public.pm_admin_create(
  p_slug text, p_question text, p_rules text, p_template text, p_params jsonb,
  p_p_model double precision, p_p_model_note text, p_closes_at timestamptz,
  p_resolve_by date default null, p_b double precision default 25, p_genre text default null
) returns public.pm_markets
language plpgsql volatile security definer set search_path = public as $$
declare
  u uuid := public.pm_require_admin();
  b double precision := coalesce(p_b, 25);
  p double precision := greatest(least(coalesce(p_p_model, .5), .95), .05);
  m public.pm_markets;
begin
  insert into public.pm_markets(slug, question, rules, template, params, genre, b, q_yes, q_no,
      p_model, p_model_note, closes_at, resolve_by, created_by)
  values (lower(trim(p_slug)), trim(p_question), coalesce(p_rules,''), p_template, coalesce(p_params,'{}'::jsonb),
      nullif(trim(p_genre),''), b, b * ln(p/(1-p)), 0,
      p_p_model, nullif(trim(p_p_model_note),''), p_closes_at, p_resolve_by, u)
  returning * into m;
  return m;
end $$;

-- ubah teks/jadwal tanpa menyentuh harga
create or replace function public.pm_admin_update(
  p_market bigint, p_question text, p_rules text, p_closes_at timestamptz, p_resolve_by date,
  p_p_model double precision, p_p_model_note text
) returns public.pm_markets
language plpgsql volatile security definer set search_path = public as $$
declare m public.pm_markets;
begin
  perform public.pm_require_admin();
  update public.pm_markets set
    question = coalesce(nullif(trim(p_question),''), question),
    rules = coalesce(p_rules, rules),
    closes_at = coalesce(p_closes_at, closes_at),
    resolve_by = coalesce(p_resolve_by, resolve_by),
    p_model = coalesce(p_p_model, p_model),
    p_model_note = coalesce(nullif(trim(p_p_model_note),''), p_model_note)
  where id = p_market and status = 'open'
  returning * into m;
  if not found then raise exception 'Pasar tidak ada atau sudah selesai.'; end if;
  return m;
end $$;

create or replace function public.pm_admin_resolve(p_market bigint, p_outcome boolean, p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  m public.pm_markets;
  r record;
  pay numeric;
  n int := 0; total numeric := 0;
  bal numeric;
begin
  perform public.pm_require_admin();
  if p_outcome is null then raise exception 'Hasil wajib diisi.'; end if;
  select * into m from public.pm_markets where id = p_market for update;
  if not found then raise exception 'Pasar tidak ditemukan.'; end if;
  if m.status <> 'open' then raise exception 'Pasar sudah %.', m.status; end if;

  update public.pm_markets set status = 'resolved', outcome = p_outcome, resolved_at = now(),
    resolution_note = nullif(trim(p_note),''), closes_at = least(closes_at, now())
    where id = m.id;

  for r in select * from public.pm_positions where market_id = m.id for update loop
    pay := round((100 * case when p_outcome then r.shares_yes else r.shares_no end)::numeric, 2);
    update public.pm_positions set payout = pay, updated_at = now() where user_id = r.user_id and market_id = m.id;
    if pay > 0 then
      update public.pm_wallets set balance = balance + pay where user_id = r.user_id returning balance into bal;
      insert into public.pm_ledger(user_id, market_id, kind, amount, balance_after) values (r.user_id, m.id, 'payout', pay, bal);
      n := n + 1; total := total + pay;
    end if;
  end loop;
  return jsonb_build_object('paid_users', n, 'paid_tiket', total);
end $$;

-- batalkan: kembalikan modal bersih (tidak sampai saldo negatif)
create or replace function public.pm_admin_void(p_market bigint, p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  m public.pm_markets;
  r record;
  amt numeric; bal numeric;
  n int := 0;
begin
  perform public.pm_require_admin();
  select * into m from public.pm_markets where id = p_market for update;
  if not found then raise exception 'Pasar tidak ditemukan.'; end if;
  if m.status <> 'open' then raise exception 'Pasar sudah %.', m.status; end if;

  update public.pm_markets set status = 'void', resolved_at = now(), resolution_note = nullif(trim(p_note),''),
    closes_at = least(closes_at, now()) where id = m.id;

  for r in select p.*, w.balance from public.pm_positions p join public.pm_wallets w using (user_id)
           where p.market_id = m.id for update of p, w loop
    amt := greatest(r.cost, -r.balance);
    update public.pm_positions set payout = amt, updated_at = now() where user_id = r.user_id and market_id = m.id;
    if amt <> 0 then
      update public.pm_wallets set balance = balance + amt where user_id = r.user_id returning balance into bal;
      insert into public.pm_ledger(user_id, market_id, kind, amount, balance_after) values (r.user_id, m.id, 'refund', amt, bal);
      n := n + 1;
    end if;
  end loop;
  return jsonb_build_object('refunded_users', n);
end $$;

-- ── Hak eksekusi ────────────────────────────────────────────────────────────
revoke all on function public.pm_me(), public.pm_buy(bigint,text,numeric), public.pm_sell(bigint,text,double precision),
  public.pm_admin_create(text,text,text,text,jsonb,double precision,text,timestamptz,date,double precision,text),
  public.pm_admin_update(bigint,text,text,timestamptz,date,double precision,text),
  public.pm_admin_resolve(bigint,boolean,text), public.pm_admin_void(bigint,text),
  public.pm_require_user(), public.pm_require_admin(), public.pm_is_admin()
  from public, anon;
grant execute on function public.pm_me(), public.pm_buy(bigint,text,numeric), public.pm_sell(bigint,text,double precision),
  public.pm_admin_create(text,text,text,text,jsonb,double precision,text,timestamptz,date,double precision,text),
  public.pm_admin_update(bigint,text,text,timestamptz,date,double precision,text),
  public.pm_admin_resolve(bigint,boolean,text), public.pm_admin_void(bigint,text)
  to authenticated;
-- helper internal: hanya dipanggil dari dalam fungsi security definer (21d)
revoke execute on function public.pm_require_user(), public.pm_require_admin(), public.pm_is_admin() from authenticated;
grant execute on function public.pm_series(bigint), public.pm_price(double precision,double precision,double precision)
  to anon, authenticated;

-- Menjadikan seseorang admin Prediksi (jalankan manual di SQL Editor):
--   insert into public.pm_admins(user_id) values ('<uuid dari /prediksi/admin>');
