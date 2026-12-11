-- Foreign Key Exchange ($FKX) v2
-- Every table is a stock. Price = crowd pressure that fades back to a FAIR VALUE set by relationships.
--   fair = base × (1 + 0.10·marriages + 0.05·references) × orphan factor
--   moves are sized like a real market: news moves a table a few percent, played out over ~10 s, never a cliff
--   trades push price at once; news moves it for good; trends and a wiggle do the rest (no pull to fair)
--   swipes: ±0.3% and ±1 love; love ≥ marry_votes with ≥70% yes = marriage = a REAL foreign key in `sandbox`
--   IPO: any player lists one table per game (a real sandbox table) for a 250-coin fee; founder gets 5 shares
--   automatic news: marriage, divorce, IPO, volume spike, orphan warning, chaos every 90-150 s
-- All writes go through security-definer functions; RLS allows reads only.

create schema if not exists sandbox;
create schema if not exists private;

-- ---------------------------------------------------------------- sandbox: the listed companies (no FKs on purpose)
create table if not exists sandbox.users     (id bigint generated always as identity primary key, email text, name text, created_at text);
create table if not exists sandbox.orders    (id bigint generated always as identity primary key, user_id bigint, total text, status text);
create table if not exists sandbox.payments  (id bigint generated always as identity primary key, order_id bigint, amount text, provider text);
create table if not exists sandbox.products  (id bigint generated always as identity primary key, name text, price text, stock text);
create table if not exists sandbox.reviews   (id bigint generated always as identity primary key, product_id bigint, user_id bigint, stars text, body text);
create table if not exists sandbox.addresses (id bigint generated always as identity primary key, user_id bigint, city text, zip text);
create table if not exists sandbox.carts     (id bigint generated always as identity primary key, session_id text, updated_at text);
create table if not exists sandbox.coupons   (id bigint generated always as identity primary key, code text, pct text);

create table if not exists private.settings (id int primary key default 1 check (id = 1), host_pin text not null);
insert into private.settings (host_pin) values (lpad((floor(random() * 1000000))::int::text, 6, '0')) on conflict do nothing;

-- ---------------------------------------------------------------- game tables
create table if not exists public.market (
  id int primary key default 1 check (id = 1),
  status text not null default 'open',
  revealed boolean not null default false,
  marry_votes int not null default 10,          -- net love needed for a marriage
  bot_level int not null default 1,             -- 0 = no bots; bots trade and swipe each tick
  max_tables int not null default 20,
  last_tick timestamptz not null default now() - interval '1 minute',
  next_chaos_at timestamptz not null default now() + interval '2 minutes'
);
insert into public.market default values on conflict do nothing;

create table if not exists public.stocks (
  id text primary key,
  sym text not null,
  cols text[] not null,
  profile text not null,
  base numeric not null,
  fair numeric not null,
  price numeric not null,
  open numeric not null,
  high numeric not null,
  low numeric not null,
  volume int not null default 0,
  marriages int not null default 0,
  refs int not null default 0,                  -- live FKs that point AT this table
  listed_by uuid,
  listed_at timestamptz not null default now(),
  orphan_since timestamptz default now(),
  orphan_warned boolean not null default false,
  last_spike_at timestamptz,
  vol numeric not null default 1,               -- personality: how wild this table trades (0.6 to 2.4)
  shock numeric not null default 0,             -- news still to be priced in; released over ~10 s
  drift numeric not null default 0              -- mood: a trend that comes and goes
);
alter table public.stocks add column if not exists vol numeric not null default 1;
alter table public.stocks add column if not exists drift numeric not null default 0;
alter table public.stocks add column if not exists shock numeric not null default 0;
-- heat: busy and quiet spells (1 = normal); the noise is scaled by it
alter table public.stocks add column if not exists heat numeric not null default 1;
-- the house market maker (see "order book" below): half spread and mid move per share, both fixed per table
-- from its personality, never from recent volume; plus the house's own position, so its P&L can be audited
alter table public.stocks add column if not exists spread numeric not null default 0;
alter table public.stocks add column if not exists depth numeric not null default 0;
alter table public.stocks add column if not exists mm_inv int not null default 0;
alter table public.stocks add column if not exists mm_cash numeric not null default 0;
-- sentiment: the part of the price that comes from votes and swipes. It shows on the chart, fades back out
-- over about 15 s, and the house never pays it: the house quotes off price / (1 + sentiment).
alter table public.stocks add column if not exists sentiment numeric not null default 0;
-- the price one hour ago (or the oldest we have), for the 1-hour % change on the heatmap, the table and the phone
alter table public.stocks add column if not exists ref_price numeric;

-- one price per table per minute, kept 70 minutes: enough to know the price an hour ago
create table if not exists private.minutes (
  stock_id text not null,
  at timestamptz not null,
  price numeric not null,
  primary key (stock_id, at)
);
update public.stocks set spread = round(0.002 + 0.001 * vol, 4), depth = round(0.0012 + 0.0005 * vol, 4) where spread = 0;
update public.stocks set vol = round((0.6 + random() * 1.8)::numeric, 2) where vol = 1;

create table if not exists public.players (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 20),
  cash numeric not null default 1000,
  last_ipo_at timestamptz,
  created_at timestamptz not null default now()
);
-- house traders: null = a person; otherwise the bot's style (value, momentum or yolo). They trade with real cash and shares.
alter table public.players add column if not exists bot text;

create table if not exists public.holdings (
  player_id uuid references public.players on delete cascade,
  stock_id text references public.stocks on delete cascade,
  qty int not null default 0 check (qty >= 0),
  avg numeric not null default 0,
  primary key (player_id, stock_id)
);

create table if not exists public.trades (
  id bigint generated always as identity primary key,
  player_id uuid,
  who text not null,
  stock_id text not null,
  side text not null,
  qty int not null,
  price numeric not null,
  at timestamptz not null default now()
);
create index if not exists trades_stock_at on public.trades (stock_id, at desc);
alter table public.trades add column if not exists maker uuid;  -- the resting side of a fill; null = the house

-- resting limit orders. No money is reserved: cash or shares are checked when the order is hit.
create table if not exists public.orders (
  id bigint generated always as identity primary key,
  player_id uuid not null,
  who text not null,
  stock_id text not null,
  side text not null check (side in ('buy', 'sell')),
  price numeric not null check (price > 0),
  qty int not null check (qty between 1 and 50),
  filled int not null default 0,
  status text not null default 'open' check (status in ('open', 'filled', 'cancelled')),
  at timestamptz not null default now()
);
create index if not exists orders_book on public.orders (stock_id, side, price, id) where status = 'open';

create table if not exists public.ticks (
  id bigint generated always as identity primary key,
  stock_id text not null,
  price numeric not null,
  fair numeric not null,
  volume int not null default 0,
  at timestamptz not null default now()
);
create index if not exists ticks_at on public.ticks (at);

create table if not exists public.pairs (
  a text not null, b text not null,             -- a < b
  fk_from text, fk_col text, fk_to text,
  compat int not null,
  yes int not null default 0,
  no int not null default 0,
  love int not null default 0,
  status text not null default 'single',        -- single | married
  love_at_marriage int,
  married_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b)
);

create table if not exists public.swipes (
  player_id uuid not null,
  a text not null, b text not null,
  vote boolean not null,
  at timestamptz not null default now(),
  primary key (player_id, a, b)
);

create table if not exists public.marriages (
  id bigint generated always as identity primary key,
  a text not null, b text not null,
  fk_from text, fk_to text, constraint_name text,
  sql text not null,
  applied boolean not null default false,
  at timestamptz not null default now(),
  divorced_at timestamptz
);

create table if not exists public.news (
  id bigint generated always as identity primary key,
  kind text not null,                           -- marriage | divorce | ipo | spike | orphan | chaos | excuse | info
  syms text[] not null default '{}',
  headline text not null,
  believe int not null default 0,
  doubt int not null default 0,
  at timestamptz not null default now()
);

create table if not exists public.news_votes (
  news_id bigint references public.news on delete cascade,
  player_id uuid,
  primary key (news_id, player_id)
);

do $$
declare t text;
begin
  foreach t in array array['market','stocks','players','holdings','trades','ticks','pairs','swipes','marriages','news','news_votes','orders'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists read_all on public.%I', t);
    execute format('create policy read_all on public.%I for select to anon, authenticated using (true)', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- helpers
create or replace function private.pick(arr text[]) returns text language sql volatile as
$$ select arr[1 + floor(random() * array_length(arr, 1))::int] $$;

create or replace function private.singular(t text) returns text language sql immutable as
$$ select case when t like '%sses' then left(t, -2) when t like '%ies' then left(t, -3) || 'y' when t like '%s' then left(t, -1) else t end $$;

-- a market-wide shock hits each table a bit differently
create or replace function private.jitter(x numeric) returns numeric language sql volatile as
$$ select x * (0.6 + random() * 0.8)::numeric $$;

create or replace function private.news(p_kind text, p_syms text[], p_headline text) returns void
language sql security definer set search_path = public as
$$ insert into news (kind, syms, headline) values (p_kind, p_syms, p_headline) $$;

-- move a price by pct (0.25 = +25%); fair is untouched, so the move fades unless fair backs it
create or replace function private.move(p_stock text, p_pct numeric, p_vol int default 0) returns void
language plpgsql security definer set search_path = public as $$
declare np numeric;
begin
  update stocks set
    price = greatest(0.5, round(price * (1 + p_pct), 2)),
    high = greatest(high, greatest(0.5, round(price * (1 + p_pct), 2))),
    low = least(low, greatest(0.5, round(price * (1 + p_pct), 2))),
    volume = volume + p_vol
  where id = p_stock returning price into np;
  if np is not null then
    insert into ticks (stock_id, price, fair, volume) select id, price, fair, p_vol from stocks where id = p_stock;
  end if;
end $$;

-- news: queue a move that the heartbeat releases over ~10 seconds (a run of candles, not one cliff)
create or replace function private.shock(p_stock text, p_pct numeric) returns void
language sql security definer set search_path = public as
$$ update stocks set shock = shock + p_pct where id = p_stock $$;

-- crowd mood from a vote or a swipe: moves the chart now, fades back out, never paid by the house
create or replace function private.mood(p_stock text, p_pct numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.move(p_stock, p_pct, 0);
  update stocks set sentiment = round((1 + sentiment) * (1 + p_pct) - 1, 6) where id = p_stock;
end $$;

-- fair value from relationships
-- once a minute: snapshot every price, forget snapshots older than 70 minutes, refresh ref_price
create or replace function private.minute_bar() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from private.minutes where at = date_trunc('minute', now())) then return; end if;
  insert into private.minutes (stock_id, at, price) select id, date_trunc('minute', now()), price from stocks
  on conflict do nothing;
  delete from private.minutes where at < now() - interval '70 minutes';
  -- dividends: each share pays its holder 0.25% of its table's book value an hour, a slice every minute,
  -- paid by the house (booked in mm_cash). The slow, real reason a cheap table is worth owning.
  update players p set cash = round(p.cash + d.amt, 4)
  from (select h.player_id, sum(h.qty * s.fair * 0.0025 / 60) amt from holdings h join stocks s on s.id = h.stock_id
        where h.qty > 0 group by 1) d
  where p.id = d.player_id;
  update stocks s set mm_cash = round(s.mm_cash - d.q * s.fair * 0.0025 / 60, 4)
  from (select stock_id, sum(qty) q from holdings where qty > 0 group by 1) d
  where s.id = d.stock_id;
  update stocks s set ref_price = coalesce(
    (select m.price from private.minutes m where m.stock_id = s.id and m.at <= now() - interval '60 minutes' order by m.at desc limit 1),
    (select m.price from private.minutes m where m.stock_id = s.id order by m.at limit 1),
    s.open)
  where true;
end $$;

create or replace function private.recompute_fair(p_stock text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update stocks set fair = round(base * (1 + 0.10 * marriages + 0.05 * refs) *
    case when marriages = 0 and orphan_since < now() - interval '2 minutes'
      then greatest(0.75, 1 - 0.01 * extract(epoch from (now() - orphan_since - interval '2 minutes')) / 60)
      else 1 end, 2)
  where id = p_stock;
end $$;

create or replace function private.check_pin(p_pin text) returns void language plpgsql security definer as $$
begin
  if not exists (select 1 from private.settings where host_pin = p_pin) then raise exception 'bad host pin'; end if;
end $$;

create or replace function private.fk_for(x text, y text, out fk_from text, out fk_col text, out fk_to text)
language plpgsql stable as $$
begin
  if exists (select 1 from information_schema.columns c where c.table_schema = 'sandbox' and c.table_name = x and c.column_name = private.singular(y) || '_id') then
    fk_from := x; fk_col := private.singular(y) || '_id'; fk_to := y;
  elsif exists (select 1 from information_schema.columns c where c.table_schema = 'sandbox' and c.table_name = y and c.column_name = private.singular(x) || '_id') then
    fk_from := y; fk_col := private.singular(x) || '_id'; fk_to := x;
  end if;
end $$;

-- ten minutes of made-up history ending at today's price, so every chart starts with its own shape:
-- a random walk sized by the table's volatility, with busy and quiet spells and the odd big candle (no patterns)
create or replace function private.backfill(p_stock text) returns void
language plpgsql security definer set search_path = public as $$
declare v numeric; p numeric; n int := 600; w float8 := 0; sig float8; base float8; z float8; ws float8[] := '{}'; tr float8 := 0;
begin
  select vol, price into v, p from stocks where id = p_stock;
  delete from ticks where stock_id = p_stock;
  base := 0.0008 * v; sig := base;
  for i in 1..n loop
    z := (random() + random() + random() + random() - 2) * 1.73;           -- roughly normal
    if random() < 0.01 then z := z * 2.5; end if;                           -- the odd bigger candle
    sig := 0.97 * sig + 0.03 * base * (1 + 2.5 * abs(z));                   -- busy spells and quiet spells
    if random() < 0.012 then tr := (case when random() < 0.5 then 1 else -1 end) * (0.0001 + random() * 0.0005) * v; end if;  -- a new trend
    w := w + sig * z + tr;
    ws := ws || w;
  end loop;
  insert into ticks (stock_id, price, fair, volume, at)
  select p_stock, greatest(0.5, round((p * exp(ws[i] - ws[n]))::numeric, 2)), p,
         0, now() - (n - i) * interval '1 second'
  from generate_series(1, n) i;
  update stocks s set high = greatest(s.high, t.hi), low = least(s.low, t.lo), open = t.first
  from (select max(price) hi, min(price) lo, (array_agg(price order by id))[1] first from ticks where stock_id = p_stock) t
  where s.id = p_stock;
end $$;

-- ---------------------------------------------------------------- listing (IPO)
create or replace function private.list(p_name text, p_by uuid) returns numeric
language plpgsql security definer set search_path = public as $$
declare cols text[]; p numeric;
begin
  select array_agg(column_name::text order by ordinal_position) into cols
  from information_schema.columns where table_schema = 'sandbox' and table_name = p_name;
  p := round((40 + 8 * array_length(cols, 1) + random() * 20)::numeric, 2);
  insert into stocks (id, sym, cols, profile, base, fair, price, open, high, low, listed_by, vol)
  values (p_name, '$' || upper(p_name), cols,
    format(private.pick(array[
      '%s here. %s columns, zero commitments. Looking for someone to reference me.',
      '%s, %s columns, great primary key. Swipe right if you have a matching _id.',
      'Hi, I''m %s. %s columns of pure potential. Not looking for anything nullable.',
      '%s (%s cols). My ex was a CSV file. Ready for something relational.'
    ]), p_name, array_length(cols, 1)),
    p, p, p, p, p, p, p_by, round((0.6 + random() * 1.8)::numeric, 2))
  on conflict (id) do nothing;
  update stocks set spread = round(0.002 + 0.001 * vol, 4), depth = round(0.0012 + 0.0005 * vol, 4) where id = p_name;
  update stocks set ref_price = coalesce(ref_price, open) where id = p_name;
  perform private.backfill(p_name);
  return p;
end $$;

create or replace function public.list_table(p_name text, p_cols text[]) returns void
language plpgsql security definer set search_path = public as $$
declare me players; c text; ddl text := 'id bigint generated always as identity primary key'; p numeric;
begin
  select * into me from players where id = auth.uid();
  if me.id is null then raise exception 'join first'; end if;
  p_name := lower(trim(p_name));
  if p_name !~ '^[a-z][a-z0-9_]{1,23}$' then raise exception 'name: 2-24 chars, a-z 0-9 _'; end if;
  if exists (select 1 from information_schema.tables where table_schema = 'sandbox' and table_name = p_name) then raise exception '% is already listed', p_name; end if;
  if (select count(*) from stocks) >= (select max_tables from market) then raise exception 'the exchange is full'; end if;
  if me.last_ipo_at is not null then raise exception 'one listing per player'; end if;
  if me.cash < 250 then raise exception 'listing costs 250 coins; you have %', round(me.cash); end if;
  if coalesce(array_length(p_cols, 1), 0) not between 1 and 8 then raise exception '1 to 8 columns'; end if;
  foreach c in array p_cols loop
    c := lower(trim(c));
    if c !~ '^[a-z][a-z0-9_]{0,30}$' or c = 'id' then raise exception 'bad column name: %', c; end if;
    ddl := ddl || format(', %I %s', c, case when c like '%\_id' then 'bigint' else 'text' end);
  end loop;
  execute format('create table sandbox.%I (%s)', p_name, ddl);
  p := private.list(p_name, me.id);
  update players set last_ipo_at = now(), cash = cash - 250 where id = me.id;  -- listing fee
  insert into holdings (player_id, stock_id, qty, avg) values (me.id, p_name, 5, p);
  perform private.news('ipo', array[p_name], format('IPO: @%s paid 250 to list $%s (%s). Opens at %s. Founder gets 5 shares.',
    me.name, upper(p_name), array_to_string(p_cols, ' · '), p));
end $$;

-- ---------------------------------------------------------------- players and trading
create or replace function public.join_game(p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  insert into players (id, name) values (auth.uid(), left(trim(p_name), 20))
  on conflict (id) do update set name = excluded.name;
end $$;

-- ---------------------------------------------------------------- order book
-- Every trade meets either another player's resting order or the house market maker.
--   The house quotes any size, one share at a time, around stocks.price (its mid):
--     ask = ceil(mid * (1 + h + max(shock, 0)))   bid = floor(mid * (1 - h - max(-shock, 0)))   (cents, against the taker)
--     h = max(depth, spread * heat): the half spread, never below the per-share move
--   Each share the house sells lifts the mid by (1 + depth); each share it buys divides it by (1 + depth).
--   depth and spread are fixed per table, so the mid depends only on the house's NET shares: any round trip
--   gets back what it paid on the curve and loses the spread on every share. No volume term, no cap.
--   News still being priced in (shock) is already in the quote, so nobody buys at the old price.
--   Votes and swipes (sentiment) are left out of the quote: they move the chart for a moment, not the house.
--   Players' resting orders get priority over the house at an equal or better price; they fill at their own
--   price and do not move the mid. One global advisory lock (4242) serialises all trading and the tick.

create or replace function private.half_spread(st public.stocks) returns numeric language sql immutable as
$$ select greatest(st.depth, st.spread * st.heat) $$;

create or replace function private.house_ask(st public.stocks, p_mid numeric) returns numeric language sql immutable as
$$ select greatest(0.01, ceil(p_mid / (1 + st.sentiment) * (1 + private.half_spread(st) + greatest(st.shock, 0)) * 100) / 100) $$;

create or replace function private.house_bid(st public.stocks, p_mid numeric) returns numeric language sql immutable as
$$ select greatest(0.01, floor(p_mid / (1 + st.sentiment) * (1 - private.half_spread(st) - greatest(-st.shock, 0)) * 100) / 100) $$;

-- move p_n shares for p_cost coins in total; a null player is the house (stocks.mm_inv, mm_cash)
create or replace function private.xfer(p_buyer uuid, p_seller uuid, p_stock text, p_n int, p_cost numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_buyer is null then
    update stocks set mm_inv = mm_inv + p_n, mm_cash = mm_cash - p_cost where id = p_stock;
  else
    update players set cash = cash - p_cost where id = p_buyer;
    insert into holdings (player_id, stock_id, qty, avg) values (p_buyer, p_stock, p_n, round(p_cost / p_n, 2))
    on conflict (player_id, stock_id) do update
      set avg = round((holdings.avg * holdings.qty + p_cost) / (holdings.qty + p_n), 2), qty = holdings.qty + p_n;
  end if;
  if p_seller is null then
    update stocks set mm_inv = mm_inv - p_n, mm_cash = mm_cash + p_cost where id = p_stock;
  else
    update players set cash = cash + p_cost where id = p_seller;
    update holdings set qty = qty - p_n where player_id = p_seller and stock_id = p_stock;
  end if;
end $$;

-- the matching engine: p_qty > 0 buys, < 0 sells, up to p_limit (null = market). Returns shares filled.
-- Stops early when the taker runs out of cash or shares, or the next price is past the limit.
create or replace function private.take(p_player uuid, p_stock text, p_qty int, p_limit numeric default null) returns int
language plpgsql security definer set search_path = public as $$
declare st stocks; me players; mid numeric; buy boolean := p_qty > 0; left_ int := abs(p_qty);
  px numeric; o orders; n int; mk numeric; held int; wallet numeric; hq int := 0; hcost numeric := 0; done_ int := 0;
begin
  select * into st from stocks where id = p_stock for update;
  if st.id is null then raise exception 'unknown stock'; end if;
  select * into me from players where id = p_player for update;
  if me.id is null then raise exception 'join first'; end if;
  mid := st.price; wallet := me.cash;
  select qty into held from holdings where player_id = p_player and stock_id = p_stock;
  held := coalesce(held, 0);
  -- a founder's 5 free shares unlock 5 minutes after the listing
  if st.listed_by = p_player and st.listed_at > now() - interval '5 minutes' then held := greatest(0, held - 5); end if;

  while left_ > 0 loop
    if buy then
      px := private.house_ask(st, mid);
      o := null;
      select * into o from orders where stock_id = p_stock and side = 'sell' and status = 'open' and player_id <> p_player
        order by price, id limit 1;
      if o.id is not null and o.price <= px then                       -- a player's ask beats or ties the house
        exit when p_limit is not null and o.price > p_limit;
        select qty into n from holdings where player_id = o.player_id and stock_id = p_stock;
        n := least(left_, o.qty - o.filled, coalesce(n, 0));
        if n <= 0 then update orders set status = 'cancelled' where id = o.id; continue; end if;  -- seller no longer has them
        n := least(n, floor(wallet / o.price)::int);
        exit when n <= 0;
        perform private.xfer(p_player, o.player_id, p_stock, n, n * o.price);
        update orders set filled = filled + n, status = case when filled + n >= qty then 'filled' else 'open' end where id = o.id;
        insert into trades (player_id, who, stock_id, side, qty, price, maker) values (p_player, me.name, p_stock, 'BUY', n, o.price, o.player_id);
        wallet := wallet - n * o.price;
      else                                                               -- one share from the house
        exit when p_limit is not null and px > p_limit;
        exit when wallet < px;
        n := 1; hq := hq + 1; hcost := hcost + px; wallet := wallet - px;
        mid := mid * (1 + st.depth);
      end if;
    else
      exit when held <= 0;
      px := private.house_bid(st, mid);
      o := null;
      select * into o from orders where stock_id = p_stock and side = 'buy' and status = 'open' and player_id <> p_player
        order by price desc, id limit 1;
      if o.id is not null and o.price >= px then                       -- a player's bid beats or ties the house
        exit when p_limit is not null and o.price < p_limit;
        select cash into mk from players where id = o.player_id;
        n := least(left_, held, o.qty - o.filled, floor(coalesce(mk, 0) / o.price)::int);
        if n <= 0 then update orders set status = 'cancelled' where id = o.id; continue; end if;  -- buyer can't pay any more
        perform private.xfer(o.player_id, p_player, p_stock, n, n * o.price);
        update orders set filled = filled + n, status = case when filled + n >= qty then 'filled' else 'open' end where id = o.id;
        insert into trades (player_id, who, stock_id, side, qty, price, maker) values (p_player, me.name, p_stock, 'SELL', n, o.price, o.player_id);
        held := held - n;
      else                                                               -- one share to the house
        exit when p_limit is not null and px < p_limit;
        n := 1; hq := hq + 1; hcost := hcost + px; held := held - 1;
        mid := mid / (1 + st.depth);
      end if;
    end if;
    left_ := left_ - n; done_ := done_ + n;
  end loop;

  if hq > 0 then
    if buy then perform private.xfer(p_player, null, p_stock, hq, hcost);
    else perform private.xfer(null, p_player, p_stock, hq, hcost); end if;
    insert into trades (player_id, who, stock_id, side, qty, price) values (p_player, me.name, p_stock, case when buy then 'BUY' else 'SELL' end, hq, round(hcost / hq, 2));
  end if;
  if done_ > 0 then
    update stocks set price = round(mid, 4), high = greatest(high, round(mid, 2)), low = least(low, round(mid, 2)), volume = volume + done_
    where id = p_stock;
    insert into ticks (stock_id, price, fair, volume) select id, round(price, 2), fair, done_ from stocks where id = p_stock;
  end if;
  return done_;
end $$;

-- a limit order: take what is on offer up to p_price, rest the remainder. Returns the order id.
create or replace function private.place(p_player uuid, p_stock text, p_side text, p_price numeric, p_qty int) returns bigint
language plpgsql security definer set search_path = public as $$
declare me players; got int; oid bigint;
begin
  if p_side not in ('buy', 'sell') then raise exception 'side is buy or sell'; end if;
  if p_qty is null or p_qty not between 1 and 50 then raise exception 'qty must be 1..50'; end if;
  p_price := round(p_price, 2);
  if p_price is null or p_price <= 0 then raise exception 'price must be above 0'; end if;
  select * into me from players where id = p_player;
  if me.id is null then raise exception 'join first'; end if;
  if not exists (select 1 from stocks where id = p_stock) then raise exception 'unknown stock'; end if;
  if (select count(*) from orders where player_id = p_player and status = 'open') >= 20 then raise exception 'at most 20 open orders'; end if;
  got := private.take(p_player, p_stock, case when p_side = 'buy' then p_qty else -p_qty end, p_price);
  insert into orders (player_id, who, stock_id, side, price, qty, filled, status)
  values (p_player, me.name, p_stock, p_side, p_price, p_qty, got, case when got >= p_qty then 'filled' else 'open' end)
  returning id into oid;
  return oid;
end $$;

-- the house fills resting orders the market has moved through (once per tick, at most 60 shares a table)
create or replace function private.sweep(p_stock text) returns void
language plpgsql security definer set search_path = public as $$
declare st stocks; mid numeric; o orders; mk numeric; n int := 0; vol_ int := 0;
begin
  select * into st from stocks where id = p_stock for update;
  mid := st.price;
  while n < 60 loop
    o := null;
    select * into o from orders where stock_id = p_stock and side = 'buy' and status = 'open' order by price desc, id limit 1;
    if o.id is not null and o.price >= private.house_ask(st, mid) then
      select cash into mk from players where id = o.player_id;
      if coalesce(mk, 0) < o.price then update orders set status = 'cancelled' where id = o.id; continue; end if;
      perform private.xfer(o.player_id, null, p_stock, 1, o.price);
      update orders set filled = filled + 1, status = case when filled + 1 >= qty then 'filled' else 'open' end where id = o.id;
      insert into trades (player_id, who, stock_id, side, qty, price) values (o.player_id, o.who, p_stock, 'BUY', 1, o.price);
      mid := mid * (1 + st.depth); n := n + 1; continue;
    end if;
    o := null;
    select * into o from orders where stock_id = p_stock and side = 'sell' and status = 'open' order by price, id limit 1;
    if o.id is not null and o.price <= private.house_bid(st, mid) then
      select qty into mk from holdings where player_id = o.player_id and stock_id = p_stock;
      if coalesce(mk, 0) < 1 then update orders set status = 'cancelled' where id = o.id; continue; end if;
      perform private.xfer(null, o.player_id, p_stock, 1, o.price);
      update orders set filled = filled + 1, status = case when filled + 1 >= qty then 'filled' else 'open' end where id = o.id;
      insert into trades (player_id, who, stock_id, side, qty, price) values (o.player_id, o.who, p_stock, 'SELL', 1, o.price);
      mid := mid / (1 + st.depth); n := n + 1; continue;
    end if;
    exit;
  end loop;
  if n > 0 then
    update stocks set price = round(mid, 4), high = greatest(high, round(mid, 2)), low = least(low, round(mid, 2)), volume = volume + n where id = p_stock;
    insert into ticks (stock_id, price, fair, volume) select id, round(price, 2), fair, n from stocks where id = p_stock;
  end if;
end $$;

-- market order: qty > 0 buys, qty < 0 sells. Fills in full or not at all.
create or replace function public.trade(p_stock text, p_qty int) returns void
language plpgsql security definer set search_path = public as $$
declare me players; held int;
begin
  if p_qty is null or p_qty = 0 or abs(p_qty) > 50 then raise exception 'qty must be 1..50'; end if;
  perform pg_advisory_xact_lock(4242);
  select * into me from players where id = auth.uid();
  if me.id is null then raise exception 'join first'; end if;
  if (select status from market) <> 'open' then raise exception 'market closed'; end if;
  if not exists (select 1 from stocks where id = p_stock) then raise exception 'unknown stock'; end if;
  if p_qty < 0 then
    select qty into held from holdings where player_id = me.id and stock_id = p_stock;
    if coalesce(held, 0) < -p_qty then raise exception 'not enough shares'; end if;
    if exists (select 1 from stocks where id = p_stock and listed_by = me.id and listed_at > now() - interval '5 minutes')
       and coalesce(held, 0) - 5 < -p_qty then raise exception 'founder shares unlock 5 minutes after listing'; end if;
  end if;
  if private.take(me.id, p_stock, p_qty, null) < abs(p_qty) then
    raise exception '%', case when p_qty > 0 then 'not enough cash' else 'founder shares unlock 5 minutes after listing' end;
  end if;
end $$;

create or replace function public.place_order(p_stock text, p_side text, p_price numeric, p_qty int) returns bigint
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(4242);
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if (select status from market) <> 'open' then raise exception 'market closed'; end if;
  return private.place(auth.uid(), p_stock, p_side, p_price, p_qty);
end $$;

create or replace function public.cancel_order(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(4242);
  update orders set status = 'cancelled' where id = p_id and player_id = auth.uid() and status = 'open';
  if not found then raise exception 'no such open order'; end if;
end $$;

-- the book a trader sees: players' orders summed by price, plus the house in blocks of 5 shares
create or replace function public.book(p_stock text, p_levels int default 5)
returns table (side text, price numeric, qty int, house boolean)
language plpgsql stable security definer set search_path = public as $$
declare st stocks; k int; lv int := least(greatest(coalesce(p_levels, 5), 1), 20);
begin
  select * into st from stocks s where s.id = p_stock;
  if st.id is null then return; end if;
  return query
    (select o.side, o.price, sum(o.qty - o.filled)::int, false from orders o
     where o.stock_id = p_stock and o.status = 'open' and o.side = 'sell' group by o.side, o.price order by o.price limit lv)
    union all
    (select o.side, o.price, sum(o.qty - o.filled)::int, false from orders o
     where o.stock_id = p_stock and o.status = 'open' and o.side = 'buy' group by o.side, o.price order by o.price desc limit lv);
  for k in 0..lv - 1 loop
    side := 'sell'; price := private.house_ask(st, st.price * power(1 + st.depth, 5 * k)); qty := 5; house := true; return next;
    side := 'buy'; price := private.house_bid(st, st.price / power(1 + st.depth, 5 * k)); qty := 5; house := true; return next;
  end loop;
end $$;

-- ---------------------------------------------------------------- marriages
create or replace function private.marry(p_a text, p_b text) returns void
language plpgsql security definer set search_path = public as $$
declare pr pairs; cname text; stmt text; ok boolean := false;
begin
  select * into pr from pairs where a = p_a and b = p_b;
  if pr.fk_from is not null then
    cname := format('fkx_%s_%s', pr.fk_from, pr.fk_col);
    stmt := format('ALTER TABLE sandbox.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES sandbox.%I (id);', pr.fk_from, cname, pr.fk_col, pr.fk_to);
    begin execute stmt; ok := true; exception when others then ok := false; end;
  else
    stmt := format('-- %s and %s married for love: no shared key column. Suggested join table: %s_%s.', pr.a, pr.b, pr.a, pr.b);
  end if;
  insert into marriages (a, b, fk_from, fk_to, constraint_name, sql, applied) values (pr.a, pr.b, pr.fk_from, pr.fk_to, cname, stmt, ok);
  update pairs set status = 'married', love_at_marriage = love, married_at = now() where a = p_a and b = p_b;
  update stocks set marriages = marriages + 1, orphan_since = null, orphan_warned = false where id in (pr.a, pr.b);
  if ok then update stocks set refs = refs + 1 where id = pr.fk_to; end if;
  perform private.recompute_fair(pr.a); perform private.recompute_fair(pr.b);
  -- the price moves with the news (+10% each, +5% more for the referenced table); nothing else brings it there
  perform private.shock(pr.a, 0.10); perform private.shock(pr.b, 0.10);
  if ok then perform private.shock(pr.fk_to, 0.05); end if;
  perform private.news('marriage', array[pr.a, pr.b], case when ok
    then format(private.pick(array[
      'MARRIAGE: %s now references %s. Real foreign key created. +10%% for both.',
      'Wedding bells: %s and %s tie the knot. Guests report excellent referential integrity. +10%% each.',
      '%s ♥ %s. Analysts: "the most predictable relationship in SQL history." +10%% each.'
    ]), pr.fk_from, pr.fk_to)
    else format('MARRIAGE: %s and %s married for love. No shared key, so no FK, but the market approves. +10%% each.', pr.a, pr.b) end);
end $$;

create or replace function private.divorce(p_a text, p_b text) returns void
language plpgsql security definer set search_path = public as $$
declare m marriages;
begin
  select * into m from marriages where a = p_a and b = p_b and divorced_at is null order by id desc limit 1;
  if m.applied then
    begin execute format('ALTER TABLE sandbox.%I DROP CONSTRAINT IF EXISTS %I', m.fk_from, m.constraint_name);
    exception when others then null; end;
    update stocks set refs = greatest(0, refs - 1) where id = m.fk_to;
  end if;
  update marriages set divorced_at = now() where id = m.id;
  update pairs set status = 'single', love = 0, yes = 0, no = 0, love_at_marriage = null where a = p_a and b = p_b;
  update stocks set marriages = greatest(0, marriages - 1) where id in (p_a, p_b);
  update stocks set orphan_since = now() where id in (p_a, p_b) and marriages = 0;
  perform private.recompute_fair(p_a); perform private.recompute_fair(p_b);
  perform private.shock(p_a, -0.10); perform private.shock(p_b, -0.10);
  if m.applied then perform private.shock(m.fk_to, -0.05); end if;
  perform private.news('divorce', array[p_a, p_b], format(private.pick(array[
    'DIVORCE: %s and %s split. "%s never respected my constraints," says a source. −10%%.',
    'DIVORCE: %s drops %s after the room loses faith. Lawyers fight over the join table. −10%%.'
  ]), p_a, p_b, p_b));
end $$;

-- one vote on a pair; p_player null = a bot
create or replace function private.vote(p_player uuid, x text, y text, p_yes boolean) returns void
language plpgsql security definer set search_path = public as $$
declare va text := least(x, y); vb text := greatest(x, y); fk record; pr pairs; need int;
begin
  if va = vb or (select count(*) from stocks where id in (va, vb)) < 2 then raise exception 'unknown pair'; end if;
  if p_player is not null then
    if exists (select 1 from swipes s where s.player_id = p_player and s.a = va and s.b = vb and s.at > now() - interval '3 minutes') then
      raise exception 'you voted on this pair recently';
    end if;
    insert into swipes (player_id, a, b, vote, at) values (p_player, va, vb, p_yes, now())
    on conflict (player_id, a, b) do update set vote = excluded.vote, at = now();
  end if;
  if not exists (select 1 from pairs p where p.a = va and p.b = vb) then
    select * into fk from private.fk_for(va, vb);
    insert into pairs (a, b, fk_from, fk_col, fk_to, compat)
    values (va, vb, fk.fk_from, fk.fk_col, fk.fk_to,
      case when fk.fk_from is not null then 85 + floor(random() * 15) else 5 + floor(random() * 40) end);
  end if;
  update pairs p set yes = p.yes + p_yes::int, no = p.no + (not p_yes)::int,
    love = p.love + case when p_yes then 1 else -1 end, updated_at = now()
  where p.a = va and p.b = vb returning * into pr;
  perform private.mood(va, case when p_yes then 0.003 else -0.003 end);
  perform private.mood(vb, case when p_yes then 0.003 else -0.003 end);
  need := (select marry_votes from market);
  if pr.status = 'single' and pr.love >= need and pr.yes >= 0.7 * (pr.yes + pr.no) then
    perform private.marry(va, vb);
  elsif pr.status = 'married' and pr.love <= pr.love_at_marriage - 8 then
    perform private.divorce(va, vb);
  end if;
end $$;

create or replace function public.swipe(p_a text, p_b text, p_yes boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from players where id = auth.uid()) then raise exception 'join first'; end if;
  perform private.vote(auth.uid(), p_a, p_b, p_yes);
end $$;

create or replace function public.vote_news(p_news bigint, p_believe boolean) returns void
language plpgsql security definer set search_path = public as $$
declare n news; s text; k numeric;
begin
  if not exists (select 1 from players where id = auth.uid()) then raise exception 'join first'; end if;
  select * into n from news where id = p_news for update;
  if n.id is null or n.kind <> 'excuse' then raise exception 'only press releases take votes'; end if;
  if n.at < now() - interval '60 seconds' then raise exception 'voting on this one has closed'; end if;
  insert into news_votes (news_id, player_id) values (p_news, auth.uid()) on conflict do nothing;
  if not found then return; end if;
  -- each vote counts less than the one before: 10 votes move a table under 3%, 100 under 5.2%
  k := 0.01 / (1 + n.believe + n.doubt);
  update news set believe = believe + p_believe::int, doubt = doubt + (not p_believe)::int where id = p_news;
  foreach s in array n.syms loop
    perform private.mood(s, case when p_believe then k else -k end);
  end loop;
end $$;

-- ---------------------------------------------------------------- chaos
drop function if exists private.chaos(text);
-- Chaos. Automatic chaos flips a coin (p_flip) between each event and its twin: the same tables, the same
-- size, the opposite sign. So the next event has no known direction, and the public countdown carries no
-- edge (owner's call, 11 Dec 2026: "make it like a real market"). Sizes are 0.35 of the old ones; the move is
-- permanent: nothing pulls the price back. A host key (p_flip = false) plays the classic, named event.
create or replace function private.chaos(p_kind text, p_flip boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare s record; victim text; names text[] := '{}'; sg numeric := case when p_flip then -1 else 1 end;
begin
  if p_kind = 'blockchain' then
    select id into victim from stocks order by random() limit 1;
    perform private.shock(victim, sg * 0.04);
    perform private.news('chaos', array[victim], case when not p_flip
      then format('BREAKING: CEO says "put $%s on the blockchain". +4%%. Nobody knows what that means.', upper(victim))
      else format('BREAKING: CTO announces a rewrite of $%s in Rust. −4%%. ETA: "two weeks", forever.', upper(victim)) end);
  elsif p_kind = 'gdpr' then
    for s in select id from stocks where cols && array['email', 'name', 'user_id', 'address', 'phone'] order by random() limit 3 loop
      perform private.shock(s.id, sg * private.jitter(-0.02)); names := names || s.id;
    end loop;
    if not p_flip then
      perform private.news('chaos', names, format('CHAOS: GDPR audit finds personal data in %s. About −2%%. Legal is "looking into it".', coalesce(array_to_string(names, ', '), 'none')));
      if array_length(names, 1) > 0 then
        perform private.news('excuse', array[names[1]], format(private.pick(array[
          'PRESS RELEASE: %s says the emails were "decorative".',
          'PRESS RELEASE: %s insists every user consented by scrolling.',
          'PRESS RELEASE: %s has renamed the column to not_email and considers the matter closed.'
        ]), names[1]));
      end if;
    else
      perform private.news('chaos', names, format('GOOD NEWS: %s pass the SOC 2 audit. About +2%%. The auditor "did not even ask about backups".', coalesce(array_to_string(names, ', '), 'none')));
    end if;
  elsif p_kind = 'n_plus_one' then
    select id into victim from stocks order by refs desc, volume desc limit 1;
    perform private.shock(victim, sg * -0.02);
    perform private.news('chaos', array[victim], case when not p_flip
      then format('CHAOS: N+1 query found in $%s. 4,001 queries to load one page. −2%%. The ORM pleads the fifth.', upper(victim))
      else format('GOOD NEWS: $%s added a cache. Pages load in 3 ms. +2%%. Nobody knows how to clear it.', upper(victim)) end);
  elsif p_kind = 'index' then
    for s in select id from stocks order by random() limit 2 loop
      perform private.shock(s.id, sg * private.jitter(0.02)); names := names || s.id;
    end loop;
    perform private.news('chaos', names, case when not p_flip
      then format('GOOD NEWS: someone finally added an index on %s. +2%%. Queries go brrr.', array_to_string(names, ' and '))
      else format('CHAOS: someone dropped the index on %s "to save space". −2%%. Queries go brr... r... r.', array_to_string(names, ' and ')) end);
  elsif p_kind = 'cascade' then
    for s in select id from stocks where marriages > 0 order by random() limit 3 loop
      perform private.shock(s.id, sg * private.jitter(-0.02)); names := names || s.id;
    end loop;
    perform private.news('chaos', names, case
      when array_length(names, 1) is null then 'CHAOS: intern discovers ON DELETE CASCADE. Luckily nobody is married. Singles market celebrates.'
      when not p_flip then format('CHAOS: intern discovers ON DELETE CASCADE on %s. About −2%%. Commitment has consequences.', array_to_string(names, ', '))
      else format('GOOD NEWS: a foreign key on %s blocked a bad deploy. About +2%%. Commitment pays.', array_to_string(names, ', ')) end);
  elsif p_kind = 'delete' then
    for s in select id from stocks order by random() limit 2 + floor(random() * 3)::int loop
      perform private.shock(s.id, sg * private.jitter(-0.035)); names := names || s.id;
    end loop;
    victim := names[1];
    if not p_flip then
      perform private.news('chaos', names, format('CHAOS: intern ran DELETE without WHERE on %s. They drop about 3.5%%. News is real: it may not come back.', array_to_string(names, ', ')));
      perform private.news('excuse', array[victim], format(private.pick(array[
        'PRESS RELEASE: %s denies all involvement, says the rows "were like that when we got here."',
        'PRESS RELEASE: %s blames the ORM, the intern and Mercury in retrograde, in that order.',
        'PRESS RELEASE: %s assures investors the data is "eventually consistent" and will come back.'
      ]), victim));
    else
      perform private.news('chaos', names, format('GOOD NEWS: the backups of %s actually restore. About +3.5%%. The intern is promoted.', array_to_string(names, ', ')));
    end if;
  elsif p_kind = 'prod_down' then
    for s in select id from stocks order by random() limit 2 + floor(random() * 2)::int loop
      perform private.shock(s.id, sg * private.jitter(-0.03)); names := names || s.id;
    end loop;
    victim := names[1];
    if not p_flip then
      perform private.news('chaos', names, format('CHAOS: prod is down for %s. About −3%%. On-call engineer last seen "getting coffee".', array_to_string(names, ', ')));
      perform private.news('excuse', array[victim], format(private.pick(array[
        'PRESS RELEASE: %s says it was "a planned outage" that nobody planned.',
        'PRESS RELEASE: %s insists it works on its machine.',
        'PRESS RELEASE: %s blames a missing index and a full moon.'
      ]), victim));
    else
      perform private.news('chaos', names, format('GOOD NEWS: %s hit 100%% uptime this quarter. About +3%%. The pager is suspiciously quiet.', array_to_string(names, ', ')));
    end if;
  elsif p_kind = 'migration' then
    for s in select id, marriages from stocks order by random() limit 3 + floor(random() * 2)::int loop
      perform private.shock(s.id, sg * private.jitter(case when s.marriages > 0 then 0.015 else -0.015 end)); names := names || s.id;
    end loop;
    perform private.news('chaos', names, case when not p_flip
      then format('MIGRATION DAY for %s: married ones +1.5%%, single ones −1.5%%. Normalisation pays.', array_to_string(names, ', '))
      else format('DENORMALISATION DAY for %s: single ones +1.5%%, married ones −1.5%%. One big table is back in fashion.', array_to_string(names, ', ')) end);
  else
    raise exception 'unknown event';
  end if;
end $$;

-- ---------------------------------------------------------------- house traders
-- Ten house traders keep the market moving when the room is quiet. They are players with real cash and
-- shares, so they sit on the leaderboard and can be beaten. players.bot holds their style.
create or replace function private.seed_bots() returns void
language plpgsql security definer set search_path = public as $$
declare n text; i int := 0; pid uuid; s record; q int; a numeric;
begin
  foreach n in array array['weijie_tan', 'sarah.lim', 'kevtan88', 'priya_codes', 'marcus.ong',
                           'aisyah_r', 'jon_koh', 'chloe.ng', 'rizky_p', 'daniel_dba'] loop
    i := i + 1;
    pid := md5('fkx-house-' || n)::uuid;
    insert into players (id, name, bot) values (pid, n, (array['value', 'momentum', 'yolo'])[1 + i % 3])
    on conflict (id) do nothing;
    continue when not found;
    -- an opening portfolio bought a little earlier, so P&L differs from the start
    for s in select id, price from stocks order by random() limit 2 + floor(random() * 3)::int loop
      a := round((s.price * (0.88 + random() * 0.24))::numeric, 2);
      q := greatest(1, floor((120 + random() * 160) / a)::int);
      insert into holdings (player_id, stock_id, qty, avg) values (pid, s.id, q, a) on conflict do nothing;
      update players set cash = cash - q * a where id = pid;
    end loop;
  end loop;
end $$;

-- one house trader's turn. value traders are the visible liquidity: they quote a bid and an ask around
-- (price + fair) / 2, kept within 3% of the price. momentum follows the trend, yolo flips a coin;
-- both take liquidity and pay the spread like anyone else.
create or replace function private.bot_trade() returns void
language plpgsql security definer set search_path = public as $$
declare b players; st stocks; held int; q int; buy boolean; c numeric; hh numeric;
begin
  select * into b from players where bot is not null order by random() limit 1;
  select * into st from stocks order by random() limit 1;
  if b.id is null or st.id is null then return; end if;
  select qty into held from holdings where player_id = b.id and stock_id = st.id;
  held := coalesce(held, 0);
  q := 1 + floor(random() * 2)::int;   -- small clips: each share a house trader takes moves the mid by depth
  if b.bot = 'value' then
    update orders set status = 'cancelled' where player_id = b.id and status = 'open'
      and (stock_id = st.id or at < now() - interval '3 minutes');
    c := least(st.price * 1.03, greatest(st.price * 0.97, (st.price + st.fair) / 2));   -- never far from price
    hh := private.half_spread(st) / 2;
    begin
      if b.cash >= q * c then perform private.place(b.id, st.id, 'buy', floor(c * (1 - hh) * 100) / 100, q); end if;
      if held > 0 then perform private.place(b.id, st.id, 'sell', ceil(c * (1 + hh) * 100) / 100, least(q, held)); end if;
    exception when others then null;   -- a full order list or a race: skip this turn
    end;
    return;
  end if;
  buy := case b.bot when 'momentum' then st.drift > 0 else random() < 0.5 end;
  if random() < 0.25 then buy := not buy; end if;       -- nobody is that disciplined
  if buy then
    q := least(q, floor(b.cash / (st.price * 1.03))::int);
    if q <= 0 then buy := false; q := 1 + floor(random() * 2)::int; end if;
  end if;
  if not buy then q := least(q, held); end if;
  if q > 0 then perform private.take(b.id, st.id, case when buy then q else -q end, null); end if;
end $$;

-- ---------------------------------------------------------------- the heartbeat: once a second (pg_cron, or any client; it runs at most every 0.9 s)
create or replace function public.tick() returns boolean
language plpgsql security definer set search_path = public as $$
declare s record; m market; q int; v30 numeric; v5 numeric; x text; y text; fk record; up boolean; jump numeric;
begin
  -- only one tick at a time, and nobody waits for it: pg_cron and every screen may call tick(), and on a
  -- busy instance waiting callers used to pile up holding connections
  if not pg_try_advisory_xact_lock(4243) then return false; end if;
  update market set last_tick = now() where id = 1 and last_tick < now() - interval '0.9 seconds' returning * into m;
  if m.id is null or m.status <> 'open' then return false; end if;
  perform pg_advisory_xact_lock(4242);   -- one lock for all trading (see "order book")

  for s in select id from stocks loop perform private.recompute_fair(s.id); end loop;

  -- trends: about every 80 s a table picks a new direction and strength, which then slowly fades.
  -- Up or down is a coin flip, never a lean toward fair, and trends are weak (0.2 of the old strength), so a
  -- trend seen on the chart is worth less than the spread a round trip pays. drift is hidden from players.
  -- heat: now and then a table gets busy (bigger candles) or goes quiet, then settles back.
  update stocks set
    drift = case when random() < 0.012
      then round(((case when random() < 0.5 then 1 else -1 end) * (0.0001 + random() * 0.0005) * 0.2 * vol)::numeric, 6)
      else round((drift * 0.997 + (random() - 0.5) * 0.00008 * 0.2 * vol)::numeric, 6) end,
    heat = case when random() < 0.008 then round((0.5 + random() * 1.7)::numeric, 2)
      else round((1 + (heat - 1) * 0.995)::numeric, 3) end
  where true;
  -- the trend + news still being priced in + a wiggle sized by personality and heat. No pull toward fair:
  -- fair is the table's book value, a reference, not a promise (a public pull made buying the dip free money).
  -- An orphan loses 1% a minute (as its fair value does) until married, for up to 25 minutes.
  for s in select id, price, fair, vol, drift, shock, heat, marriages, orphan_since from stocks loop
    perform private.move(s.id, (s.drift + 0.25 * s.shock
      + (random() + random() + random() + random() - 2) * 0.00084 * s.vol * s.heat
      + case when s.marriages = 0 and s.orphan_since between now() - interval '27 minutes' and now() - interval '2 minutes'
          then -0.01 / 60 else 0 end)::numeric, 0);
  end loop;
  update stocks set shock = case when abs(shock) < 0.0005 then 0 else round(shock * 0.75, 6) end where shock <> 0;
  -- crowd mood fades: take back 15% of it each second, from the price and from sentiment alike
  for s in select id, sentiment from stocks where sentiment <> 0 loop
    jump := case when abs(s.sentiment) < 0.0005 then s.sentiment else s.sentiment * 0.15 end;
    perform private.move(s.id, (-jump / (1 + s.sentiment))::numeric, 0);
    update stocks set sentiment = round(sentiment - jump, 6) where id = s.id;
  end loop;
  -- the house fills resting orders the price has moved through
  for s in select distinct stock_id as id from orders where status = 'open' loop perform private.sweep(s.id); end loop;

  -- rumors: now and then one table jumps on its own
  for s in select id, vol from stocks where random() < 0.0008 loop
    up := random() < 0.5;
    jump := least(0.0175, (0.0035 + random() * 0.007) * s.vol);   -- 0.35 of the old size
    perform private.shock(s.id, case when up then jump else -jump end);
    perform private.news('rumor', array[s.id], format(case when up then private.pick(array[
      'RUMOR: $%s is about to get a composite index. Up %s%%.',
      'RUMOR: $%s spotted at a JOIN with a much bigger table. Up %s%%.',
      'RUMOR: a FAANG company is migrating to $%s. Up %s%%.',
      'RUMOR: $%s passed code review on the first try. Up %s%%.'
    ]) else private.pick(array[
      'RUMOR: $%s stores passwords in plain text. Down %s%%.',
      'RUMOR: $%s has a NULL in its primary key. Down %s%%.',
      'RUMOR: $%s is secretly a spreadsheet. Down %s%%.',
      'RUMOR: $%s uses SELECT * in production. Down %s%%.'
    ]) end, upper(s.id), round(jump * 100, 1)));
  end loop;

  -- bots: trade toward fair value, and swipe (mostly yes on pairs that share a key)
  for i in 1..m.bot_level loop
    continue when random() > 0.25;  -- about one house trade per level every 4 s
    perform private.bot_trade();
    select s1.id, s2.id into x, y from stocks s1, stocks s2 where s1.id < s2.id order by random() limit 1;
    if x is not null then
      select * into fk from private.fk_for(x, y);
      perform private.vote(null, x, y, random() < case when fk.fk_from is not null then 0.75 else 0.3 end);
    end if;
  end loop;

  -- volume spikes
  for s in select id, last_spike_at from stocks loop
    select coalesce(sum(qty) filter (where at > now() - interval '30 seconds'), 0), coalesce(sum(qty), 0)
      into v30, v5 from trades where stock_id = s.id and at > now() - interval '5 minutes';
    if v30 >= 10 and v30 >= 3 * (v5 / 10) and (s.last_spike_at is null or s.last_spike_at < now() - interval '60 seconds') then
      -- a spike is news and bigger candles, not free money: heat widens the house spread too
      update stocks set last_spike_at = now(), heat = least(2.5, heat + 0.6) where id = s.id;
      perform private.news('spike', array[s.id], format('VOLUME SPIKE: everyone is trading $%s (%s shares in 30 s). Expect bigger candles and a wider spread.', upper(s.id), v30));
    end if;
  end loop;

  -- orphan warnings
  for s in select id from stocks where marriages = 0 and not orphan_warned and orphan_since < now() - interval '2 minutes' loop
    update stocks set orphan_warned = true where id = s.id;
    perform private.news('orphan', array[s.id], format('ORPHAN WATCH: $%s has no relationships. It now falls 1%% a minute until someone marries it.', upper(s.id)));
  end loop;

  -- chaos every 90 to 150 s
  if now() >= m.next_chaos_at then
    perform private.chaos(private.pick(array['delete', 'prod_down', 'migration', 'blockchain', 'gdpr', 'n_plus_one', 'index', 'cascade']), random() < 0.5);
    update market set next_chaos_at = now() + make_interval(secs => 90 + floor(random() * 60)) where id = 1;
  end if;

  delete from ticks where at < now() - interval '30 minutes';
  perform private.minute_bar();
  update orders set status = 'cancelled' where status = 'open' and at < now() - interval '30 minutes';
  delete from orders where status <> 'open' and at < now() - interval '30 minutes';
  return true;
end $$;

-- ---------------------------------------------------------------- host
create or replace function public.host_event(p_pin text, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.check_pin(p_pin);
  perform private.chaos(p_kind);
  update market set next_chaos_at = now() + interval '2 minutes' where id = 1;
end $$;

create or replace function public.host_config(p_pin text, p_marry_votes int, p_bot_level int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.check_pin(p_pin);
  update market set marry_votes = greatest(1, p_marry_votes), bot_level = least(5, greatest(0, p_bot_level)) where id = 1;
end $$;

create or replace function public.host_reveal(p_pin text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.check_pin(p_pin);
  update market set status = case when revealed then 'open' else 'closed' end, revealed = not revealed where id = 1;
end $$;

create or replace function private.seed() returns void
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  for t in select table_name from information_schema.tables where table_schema = 'sandbox' order by table_name loop
    perform private.list(t, null);
  end loop;
  perform private.seed_bots();
  perform private.news('info', '{}', 'MARKET OPEN: tables are stocks. Buy, sell, swipe to marry tables, list your own. Scan the QR to play.');
end $$;

create or replace function public.host_reset(p_pin text) returns void
language plpgsql security definer set search_path = public as $$
declare m marriages; t text;
begin
  perform private.check_pin(p_pin);
  for m in select * from marriages where applied and divorced_at is null loop
    begin execute format('ALTER TABLE sandbox.%I DROP CONSTRAINT IF EXISTS %I', m.fk_from, m.constraint_name);
    exception when others then null; end;
  end loop;
  for t in select id from stocks where listed_by is not null loop
    execute format('drop table if exists sandbox.%I', t);
  end loop;
  truncate news_votes, news, swipes, pairs, marriages, orders, trades, ticks, holdings, players, stocks restart identity cascade;
  update market set status = 'open', revealed = false, next_chaos_at = now() + interval '2 minutes' where id = 1;
  perform private.seed();
end $$;

-- ---------------------------------------------------------------- grants, realtime, schedule, seed
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.join_game(text), public.trade(text, int), public.swipe(text, text, boolean),
  public.vote_news(bigint, boolean), public.list_table(text, text[]),
  public.place_order(text, text, numeric, int), public.cancel_order(bigint) from public, anon;
grant execute on function public.join_game(text), public.trade(text, int), public.swipe(text, text, boolean),
  public.vote_news(bigint, boolean), public.list_table(text, text[]),
  public.place_order(text, text, numeric, int), public.cancel_order(bigint) to authenticated;
grant execute on function public.book(text, int) to anon, authenticated;
grant execute on function public.tick(), public.host_event(text, text), public.host_config(text, int, int),
  public.host_reveal(text) to anon, authenticated;
-- no reset from any screen (owner's call, 10 Dec 2026): only the database owner can run host_reset, from SQL
revoke all on function public.host_reset(text) from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['market','players','holdings','trades','pairs','marriages','news','ticks'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object or undefined_object then null; end;
  end loop;
end $$;

-- Players never see the engine's plan: drift (the trend about to play out) and shock (news not yet priced in)
-- are not readable by anon or signed-in players; every other column of stocks is. stocks is also kept out of
-- the Realtime feed, whose row payloads would carry every column; screens refresh on new ticks instead.
do $$
declare cols text;
begin
  begin execute 'alter publication supabase_realtime drop table public.stocks';
  exception when others then null; end;
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
  from information_schema.columns where table_schema = 'public' and table_name = 'stocks' and column_name not in ('drift', 'shock');
  revoke select on public.stocks from anon, authenticated;
  execute format('grant select (%s) on public.stocks to anon, authenticated', cols);
exception when undefined_object then null;   -- a database without the anon and authenticated roles
end $$;

-- The heartbeat loop. pg_cron opens a brand-new connection for every run; at one run a second that meant
-- a cold backend every second, recompiling the market functions each time, and on the small free instance
-- the memory churn pushed it into constant swapping (the Disk IO budget) and slowed everything. Now one
-- run a minute loops for ~58 s, ticking once a second in the same warm connection and committing each tick
-- so screens see it at once. tick() itself still skips when another tick is running.
create or replace procedure private.tick_loop(secs int default 58) language plpgsql as $$
declare
  stop timestamptz := clock_timestamp() + make_interval(secs => secs);
  t timestamptz;
begin
  while clock_timestamp() < stop loop
    t := clock_timestamp();
    begin
      perform public.tick();
    exception when others then
      raise warning 'tick failed: %', sqlerrm;
    end;
    commit;
    perform pg_sleep(greatest(0.05, 1.0 - extract(epoch from clock_timestamp() - t)));
  end loop;
end $$;
revoke all on procedure private.tick_loop(int) from public, anon, authenticated;

-- pg_cron keeps the market moving with no screen open (on Supabase: enable the pg_cron extension)
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('fkx-tick', '* * * * *', 'call private.tick_loop()');
  -- a tick a second writes 86,400 run logs a day; keep only the last hour
  perform cron.schedule('fkx-cron-log-purge', '7 * * * *',
    $q$delete from cron.job_run_details where end_time < now() - interval '1 hour'$q$);
  -- anonymous accounts that never joined within a day (older builds signed in every screen)
  perform cron.schedule('fkx-anon-purge', '17 * * * *',
    $q$delete from auth.users u where u.is_anonymous and u.created_at < now() - interval '24 hours'
       and not exists (select 1 from public.players p where p.id = u.id)$q$);
exception when others then
  raise notice 'pg_cron not available; clients drive the tick instead';
end $$;

-- ---------------------------------------------------------------- self-documentation (shown in the Supabase dashboard)
comment on schema sandbox is '$FKX: the listed companies. Every table here is a stock. Marriages add real foreign keys here; IPOs create new tables here. Isolated from game data.';
comment on schema private is '$FKX: internal helpers and the host PIN. Not exposed through the API.';
comment on table public.market is '$FKX: the one market row: open/closed, marriage threshold, bot level, last heartbeat and next chaos time.';
comment on table public.stocks is '$FKX: one row per sandbox table. price = live crowd price; fair = value from relationships (marriages, references); vol = how wild it trades.';
comment on table public.players is '$FKX: one row per phone (anonymous sign-in), plus ten house traders (bot is not null). Everyone starts with 1,000 coins.';
comment on table public.holdings is '$FKX: shares each player owns, with average buy price.';
comment on table public.trades is '$FKX: every buy and sell, by people and by the ten house traders (players.bot is not null).';
comment on table public.ticks is '$FKX: price history, about one point per table per second; kept for 30 minutes. Drawn as candles on the TV.';
comment on table public.pairs is '$FKX: every pair of tables that has been swiped: yes/no votes, net love, and the key that would join them.';
comment on table public.swipes is '$FKX: each player''s last vote per pair (3-minute cooldown).';
comment on table public.marriages is '$FKX: every marriage and divorce, with the exact ALTER TABLE statement that was run.';
comment on table public.news is '$FKX: the news wire: marriages, divorces, IPOs, rumors, volume spikes, chaos and press releases.';
comment on table public.news_votes is '$FKX: believe / doubt votes on press releases (one per player).';
comment on function public.join_game(text) is '$FKX: join (or rename) as the signed-in anonymous user.';
comment on function public.trade(text, int) is '$FKX: market order. Buy (qty > 0) or sell (qty < 0) up to 50 shares against resting orders and the house market maker; all or nothing.';
comment on function public.place_order(text, text, numeric, int) is '$FKX: limit order. Takes what is on offer up to the price, rests the rest (30 min). At most 20 open orders.';
comment on function public.cancel_order(bigint) is '$FKX: cancel one of your own open orders.';
comment on function public.book(text, int) is '$FKX: the order book: players'' orders by price plus the house quote in blocks of 5 shares.';
comment on table public.orders is '$FKX: resting limit orders. Nothing is reserved; cash or shares are checked when an order is hit.';
comment on function public.swipe(text, text, boolean) is '$FKX: vote MARRY (true) or NOPE (false) on a pair of tables; may trigger a marriage or a divorce.';
comment on function public.list_table(text, text[]) is '$FKX: IPO. Creates a real sandbox table for 250 coins (once per player); the founder gets 5 shares.';
comment on function public.vote_news(bigint, boolean) is '$FKX: believe or doubt a press release within 60 s. Moves the chart a little (less with each vote) and fades out; the house does not pay for it.';
comment on function public.tick() is '$FKX: the market heartbeat (pg_cron every second; clients may call it too, it self-throttles): trends, noise, news, bots, rumors, spikes, chaos. No pull to fair value.';
comment on function public.host_event(text, text) is '$FKX host: trigger a chaos event now (needs the host PIN).';
comment on function public.host_config(text, int, int) is '$FKX host: set the marriage vote threshold and bot level (needs the host PIN).';
comment on function public.host_reveal(text) is '$FKX host: close the market and reveal the migration the room wrote (needs the host PIN).';
comment on function public.host_reset(text) is '$FKX host: drop player tables and foreign keys, wipe the game, reseed (needs the host PIN).';

select private.seed() where not exists (select 1 from public.stocks);
select private.seed_bots();
-- start from the chart history we already have
insert into private.minutes (stock_id, at, price)
select stock_id, date_trunc('minute', at), (array_agg(price order by at))[1] from public.ticks group by 1, 2
on conflict do nothing;
-- fill ref_price now rather than at the next minute
update public.stocks s set ref_price = coalesce(
  (select m.price from private.minutes m where m.stock_id = s.id order by m.at limit 1), s.open) where s.ref_price is null;
