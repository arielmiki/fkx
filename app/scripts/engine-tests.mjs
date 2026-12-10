// Run: cd app && node scripts/engine-tests.mjs ../supabase/migrations/20261210000000_fkx.sql
// The 10 tests from ENGINE_SPEC.md section 4, plus 4 for votes, swipes and IPO shares, against the migration in PGlite.
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
let fails = 0;
const ok = (cond, label, extra = '') => { console.log((cond ? 'ok   ' : 'FAIL ') + label + (extra ? '  ' + extra : '')); if (!cond) fails++; };

async function fresh() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.cur (uid uuid); insert into auth.cur values (null);
    create function auth.uid() returns uuid language sql as 'select uid from auth.cur';
    create publication supabase_realtime;`);
  await db.exec(fs.readFileSync(process.argv[2], 'utf8'));
  // tests run without house traders unless a test asks for them; no chaos, no tick unless stated
  await db.exec(`delete from orders; delete from holdings where player_id in (select id from players where bot is not null);
    delete from players where bot is not null; update stocks set mm_inv = 0, mm_cash = 0, shock = 0, heat = 1 where true;
    update market set bot_level = 0, next_chaos_at = now() + interval '1 day' where id = 1;`);
  const q = async (sql, p = []) => (await db.query(sql, p)).rows;
  const as = (u) => db.query('update auth.cur set uid = $1', [u]);
  const U = (i) => `00000000-0000-0000-0000-0000000000${String(i).padStart(2, '0')}`;
  const join = async (i, cash = 1000) => { await as(U(i)); await q('select public.join_game($1)', ['t' + i]); await q('update players set cash = $1 where id = $2', [cash, U(i)]); };
  const cash = async (i) => Number((await q('select cash from players where id = $1', [U(i)]))[0].cash);
  const held = async (i, st) => Number((await q('select coalesce(sum(qty),0) n from holdings where player_id = $1 and stock_id = $2', [U(i), st]))[0].n);
  const mid = async (st) => Number((await q('select price from stocks where id = $1', [st]))[0].price);
  const trade = async (i, st, n) => { await as(U(i)); await q('select public.trade($1, $2)', [st, n]); };
  const place = async (i, st, side, px, n) => { await as(U(i)); return Number((await q('select public.place_order($1,$2,$3,$4) id', [st, side, px, n]))[0].id); };
  const quiet = (await q('select id from stocks order by vol limit 1'))[0].id;
  const totals = async () => {
    const t = (await q(`select (select sum(cash) from players) + (select sum(mm_cash) from stocks) money`))[0];
    const per = await q(`select s.id, coalesce((select sum(qty) from holdings h where h.stock_id = s.id), 0) + s.mm_inv n from stocks s order by s.id`);
    return { money: Number(t.money), shares: per.map((r) => r.id + ':' + r.n).join(',') };
  };
  return { db, q, as, U, join, cash, held, mid, trade, place, quiet, totals };
}

// 1. The loop loses
{
  const t = await fresh(); await t.join(1, 1e6);
  let c = await t.cash(1), strictly = true, m0 = await t.mid(t.quiet);
  for (let k = 0; k < 20; k++) { await t.trade(1, t.quiet, 50); await t.trade(1, t.quiet, -50); const c2 = await t.cash(1); if (!(c2 < c)) strictly = false; c = c2; }
  ok(strictly, '1a buy 50 / sell 50, 20 cycles: cash falls every cycle', `lost ${(1e6 - c).toFixed(2)}`);
  c = await t.cash(1); strictly = true;
  for (let k = 0; k < 10; k++) { for (let j = 0; j < 5; j++) await t.trade(1, t.quiet, 10); for (let j = 0; j < 5; j++) await t.trade(1, t.quiet, -10); const c2 = await t.cash(1); if (!(c2 < c)) strictly = false; c = c2; }
  ok(strictly, '1b buy 10 x5 / sell 10 x5: cash falls every cycle');
  c = await t.cash(1); strictly = true;
  for (let k = 0; k < 20; k++) { await t.trade(1, t.quiet, 1); await t.trade(1, t.quiet, -1); const c2 = await t.cash(1); if (!(c2 < c)) strictly = false; c = c2; }
  ok(strictly, '1c one share at a time: cash falls every cycle');
  // 3. Path independence (on the same table)
  ok(Math.abs((await t.mid(t.quiet)) - m0) <= 0.01, '3  mid back within a cent after flat sequences', `${m0} -> ${await t.mid(t.quiet)}`);
}

// 2 + 3. 200 random flat sequences under several shock and heat settings
for (const [shock, heat] of [[0, 1], [0.1, 1], [-0.1, 1], [0, 0.5], [0, 2.2]]) {
  const t = await fresh(); await t.join(1, 1e7);
  await t.q('update stocks set shock = $1, heat = $2 where true', [shock, heat]);
  let worst = -Infinity, drift = 0;
  for (let k = 0; k < 200; k++) {
    const st = (await t.q('select id from stocks order by random() limit 1'))[0].id;
    const m0 = await t.mid(st), c0 = await t.cash(1);
    let pos = 0; const steps = 1 + Math.floor(Math.random() * 6);
    for (let j = 0; j < steps; j++) {
      let n = 1 + Math.floor(Math.random() * 50);
      if (Math.random() < 0.5 && pos > 0) n = -Math.min(n, pos);
      await t.trade(1, st, n); pos += n;
    }
    while (pos > 0) { const n = Math.min(50, pos); await t.trade(1, st, -n); pos -= n; }
    worst = Math.max(worst, (await t.cash(1)) - c0);
    drift = Math.max(drift, Math.abs((await t.mid(st)) - m0));
  }
  ok(worst <= 0, `2  200 random flat sequences, shock ${shock}, heat ${heat}: never a profit`, `best result ${worst.toFixed(2)}`);
  ok(drift <= 0.01, `3  ... mid back within a cent every time`, `max drift ${drift.toFixed(4)}`);
}

// 4 + 5 + 8. Conservation, price priority, two accounts
{
  const t = await fresh(); for (let i = 1; i <= 4; i++) await t.join(i, 5000);
  const st = t.quiet;
  for (let i = 1; i <= 4; i++) await t.trade(i, st, 20);
  const before = await t.totals();
  const m = await t.mid(st);
  // 5. an ask inside the house spread is hit before the house, and the mid does not move
  const book = await t.q('select * from public.book($1, 1)', [st]);
  const hAsk = Number(book.find((r) => r.side === 'sell' && r.house).price);
  const inside = Math.round((m + (hAsk - m) / 2) * 100) / 100;
  await t.place(2, st, 'sell', inside, 5);
  const c3 = await t.cash(3), c2 = await t.cash(2);
  await t.trade(3, st, 3);
  ok(Math.abs((c3 - (await t.cash(3))) - 3 * inside) < 1e-6 && Math.abs((await t.mid(st)) - m) < 1e-9, '5a resting ask inside the spread is hit first, at its price, mid unchanged');
  // tie: player ask at exactly the house ask goes first
  const ask2 = Number((await t.q('select price from public.book($1,1) where side = $2 and house', [st, 'sell']))[0].price);
  await t.q("update orders set status = 'cancelled' where true");
  await t.place(2, st, 'sell', ask2, 2);
  const mm0 = Number((await t.q('select mm_inv from stocks where id = $1', [st]))[0].mm_inv);
  await t.trade(3, st, 1);
  ok(Number((await t.q('select mm_inv from stocks where id = $1', [st]))[0].mm_inv) === mm0, '5b at an equal price the player order fills before the house');
  // a taker never trades with their own order
  await t.q("update orders set status = 'cancelled' where true");
  await t.place(1, st, 'sell', Math.round(m * 100) / 100, 5);
  const h1 = await t.held(1, st);
  await t.trade(1, st, 2);
  const own = Number((await t.q("select filled from orders where player_id = $1 and status <> 'cancelled' order by id desc limit 1", [t.U(1)]))[0].filled);
  ok(own === 0 && (await t.held(1, st)) === h1 + 2, '5c a taker never fills against their own order');
  // 8. two accounts: A rests inside the house spread, B takes it, either direction; A+B cash and shares unchanged, mid unchanged
  await t.q("update orders set status = 'cancelled' where true");
  const v = async () => (await t.cash(2)) + (await t.cash(4));
  const sh = async () => (await t.held(2, st)) + (await t.held(4, st));
  const ab0 = await v(), s0 = await sh(), m8 = await t.mid(st);
  let rose = false;
  for (let k = 0; k < 40; k++) {
    const bk = await t.q('select side, price from public.book($1, 1) where house', [st]);
    const hb = Number(bk.find((r) => r.side === 'buy').price), ha = Number(bk.find((r) => r.side === 'sell').price);
    const px = Math.round((hb + (ha - hb) * (0.1 + Math.random() * 0.8)) * 100) / 100;
    const n = 1 + Math.floor(Math.random() * 3);
    const before = await v();
    // pick a direction both sides can cover (an order whose owner cannot cover is rightly cancelled, see test 6)
    const aSells = (await t.held(2, st)) >= n && (Math.random() < 0.5 || (await t.held(4, st)) < n);
    if (aSells) { await t.place(2, st, 'sell', px, n); await t.trade(4, st, n); }
    else { await t.place(2, st, 'buy', px, n); await t.trade(4, st, -n); }
    if ((await v()) > before + 1e-9) rose = true;
  }
  ok(!rose && Math.abs((await v()) - ab0) < 1e-6 && (await sh()) === s0 && Math.abs((await t.mid(st)) - m8) < 1e-9,
     '8  two accounts trading with each other: combined cash never rises, mid never moves', `A+B ${ab0.toFixed(2)} -> ${(await v()).toFixed(2)}`);
  // 4. conservation across everything above
  const after = await t.totals();
  ok(after.shares === before.shares && Math.abs(after.money - before.money) < 1e-6, '4  shares per table and total money are conserved', `money ${before.money.toFixed(2)} -> ${after.money.toFixed(2)}`);
}

// 6. Fill-time checks
{
  const t = await fresh(); for (let i = 1; i <= 3; i++) await t.join(i, 2000);
  const st = t.quiet; const m = await t.mid(st);
  const hiBid = Math.round(m * 0.999 * 100) / 100;
  const id = await t.place(1, st, 'buy', hiBid, 10);
  await t.q('update players set cash = 1 where id = $1', [t.U(1)]);       // spent the cash
  await t.trade(2, st, 5); await t.trade(2, st, -5);
  const o = (await t.q('select status, filled from orders where id = $1', [id]))[0];
  ok(o.status === 'cancelled' && Number(o.filled) === 0, '6a resting bid whose owner spent the cash is cancelled, not filled');
  await t.trade(3, st, 5);
  const askId = await t.place(3, st, 'sell', Math.round((await t.mid(st)) * 1.03 * 100) / 100, 5);   // above the house ask: it rests
  await t.trade(3, st, -5);                                                 // sold the shares elsewhere
  await t.q('update orders set price = 0.01 where id = $1', [askId]);   // now the best ask by far
  await t.trade(2, st, 3);
  const o2 = (await t.q('select status, filled from orders where id = $1', [askId]))[0];
  ok(o2.status === 'cancelled' && Number(o2.filled) === 0, '6b resting ask whose owner sold the shares is cancelled, not filled');
}

// 7. Sweep: a bid left above the market after the mid falls is filled by the house at the bid's price
{
  const t = await fresh(); await t.join(1, 5000);
  const st = t.quiet; const m = await t.mid(st);
  const bid = Math.round(m * 0.99 * 100) / 100;
  const id = await t.place(1, st, 'buy', bid, 3);
  await t.q('update stocks set price = price * 0.95, drift = 0, heat = 1 where id = $1', [st]);
  await t.q("update market set last_tick = now() - interval '2 s' where id = 1");
  await t.q('select public.tick()');
  const o = (await t.q('select status, filled from orders where id = $1', [id]))[0];
  const paid = Number((await t.q("select price from trades where player_id = $1 and stock_id = $2 order by id desc limit 1", [t.U(1), st]))[0]?.price);
  ok(o.status === 'filled' && Math.abs(paid - bid) < 1e-9, '7  the house sweeps a stale bid at the bid price', `${o.status} at ${paid}`);
}

// 9. Spike raises heat, queues no shock
{
  const t = await fresh(); await t.join(1, 5000);
  const st = t.quiet;
  await t.q('update stocks set heat = 1, shock = 0, last_spike_at = null where true');
  for (let k = 0; k < 10; k++) await t.trade(1, st, 1);
  await t.q("update market set last_tick = now() - interval '2 s' where id = 1");
  await t.q('select public.tick()');
  const r = (await t.q('select heat, shock, last_spike_at from stocks where id = $1', [st]))[0];
  ok(r.last_spike_at && Number(r.heat) > 1.4 && Number(r.shock) === 0, '9  a volume spike raises heat and queues no shock', `heat ${r.heat}, shock ${r.shock}`);
}

// 10. 300 ticks with bots and players: invariants hold
{
  const t = await fresh();
  await t.q('select private.seed_bots()');
  await t.q('update market set bot_level = 5 where id = 1');
  for (let i = 1; i <= 3; i++) await t.join(i, 1000);
  const before = await t.totals();
  const ids = (await t.q('select id from stocks')).map((r) => r.id);
  let errs = 0;
  for (let k = 0; k < 300; k++) {
    await t.q("update market set last_tick = now() - interval '2 s' where id = 1");
    await t.q('select public.tick()');
    if (k % 3 === 0) {
      const i = 1 + (k % 3 === 0 ? (k / 3) % 3 : 0), st = ids[k % ids.length];
      try {
        const r = Math.random();
        if (r < 0.35) await t.trade(i, st, 1 + Math.floor(Math.random() * 3));
        else if (r < 0.6 && (await t.held(i, st)) > 0) await t.trade(i, st, -1);
        else if (r < 0.85) await t.place(i, st, Math.random() < 0.5 ? 'buy' : 'sell', (await t.mid(st)) * (0.98 + Math.random() * 0.04), 1 + Math.floor(Math.random() * 3));
        else { const o = (await t.q("select id from orders where player_id = $1 and status = 'open' limit 1", [t.U(i)]))[0]; if (o) { await t.as(t.U(i)); await t.q('select public.cancel_order($1)', [o.id]); } }
      } catch (e) { if (!/not enough|at most 20/.test(e.message)) { errs++; console.log('   unexpected:', e.message); } }
    }
  }
  const after = await t.totals();
  const neg = (await t.q('select (select count(*) from players where cash < 0) + (select count(*) from holdings where qty < 0) n'))[0].n;
  const old = (await t.q("select count(*) n from orders where status = 'open' and at < now() - interval '30 minutes'"))[0].n;
  const botTrades = (await t.q('select count(*) n from trades t join players p on p.id = t.player_id where p.bot is not null'))[0].n;
  const resting = (await t.q("select count(*) n from orders o join players p on p.id = o.player_id where p.bot = 'value'"))[0].n;
  ok(after.shares === before.shares && Math.abs(after.money - before.money) < 1e-6 && Number(neg) === 0 && Number(old) === 0 && errs === 0,
     '10 300 ticks with bots: conserved, no negative cash or shares, no stale orders', `bot trades ${botTrades}, value-bot orders ${resting}`);
}

// 11. Vote ring: buy, a crowd of accounts believes a press release on that table, sell. Must lose, now or after waiting.
for (const wait of [0, 3, 8, 20]) {
  const t = await fresh();
  for (let i = 1; i <= 15; i++) await t.join(i, i === 1 ? 5000 : 1000);
  const st = t.quiet;
  await t.q('update stocks set vol = 0, drift = 0, heat = 1, fair = price where id = $1', [st]);   // no noise, no trend, no pull
  const money0 = (await t.q('select sum(cash) c from players'))[0].c;
  for (let round = 0; round < 5; round++) {
    await t.trade(1, st, 20);
    const id = (await t.q("insert into news (kind, syms, headline) values ('excuse', $1, 'test excuse') returning id", [[st]]))[0].id;
    for (let i = 2; i <= 15; i++) { await t.as(t.U(i)); await t.q('select public.vote_news($1, true)', [id]); }
    for (let k = 0; k < wait; k++) { await t.q("update market set last_tick = now() - interval '2 s' where id = 1"); await t.q('select public.tick()'); }
    await t.trade(1, st, -20);
  }
  const money1 = (await t.q('select sum(cash) c from players'))[0].c;
  ok(Number(money1) < Number(money0), `11 vote ring (14 believers, 5 rounds, sell after ${wait} ticks): the ring loses`, `${Number(money0).toFixed(2)} -> ${Number(money1).toFixed(2)}`);
}

// 12. Swipe ring: buy, accounts swipe MARRY on every pair with that table, sell. Must lose.
{
  const t = await fresh();
  for (let i = 1; i <= 8; i++) await t.join(i, i === 1 ? 5000 : 1000);
  const st = t.quiet;
  await t.q('update stocks set vol = 0, drift = 0, heat = 1, fair = price where id = $1', [st]);
  const others = (await t.q('select id from stocks where id <> $1', [st])).map((r) => r.id);
  const c0 = await t.cash(1);
  await t.trade(1, st, 20);
  for (let i = 2; i <= 8; i++) for (const o of others) { await t.as(t.U(i)); try { await t.q('select public.swipe($1, $2, true)', [st, o]); } catch {} }
  const before = Number((await t.q('select price, sentiment from stocks where id = $1', [st]))[0].price);
  await t.trade(1, st, -20);
  ok((await t.cash(1)) < c0, '12 swipe ring (7 accounts swipe MARRY on every pair): the ring loses', `chart was pushed to ${before}, cash ${c0} -> ${(await t.cash(1)).toFixed(2)}`);
}

// 13. Vote rules
{
  const t = await fresh(); await t.join(1);
  const st = t.quiet;
  const chaosId = (await t.q("insert into news (kind, syms, headline) values ('chaos', $1, 'x') returning id", [[st]]))[0].id;
  const oldId = (await t.q("insert into news (kind, syms, headline, at) values ('excuse', $1, 'x', now() - interval '2 minutes') returning id", [[st]]))[0].id;
  const newId = (await t.q("insert into news (kind, syms, headline) values ('excuse', $1, 'x') returning id", [[st]]))[0].id;
  const refused = async (f) => { try { await f(); return false; } catch { return true; } };
  await t.as(t.U(1));
  const r1 = await refused(() => t.q('select public.vote_news($1, true)', [chaosId]));
  const r2 = await refused(() => t.q('select public.vote_news($1, true)', [oldId]));
  await t.as(t.U(9));   // never joined
  const r3 = await refused(() => t.q('select public.vote_news($1, true)', [newId]));
  ok(r1 && r2 && r3, '13 votes only on press releases, only within 60 s, only by joined players');
}

// 14. Founder shares are locked for 5 minutes
{
  const t = await fresh(); await t.join(1, 1000);
  await t.as(t.U(1)); await t.q("select public.list_table('lab_test', array['user_id','note'])");
  const r = async (f) => { try { await f(); return 'filled'; } catch (e) { return e.message; } };
  const m1 = await r(() => t.trade(1, 'lab_test', -5));
  await t.trade(1, 'lab_test', 3);
  const m2 = await r(() => t.trade(1, 'lab_test', -3));
  const m3 = await r(() => t.trade(1, 'lab_test', -1));
  ok(/founder/.test(m1) && m2 === 'filled' && /founder|not enough/.test(m3), '14 founder shares cannot be sold for 5 minutes; bought shares can', `${m1} / ${m2} / ${m3}`);
}

console.log(fails ? `${fails} FAILED` : 'ALL 14 TESTS PASS');
