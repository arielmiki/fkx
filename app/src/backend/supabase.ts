// Supabase backend: reads the (small) game tables, refetches on any Realtime change,
// and sends every write through the security-definer functions in the migration.
import { createClient } from '@supabase/supabase-js';
import type { Backend, EventKind, Raw, Tick } from '../types';

// light = a phone: skips the price history (only the TV draws charts) and refreshes less often
export function createSupabase(url: string, anonKey: string, hostPin: string | null, light = false): Backend {
  const sb = createClient(url, anonKey);
  const subs = new Set<(r: Raw) => void>();
  const holder: { api?: Backend } = {};
  let last: Raw | null = null;
  let ticks: Tick[] = [];

  // Only a player needs an account. Screens that only watch (TV, landing) read with the public key and
  // never sign in, which keeps them fast and keeps auth.users from filling up with one user per page view.
  let authed: Promise<void> | null = null;
  const ensureAuth = () => (authed ??= (async () => {
    const { data } = await sb.auth.getSession();
    if (!data.session) {
      const { error } = await sb.auth.signInAnonymously();
      if (error) console.error('anonymous sign-in failed: enable it in Authentication > Sign In / Providers', error);
    }
    holder.api!.meId = (await sb.auth.getUser()).data.user?.id ?? null;
  })());
  const ready = light ? ensureAuth() : (async () => {
    // a watcher who already played on this device still sees their own votes
    const { data } = await sb.auth.getSession();
    if (data.session) await ensureAuth();
  })();

  const must = async <T,>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> => {
    const { data, error } = await p;
    if (error) throw new Error(error.message);
    return data as T;
  };
  const num = <T extends object>(rows: T[], keys: string[]) =>
    rows.map((r) => { const o = { ...r } as Record<string, unknown>; keys.forEach((k) => (o[k] = Number(o[k]))); return o as T; });

  // ticks arrive incrementally; PostgREST returns at most 1000 rows per request, so page
  async function loadTicks() {
    const tail = () => ticks[ticks.length - 1]?.id ?? 0;
    const lastId = tail();
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    for (let page = 0; page < 20; page++) {
      const from = tail() || lastId;
      const q = sb.from('ticks').select('*').order('id').limit(1000);
      const rows = num(await must<Tick[]>(from ? q.gt('id', from) : q.gte('at', since)), ['price', 'fair']);
      ticks.push(...rows);
      if (rows.length < 1000) break;
    }
    const cut = Date.now() - 10 * 60 * 1000;
    ticks = ticks.filter((t) => Date.parse(t.at) >= cut);
  }

  async function load(): Promise<Raw> {
    await ready;
    const me = holder.api!.meId;
    const [market, stocks, players, holdings, trades, pairs, marriages, news, mySwipes, votes] = await Promise.all([
      must(sb.from('market').select('*').single()),
      must(sb.from('stocks').select('*').order('id')),
      must(sb.from('players').select('id,name,cash,last_ipo_at,bot')),
      must(sb.from('holdings').select('*').gt('qty', 0)),
      must(sb.from('trades').select('*').order('id', { ascending: false }).limit(60)),
      must(sb.from('pairs').select('*')),
      must(sb.from('marriages').select('*').order('id')),
      must(sb.from('news').select('*').order('id', { ascending: false }).limit(30)),
      me ? must(sb.from('swipes').select('a,b,at').eq('player_id', me)) : Promise.resolve([]),
      me ? must(sb.from('news_votes').select('news_id').eq('player_id', me)) : Promise.resolve([]),
      light ? Promise.resolve() : loadTicks(),
    ]);
    return {
      market: market as unknown as Raw['market'],
      stocks: num(stocks as Raw['stocks'], ['base', 'fair', 'price', 'open', 'high', 'low', 'spread', 'depth', 'heat', 'shock', 'sentiment', 'ref_price']),
      players: num(players as Raw['players'], ['cash']),
      holdings: num(holdings as Raw['holdings'], ['avg']),
      trades: num(trades as Raw['trades'], ['price']),
      ticks: [...ticks],
      pairs: pairs as Raw['pairs'],
      marriages: marriages as Raw['marriages'],
      news: news as Raw['news'],
      mySwipes: mySwipes as Raw['mySwipes'],
      myNewsVotes: (votes as { news_id: number }[]).map((v) => v.news_id),
    };
  }

  // coalesce bursts of Realtime events into one refetch
  let timer: ReturnType<typeof setTimeout> | null = null;
  const refresh = () => {
    if (timer) return;
    timer = setTimeout(async () => {
      timer = null;
      try { last = await load(); subs.forEach((f) => f(last!)); } catch (e) { console.error(e); }
    }, 1000);   // at most one full refetch a second per screen (the free instance is small)
  };
  sb.channel('fkx').on('postgres_changes', { event: '*', schema: 'public' }, refresh).subscribe();
  setInterval(refresh, 5000); // safety net if a Realtime event is missed

  const rpc = async (fn: string, args: Record<string, unknown> = {}, player = true) => {
    await ready;
    if (player) await ensureAuth();   // e.g. PLAY ON THIS DEVICE from the landing page
    const { error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    refresh();
  };
  const pin = hostPin ?? '';

  const api: Backend = {
    mode: 'supabase',
    meId: null,
    subscribe(cb) { subs.add(cb); if (last) cb(last); else refresh(); return () => { subs.delete(cb); }; },
    join: (name) => rpc('join_game', { p_name: name }),
    trade: (stock, qty) => rpc('trade', { p_stock: stock, p_qty: qty }),
    swipe: (a, b, yes) => rpc('swipe', { p_a: a, p_b: b, p_yes: yes }),
    listTable: (name, cols) => rpc('list_table', { p_name: name, p_cols: cols }),
    voteNews: (id, believe) => rpc('vote_news', { p_news: id, p_believe: believe }),
    tick: async () => { await sb.rpc('tick'); },
    host: hostPin ? {
      event: (kind: EventKind) => rpc('host_event', { p_pin: pin, p_kind: kind }, false),
      config: (v, b) => rpc('host_config', { p_pin: pin, p_marry_votes: v, p_bot_level: b }, false),
      reveal: () => rpc('host_reveal', { p_pin: pin }, false),
    } : null,
  };
  holder.api = api;
  return api;
}
