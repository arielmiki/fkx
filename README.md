# $FKX · Foreign Key Exchange

A stock market where the stocks are **database tables**. A TV shows a live trading terminal; the audience trades from their phones. Buying pushes a price up ("fak"), selling pushes it down ("bruh"). Phones also swipe pairs of tables: enough MARRY votes and the two tables marry, which runs a **real `ALTER TABLE ... ADD FOREIGN KEY`** in an isolated `sandbox` schema. Players can list their own tables (IPO). Every couple of minutes something breaks: DELETE without WHERE, a GDPR audit, the CEO discovers blockchain.

Live: **https://fkx.vercel.app** (open on a desktop) · phones: **https://fkx.vercel.app/#/play**

![The $FKX landing page](docs/landing.png)

## Try it in one minute

1. Open **https://fkx.vercel.app** on a desktop. The landing page explains the game, then opens the trading terminal by itself (or click **OPEN TERMINAL**).
2. Scan the QR code with your phone (or open `/#/play`), pick a name, and you get 1,000 coins.
3. Tap **BUY**: the price jumps on the big screen and your phone says "fak". **SELL** says "bruh".
4. Open **SWIPE** and vote **MARRY** on two tables that share a key (like `orders` and `users`). At 10 net votes they marry: the game runs a real `ALTER TABLE ... ADD FOREIGN KEY` and both prices jump.
5. In **WALLET**, list your own table for 250 coins: a real table is created in Postgres and starts trading.
6. Watch the news wire: every couple of minutes, chaos (DELETE without WHERE, a GDPR audit, the CEO discovers blockchain) hits a few tables.

![The trading terminal](docs/terminal.png)

![The phone: join, how to play, trade, swipe](docs/phone.png)

## Screens

| URL | Who | What |
|---|---|---|
| `/` | Desktop | Landing page: what the game is and how to play; opens the terminal after 5 s. |
| `/#/vote` | Desktop | Full-screen QR to our Supabase Builder Day voting page |
| `/#/tv` | Desktop or TV | Trading terminal at 1920×1080 (scales to any screen), view only. |
| `/#/tv?pin=<HOST_PIN>` | Host, on the TV | Same terminal with the host keys. |
| `/#/play` | Phones | Join, TRADE, SWIPE, WALLET (balance, holdings, list your own table), NEWS. The TV shows a QR code to it; a phone opening `/` is sent here. |

The TV: a market-cap heatmap of the top 15 tables (colour = 1-hour change), all tables, top traders, 1, 4 or 9 live candle charts (press `C`; pick the table per chart, saved in the browser), love meter, time and sales, news wire, and a breaking-news banner. The TV is silent; sound plays on the phone that trades.

## Market rules

| Rule | Effect |
|---|---|
| Book value | `base × (1 + 0.10·marriages + 0.05·tables referencing it)`; unmarried for 2+ min loses 1% a minute. A reference, not a promise: nothing pulls the price to it |
| Every second | a weak hidden trend (up or down is a coin flip), news still being priced in, and a wiggle sized by each table's own volatility. An orphan's price also falls 1% a minute |
| Trade | moves the price at once; small or quiet tables move more |
| Swipe | MARRY +0.3% and +1 love, NOPE −0.3% and −1 love; 10 net love at ≥70% MARRY = marriage (both prices +10%, the referenced table +5% more); love falling 8 below that = divorce (FK dropped, the reverse) |
| IPO | 250 coins, one per player, creates a real table; founder gets 5 shares |
| Events | rumors (0.4–1.8%), volume spikes, orphan warnings, and chaos every 90–150 s that moves a few tables 1.5–4%, played out over ~10 s. Every automatic chaos event is a coin flip between bad news and its good twin (DELETE without WHERE or the backups restore), so the countdown tells nobody which way. News moves are permanent |
| Dividends | each share pays its holder 0.25% of book value an hour, a slice every minute, paid by the house |
| House traders | ten bot traders (`players.bot`: value, momentum or yolo) trade with real cash and shares and sit on the leaderboard, so the market moves even when the room is quiet. Host key B sets how busy they are |
| Order book | every trade meets another player's resting order or the house market maker. The house quotes a bid and an ask around the price; each share it sells lifts the price a fixed step, each share it buys lowers it the same step, so buying then selling always loses the spread. Players can rest limit orders (`place_order`, `cancel_order`, `book`); value-style house traders keep bids and asks on the book |
| Votes and swipes | move the chart for a moment as crowd mood that fades over about 15 s; the house quotes without it, so voting cannot make money. Press releases take votes for 60 s, each vote counting less than the last. A founder's 5 IPO shares unlock after 5 minutes |
| Proof | `cd app && node scripts/engine-tests.mjs ../supabase/migrations/20261210000000_fkx.sql` runs 14 tests in an in-browser Postgres: round trips always lose, no closed loop profits, shares and coins are conserved, price priority, sweeps, vote and swipe rings lose, founder lock-up |
| Price shape | weak trends that run a minute or two then turn, busy and quiet spells, permanent news; buying pushes the price up 0.15–0.25% a share. Players cannot read the trend (`drift`) or pending news (`shock`). `node scripts/market-tests.mjs ...` checks this: no pull to book value, chaos has zero mean, hidden columns, marriage lift, dividends |

## Host keys (with the PIN)

`3` DELETE without WHERE · `4` prod down · `5` migration day · `6` blockchain · `7` GDPR audit · `8` cascade · `V` marriage threshold · `B` bot level · `9` reveal the migration SQL · `C` chart layout

## Run it

```bash
cd app && npm install && npm run dev      # 0.0.0.0:5173
```

With no Supabase settings it runs a **demo**: the same SQL migration on PGlite (Postgres in WebAssembly) inside the browser, with bots. A phone and the TV do not share state in this mode.

For real multiplayer:

1. Create a Supabase project, enable **Anonymous sign-ins**, and enable the **pg_cron** extension (keeps the market ticking every second).
2. Apply `supabase/migrations/20261210000000_fkx.sql` (`npx supabase link` then `npx supabase db push --remote`).
3. Host PIN: `select host_pin from private.settings;`
4. Put `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `app/.env` (see `app/.env.example`), or in the Vercel project's environment variables.

## How it uses Supabase

| Piece | Supabase feature |
|---|---|
| Phones join with one tap | Auth, anonymous sign-in |
| Trades, swipes, IPOs | Postgres functions (`security definer`), one transaction each: no negative cash, no overselling |
| Marriage | `information_schema` finds the `<table>_id` column, then a real `ALTER TABLE sandbox.x ADD CONSTRAINT ... FOREIGN KEY` |
| Market heartbeat | `pg_cron` calls `tick()` every second; clients may call it too (it self-throttles) |
| Live TV and phones | Realtime `postgres_changes`, coalesced into one refetch |
| Host controls | functions that check a PIN kept in the unexposed `private` schema |
| Security | RLS on every table: read for all, no direct writes |

Design tokens: [DESIGN.md](DESIGN.md).
