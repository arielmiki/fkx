// Market rule acceptance checks (spec 2, 11 Dec 2026): run with node scripts/market-tests.mjs ../supabase/migrations/20261210000000_fkx.sql
import { PGlite } from '@electric-sql/pglite'; import fs from 'fs';
const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create schema auth;
  create function auth.uid() returns uuid language sql as 'select null::uuid'; create publication supabase_realtime;`);
await db.exec(fs.readFileSync(process.argv[2], 'utf8'));
const q = async (s) => (await db.query(s)).rows;
const tick = async () => { await db.exec(`update market set last_tick = now() - interval '2 s', next_chaos_at = now() + interval '1 hour' where id = 1`); await q('select public.tick()'); };
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

// A2: players cannot read drift or shock
await db.exec('grant usage on schema public to anon');
await db.exec('set role anon');
let price = true, drift = true, shock = true;
try { await q('select price, fair from stocks limit 1'); } catch { price = false; }
try { await q('select drift from stocks limit 1'); } catch { drift = false; }
try { await q('select shock from stocks limit 1'); } catch { shock = false; }
try { await q('select * from stocks limit 1'); ok(false, 'A2 select * should be refused'); } catch { /* expected */ }
await db.exec('reset role');
ok(price && !drift && !shock, `A2 anon reads price ${price}, drift ${drift}, shock ${shock}`);

// A3: 200 automatic chaos events, mean shock per affected table ~ 0
const d = [];
for (let i = 0; i < 200; i++) {
  await db.exec('update stocks set shock = 0 where true');
  await q(`select private.chaos(private.pick(array['delete','prod_down','migration','blockchain','gdpr','n_plus_one','index','cascade']), random() < 0.5)`);
  for (const r of await q('select shock from stocks where shock <> 0')) d.push(Number(r.shock));
}
const mean = d.reduce((a, x) => a + x, 0) / d.length, sd = Math.sqrt(d.reduce((a, x) => a + (x - mean) ** 2, 0) / (d.length - 1)), se = sd / Math.sqrt(d.length);
ok(Math.abs(mean) < 1.5 * se, `A3 ${d.length} table moves: mean ${(mean * 100).toFixed(3)}% (1.5 SE = ${(1.5 * se * 100).toFixed(3)}%)`);
await db.exec('update stocks set shock = 0 where true');

// A1-lite: with price 20% under fair and no news, the tick no longer pulls it up
await db.exec(`update stocks set price = round(fair * 0.8, 2), drift = 0, heat = 1, sentiment = 0 where true; update market set bot_level = 0 where id = 1;`);
const p0 = await q('select id, price, fair from stocks order by id');
for (let i = 0; i < 120; i++) await tick();
const p1 = await q('select id, price from stocks order by id');
const avg = p1.reduce((a, r, i) => a + (Number(r.price) / Number(p0[i].price) - 1), 0) / p1.length;
ok(Math.abs(avg) < 0.02, `A1 2 minutes at 20% under fair: average move ${(avg * 100).toFixed(2)}% (the old pull: about +7.5%)`);

// A4: marriage lifts both prices about 10% within 15 s, and the house asks the new price at once
await q(`select private.vote(null, 'orders', 'users', true)`);
const pr = (await q(`select a, b, fk_to from pairs where a = 'orders' and b = 'users'`))[0];
await db.exec(`update stocks set drift = 0, shock = 0 where true`);
const before = Object.fromEntries((await q(`select id, price from stocks where id in ('${pr.a}','${pr.b}')`)).map((r) => [r.id, Number(r.price)]));
await q(`select private.marry('${pr.a}', '${pr.b}')`);
const ask = Number((await q(`select private.house_ask(s, s.price) a from stocks s where id = '${pr.a}'`))[0].a);
for (let i = 0; i < 15; i++) await tick();
const after = Object.fromEntries((await q(`select id, price from stocks where id in ('${pr.a}','${pr.b}')`)).map((r) => [r.id, Number(r.price)]));
const up = [pr.a, pr.b].map((k) => after[k] / before[k] - 1);
ok(up.every((u) => u > 0.08 && u < 0.18), `A4 ${pr.a} ${(up[0] * 100).toFixed(1)}%, ${pr.b} ${(up[1] * 100).toFixed(1)}% after 15 ticks (fk target gets +5% more)`);
ok(ask >= before[pr.a] * 1.099, `A4 a buy right after the news pays ${ask} (price before ${before[pr.a]})`);

// M9: one minute pays 0.25%/60 of book value per share
await db.exec(`insert into players (id, name) values ('00000000-0000-0000-0000-00000000d1d1', 'div') on conflict do nothing;
  insert into holdings (player_id, stock_id, qty, avg) values ('00000000-0000-0000-0000-00000000d1d1', 'users', 100, 1);
  delete from private.minutes where at = date_trunc('minute', now());`);
const c0 = Number((await q(`select cash from players where name = 'div'`))[0].cash), f = Number((await q(`select fair from stocks where id = 'users'`))[0].fair);
await q('select private.minute_bar()');
const c1 = Number((await q(`select cash from players where name = 'div'`))[0].cash);
ok(Math.abs(c1 - c0 - 100 * f * 0.0025 / 60) < 0.001, `M9 100 shares of $USERS (book ${f}) paid ${(c1 - c0).toFixed(4)} for a minute`);
console.log(fails ? `${fails} FAILED` : 'ALL ACCEPTANCE CHECKS PASS');
