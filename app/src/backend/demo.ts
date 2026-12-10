// Demo backend: the real Supabase migration, running in this browser on PGlite (Postgres in WebAssembly).
// Same SQL, same rules, no project needed. State lives in this tab only.
import type { Backend, EventKind, Raw } from '../types';
import migration from '../../../supabase/migrations/20261210000000_fkx.sql?raw';

const ME = '00000000-0000-0000-0000-00000000f00d';

export function createDemo(): Backend {
  const subs = new Set<(r: Raw) => void>();
  let last: Raw | null = null;
  let pin = '';

  const ready = (async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select '${ME}'::uuid $$;
      create publication supabase_realtime;`);
    await db.exec(migration);
    pin = (await db.query<{ host_pin: string }>('select host_pin from private.settings')).rows[0].host_pin;
    // every table is seeded with its own history (private.backfill), so no warm-up is needed
    await db.exec(`update market set bot_level = 2, next_chaos_at = now() + interval '75 s' where id = 1`);
    return db;
  })();

  async function q<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const db = await ready;
    return (await db.query<T>(sql, params)).rows;
  }
  const num = <T extends object>(rows: T[], keys: string[]) =>
    rows.map((r) => { const o = { ...r } as Record<string, unknown>; keys.forEach((k) => (o[k] = Number(o[k]))); return o as T; });
  const iso = <T extends object>(rows: T[]) =>
    rows.map((r) => { const o = { ...r } as Record<string, unknown>; for (const k in o) if (o[k] instanceof Date) o[k] = (o[k] as Date).toISOString(); return o as T; });

  async function load(): Promise<Raw> {
    const [market] = iso(await q<Raw['market']>('select * from market'));
    return {
      market,
      stocks: iso(num(await q<Raw['stocks'][0]>('select * from stocks order by id'), ['base', 'fair', 'price', 'open', 'high', 'low', 'spread', 'depth', 'heat', 'shock'])),
      players: iso(num(await q<Raw['players'][0]>('select id, name, cash, last_ipo_at, bot from players'), ['cash'])),
      holdings: num(await q<Raw['holdings'][0]>('select * from holdings where qty > 0'), ['avg']),
      trades: iso(num(await q<Raw['trades'][0]>('select * from trades order by id desc limit 60'), ['price', 'id'])),
      ticks: iso(num(await q<Raw['ticks'][0]>("select * from ticks where at > now() - interval '10 minutes' order by id"), ['price', 'fair', 'id'])),
      pairs: await q<Raw['pairs'][0]>('select * from pairs'),
      marriages: iso(await q<Raw['marriages'][0]>('select * from marriages order by id')),
      news: iso(num(await q<Raw['news'][0]>('select * from news order by id desc limit 30'), ['id'])),
      mySwipes: iso(await q<Raw['mySwipes'][0]>('select a, b, at from swipes where player_id = $1', [ME])),
      myNewsVotes: (await q<{ news_id: number }>('select news_id from news_votes where player_id = $1', [ME])).map((r) => Number(r.news_id)),
    };
  }

  let busy = false;
  const refresh = async () => {
    if (busy) return;
    busy = true;
    try { last = await load(); subs.forEach((f) => f(last!)); } finally { busy = false; }
  };
  const call = async (sql: string, params: unknown[] = []) => {
    try { await q(sql, params); } catch (e) { throw new Error((e as Error).message); }
    await refresh();
  };

  return {
    mode: 'demo',
    meId: ME,
    subscribe(cb) { subs.add(cb); if (last) cb(last); else refresh(); return () => { subs.delete(cb); }; },
    join: (name) => call('select public.join_game($1)', [name]),
    trade: (stock, qty) => call('select public.trade($1, $2)', [stock, qty]),
    swipe: (a, b, yes) => call('select public.swipe($1, $2, $3)', [a, b, yes]),
    listTable: (name, cols) => call('select public.list_table($1, $2)', [name, cols]),
    voteNews: (id, believe) => call('select public.vote_news($1, $2)', [id, believe]),
    tick: () => call('select public.tick()'),
    host: {
      event: (kind: EventKind) => call('select public.host_event($1, $2)', [pin, kind]),
      config: (v, b) => call('select public.host_config($1, $2, $3)', [pin, v, b]),
      reveal: () => call('select public.host_reveal($1)', [pin]),
      reset: () => call('select public.host_reset($1)', [pin]),
    },
  };
}
