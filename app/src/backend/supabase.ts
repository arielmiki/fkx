// Supabase backend: reads the (small) game tables, refetches on any Realtime change,
// and sends every write through the security-definer functions in the migration.
import { createClient } from '@supabase/supabase-js';
import type { Backend, EventKind, Raw, Tick } from '../types';

// every column of stocks a player may read; drift and shock (the engine's plan) are not granted to players
const STOCK_COLS = 'id,sym,cols,profile,base,fair,price,open,high,low,volume,marriages,refs,listed_by,listed_at,orphan_since,orphan_warned,last_spike_at,vol,heat,spread,depth,mm_inv,mm_cash,sentiment,ref_price';

// light = a phone: skips the price history (only the TV draws charts) and refreshes less often
export function createSupabase(url: string, anonKey: string, hostPin: string | null, light = false): Backend {
  const sb = createClient(url, anonKey);
  const subs = new Set<(r: Raw) => void>();
  const holder: { api?: Backend } = {};
  let last: Raw | null = null;
  let ticks: Tick[] = [];

  // Only a player needs an account. Screens that only watch (TV, landing) read with the public key and
  // never sign in, which keeps them fast and keeps auth.users from filling up with one user per page view.
  // A saved session can point at an account that no longer exists (never-joined anonymous accounts are
  // purged hourly): then the server answers 403 / 400. Drop it locally instead of retrying it forever.
  const validSession = async () => {
    const { data } = await sb.auth.getSession();
    if (!data.session) return false;
    const { data: u, error } = await sb.auth.getUser();
    if (!error && u.user) { holder.api!.meId = u.user.id; return true; }
    await sb.auth.signOut({ scope: 'local' });
    holder.api!.meId = null;
    return false;
  };
  let authed: Promise<void> | null = null;
  const ensureAuth = () => (authed ??= (async () => {
    if (await validSession()) return;
    const { error } = await sb.auth.signInAnonymously();
    if (error) { console.error('anonymous sign-in failed: enable it in Authentication > Sign In / Providers', error); authed = null; return; }
    holder.api!.meId = (await sb.auth.getUser()).data.user?.id ?? null;
  })());
  // a watcher (TV, landing) never signs in; one who already played on this device still sees their own votes
  const ready = light ? ensureAuth() : validSession().then(() => {});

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

  // Prices, chart history, trades, news and the market row change every second; they load every time.
  // Players, holdings, pairs, marriages and my own swipes and votes change rarely: every 5th load, or at
  // once after this device acts (full = true). Fewer queries per load = steadier charts on a small instance.
  let n = 0, full = true;
  async function load(): Promise<Raw> {
    await ready;
    const me = holder.api!.meId;
    const slow = full || !last || n++ % 5 === 0;
    full = false;
    const keep = <T,>(v: T) => Promise.resolve(v);
    const [market, stocks, players, holdings, trades, pairs, marriages, news, mySwipes, votes] = await Promise.all([
      must(sb.from('market').select('*').single()),
      must(sb.from('stocks').select(STOCK_COLS).order('id')),
      slow ? must(sb.from('players').select('id,name,cash,last_ipo_at,bot')) : keep(last!.players),
      slow ? must(sb.from('holdings').select('*').gt('qty', 0)) : keep(last!.holdings),
      must(sb.from('trades').select('*').order('id', { ascending: false }).limit(60)),
      slow ? must(sb.from('pairs').select('*')) : keep(last!.pairs),
      slow ? must(sb.from('marriages').select('*').order('id')) : keep(last!.marriages),
      must(sb.from('news').select('*').order('id', { ascending: false }).limit(30)),
      !me ? Promise.resolve([]) : slow ? must(sb.from('swipes').select('a,b,at').eq('player_id', me)) : keep(last!.mySwipes),
      !me ? Promise.resolve([]) : slow ? must(sb.from('news_votes').select('news_id').eq('player_id', me)) : keep(last!.myNewsVotes.map((news_id) => ({ news_id }))),
      light ? Promise.resolve() : loadTicks(),
    ]);
    return {
      market: market as unknown as Raw['market'],
      stocks: num(stocks as Raw['stocks'], ['base', 'fair', 'price', 'open', 'high', 'low', 'spread', 'depth', 'heat', 'sentiment', 'ref_price']),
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
  // One load at a time: on a slow database a second load used to start before the first returned, and
  // answers could land out of order, so the charts jumped back and forth. Now a refresh asked for during a
  // load runs once, right after it.
  let timer: ReturnType<typeof setTimeout> | null = null;
  let loading = false, again = false;
  const refresh = () => {
    if (loading) { again = true; return; }
    if (timer) return;
    timer = setTimeout(async () => {
      timer = null; loading = true;
      try { last = await load(); subs.forEach((f) => f(last!)); } catch (e) { console.error(e); }
      loading = false;
      if (again) { again = false; refresh(); }
    }, 300);   // coalesce a burst of Realtime events into one load
  };
  sb.channel('fkx').on('postgres_changes', { event: '*', schema: 'public' }, refresh).subscribe();
  setInterval(refresh, 5000); // safety net if a Realtime event is missed

  const rpc = async (fn: string, args: Record<string, unknown> = {}, player = true) => {
    await ready;
    if (player) await ensureAuth();   // e.g. PLAY ON THIS DEVICE from the landing page
    const { error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    full = true;   // my own action: show my new cash, holdings, swipes and votes now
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
