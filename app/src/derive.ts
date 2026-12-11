// Pure helpers that turn Raw rows into what the screens draw.
import type { Pair, Raw, Stock } from './types';

export type Status = 'MARRIED' | 'NEW IPO' | 'ORPHAN' | 'SINGLE';

// % change over the last hour (ref_price = the price an hour ago, or the oldest the server has)
export const pct = (s: Stock) => { const r = s.ref_price || s.open; return r ? (s.price / r - 1) * 100 : 0; };
export const fmt = (n: number, d = 2) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const signed = (n: number, d = 2) => (n >= 0 ? '+' : '−') + fmt(Math.abs(n), d);
export const arrow = (n: number) => (n >= 0 ? '▲' : '▼');
export const hhmmss = (iso: string | Date | number) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour12: false, timeZone: 'Asia/Singapore' });

export function statusOf(s: Stock): Status {
  if (s.marriages > 0) return 'MARRIED';
  if (s.listed_by && Date.now() - Date.parse(s.listed_at) < 3 * 60 * 1000) return 'NEW IPO';
  if (s.orphan_since && Date.now() - Date.parse(s.orphan_since) > 2 * 60 * 1000) return 'ORPHAN';
  return 'SINGLE';
}
export const statusColor = (st: Status) => (st === 'MARRIED' ? 'var(--up)' : st === 'NEW IPO' ? 'var(--cya)' : st === 'ORPHAN' ? 'var(--dn)' : '#B0B0B0');

export const liveMarriages = (raw: Raw) => raw.marriages.filter((m) => !m.divorced_at);

export function volume5m(raw: Raw): Map<string, number> {
  const cut = Date.now() - 5 * 60 * 1000;
  const v = new Map<string, number>(raw.stocks.map((s) => [s.id, 0]));
  for (const t of raw.ticks) if (Date.parse(t.at) >= cut) v.set(t.stock_id, (v.get(t.stock_id) ?? 0) + t.volume);
  return v;
}

export function top9(raw: Raw): Stock[] {
  const v = volume5m(raw);
  return [...raw.stocks].sort((a, b) => (v.get(b.id)! - v.get(a.id)!) || Math.abs(pct(b)) - Math.abs(pct(a))).slice(0, 9);
}

export interface Candle { o: number; h: number; l: number; c: number; v: number; t: number }

// bucket ticks into fixed-width candles; empty buckets carry the last close forward
export function candles(raw: Raw, stockId: string, bucketMs = 10000, count = 30): Candle[] {
  // sort by time, not by id: a history rebuilt while the clock was ticking has ids out of time order
  const ticks = raw.ticks.filter((t) => t.stock_id === stockId).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const end = Math.ceil(Date.now() / bucketMs) * bucketMs;
  const start = end - bucketMs * count;
  let prev = ticks.find((t) => Date.parse(t.at) >= start)?.price ?? raw.stocks.find((s) => s.id === stockId)?.price ?? 0;
  let i = 0;
  while (i < ticks.length && Date.parse(ticks[i].at) < start) prev = ticks[i++].price;
  const out: Candle[] = [];
  for (let b = 0; b < count; b++) {
    const t1 = start + (b + 1) * bucketMs;
    const c: Candle = { o: prev, h: prev, l: prev, c: prev, v: 0, t: t1 - bucketMs };
    while (i < ticks.length && Date.parse(ticks[i].at) < t1) {
      const p = ticks[i].price;
      c.h = Math.max(c.h, p); c.l = Math.min(c.l, p); c.c = p; c.v += ticks[i].volume;
      i++;
    }
    prev = c.c;
    out.push(c);
  }
  return out;
}

// market cap = price × shares outstanding; a table issues 250 shares per column, so wide tables are big companies
export const sharesOut = (s: Stock) => 250 * s.cols.length;
export const mcap = (s: Stock) => s.price * sharesOut(s);
export const compact = (n: number) => (n >= 1e6 ? fmt(n / 1e6, 2) + 'M' : n >= 1e3 ? fmt(n / 1e3, 1) + 'K' : fmt(n, 0));

export interface Tile { s: Stock; x: number; y: number; w: number; h: number }

// squarified treemap (Bruls et al.): lay tiles in rows along the short side, keeping them close to square
// Heatmap layout: tiles sized by market cap and placed in market-cap order, biggest first, filling
// full-width rows from top to bottom and left to right (an ordered "strip" treemap). A row takes another
// tile while that keeps its tiles closer to square; then the next row starts.
export function treemap(stocks: Stock[], W: number, H: number): Tile[] {
  const items = [...stocks].sort((a, b) => mcap(b) - mcap(a));
  const total = items.reduce((a, s) => a + mcap(s), 0) || 1;
  const area = (s: Stock) => (mcap(s) / total) * W * H;
  const worst = (r: Stock[]) => {
    const rh = r.reduce((a, s) => a + area(s), 0) / W;   // the row's height if it spans the full width
    return Math.max(...r.map((s) => { const tw = area(s) / rh; return Math.max(tw / rh, rh / tw); }));
  };
  const out: Tile[] = [];
  let y = 0, row: Stock[] = [];
  const flush = () => {
    const rh = row.reduce((a, s) => a + area(s), 0) / W;
    let x = 0;
    for (const s of row) { const tw = area(s) / rh; out.push({ s, x, y, w: tw, h: rh }); x += tw; }
    y += rh; row = [];
  };
  for (const s of items) {
    if (row.length && worst([...row, s]) > worst(row)) flush();
    row.push(s);
  }
  if (row.length) flush();
  return out;
}

export function leaderboard(raw: Raw) {
  const price = new Map(raw.stocks.map((s) => [s.id, s.price]));
  return raw.players
    .map((p) => {
      const shares = raw.holdings.filter((h) => h.player_id === p.id).reduce((a, h) => a + h.qty * (price.get(h.stock_id) ?? 0), 0);
      const worth = p.cash + shares;
      const pnl = (worth / 1000 - 1) * 100;
      return { id: p.id, name: p.name, worth, pnl, title: titleFor(pnl) };
    })
    .sort((a, b) => b.worth - a.worth);
}

// a rank title from profit and loss, shown on the TV and the phone
export function titleFor(pnl: number) {
  if (pnl >= 50) return 'WOLF OF WAL STREET';
  if (pnl >= 20) return 'SENIOR DBA';
  if (pnl >= 5) return 'JOIN ENTHUSIAST';
  if (pnl > -5) return 'INTERN';
  if (pnl > -20) return 'BAG HOLDER';
  return 'DROPPED TABLE';
}

// same rule as private.singular / private.fk_for in SQL
export const singular = (t: string) => (t.endsWith('sses') ? t.slice(0, -2) : t.endsWith('ies') ? t.slice(0, -3) + 'y' : t.endsWith('s') ? t.slice(0, -1) : t);
export function fkFor(x: Stock, y: Stock) {
  if (x.cols.includes(singular(y.id) + '_id')) return { from: x.id, col: singular(y.id) + '_id', to: y.id };
  if (y.cols.includes(singular(x.id) + '_id')) return { from: y.id, col: singular(x.id) + '_id', to: x.id };
  return null;
}

export interface SwipeCard { a: Stock; b: Stock; pair: Pair | null; fk: ReturnType<typeof fkFor> }

// the next pair for this player: not voted in the last 3 min; favour pairs that share a key or are close to marrying
export function nextPair(raw: Raw, skip: Set<string> = new Set()): SwipeCard | null {
  const cut = Date.now() - 3 * 60 * 1000;
  const recent = new Set(raw.mySwipes.filter((s) => Date.parse(s.at) > cut).map((s) => `${s.a}|${s.b}`));
  const pairs = new Map(raw.pairs.map((p) => [`${p.a}|${p.b}`, p]));
  const ids = [...raw.stocks].sort((p, q) => (p.id < q.id ? -1 : 1));
  let best: SwipeCard | null = null, bestScore = -1;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const key = `${ids[i].id}|${ids[j].id}`;
    if (recent.has(key) || skip.has(key)) continue;
    const pair = pairs.get(key) ?? null;
    const fk = fkFor(ids[i], ids[j]);
    const score = (fk ? 3 : 0) + (pair && pair.status === 'single' ? Math.max(0, pair.love) / raw.market.marry_votes * 3 : 0)
      + (pair?.status === 'married' ? 0.5 : 0) + Math.random() * 2.5;
    if (score > bestScore) { bestScore = score; best = { a: ids[i], b: ids[j], pair, fk }; }
  }
  return best;
}

// pairs closest to a marriage, for the TV love meter
export function loveMeter(raw: Raw, n = 5) {
  // the pairs closest to marriage, even when nobody loves anyone yet (then it shows who is closest)
  return raw.pairs.filter((p) => p.status === 'single').sort((a, b) => b.love - a.love || b.compat - a.compat).slice(0, n);
}

// What a market order of qty shares costs (buy) or pays (sell) against the house, share by share, the same
// rule as private.house_ask / house_bid in SQL. Resting player orders can only make it better.
export function houseQuote(s: Stock, qty: number, side: 'buy' | 'sell') {
  const h = Math.max(s.depth, s.spread * s.heat);
  let mid = s.price / (1 + (s.sentiment ?? 0)), total = 0;   // the house ignores vote and swipe mood
  for (let i = 0; i < qty; i++) {
    if (side === 'buy') { total += Math.max(0.01, Math.ceil(mid * (1 + h + Math.max(s.shock ?? 0, 0)) * 100 - 1e-9) / 100); mid *= 1 + s.depth; }
    else { total += Math.max(0.01, Math.floor(mid * (1 - h - Math.max(-(s.shock ?? 0), 0)) * 100 + 1e-9) / 100); mid /= 1 + s.depth; }
  }
  return total;
}
