// The TV: a trading terminal at 1920×1080, scaled to fit whatever screen it is on.
import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { getBackend } from '../backend';
import { arrow, candles, compact, fmt, mcap, treemap, hhmmss, leaderboard, liveMarriages, loveMeter, pct, signed, statusColor, statusOf, top9, volume5m } from '../derive';
import type { Raw, Stock } from '../types';
import { useNow, useRaw } from '../useRaw';
import './terminal.css';

const EMPTY: Raw = {
  market: { status: 'open', revealed: false, marry_votes: 10, bot_level: 0, next_chaos_at: new Date(Date.now() + 120000).toISOString() },
  stocks: [], players: [], holdings: [], trades: [], ticks: [], pairs: [], marriages: [], news: [], mySwipes: [], myNewsVotes: [],
};
const col = (n: number) => (n >= 0 ? 'var(--up)' : 'var(--dn)');

function useFit() {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const f = () => setScale(Math.min(innerWidth / 1920, innerHeight / 1080));
    f(); addEventListener('resize', f);
    return () => removeEventListener('resize', f);
  }, []);
  return scale;
}

export default function Terminal() {
  const live = useRaw();
  // draw the terminal straight away; panels fill in when the first data arrives (no loading screen)
  const raw = live ?? EMPTY;
  const now = useNow(1000);
  const scale = useFit();
  const be = getBackend();
  const host = be.host;
  const [flash, setFlash] = useState<string | null>(null);
  const [layout, setLayoutState] = useState<Layout>(() => (Number(localStorage.getItem('fkx-layout')) || 4) as Layout);
  const setLayout = (l: Layout) => { localStorage.setItem('fkx-layout', String(l)); setLayoutState(l); };

  const run = async (label: string, f: () => Promise<void>) => {
    try { await f(); setFlash(label); } catch (e) { setFlash('ERR ' + (e as Error).message); }
    setTimeout(() => setFlash(null), 2500);
  };
  const cfg = raw?.market;
  const actions: [string, string, string, () => Promise<void>][] = host && cfg ? [
    ['3', 'DELETE W/O WHERE', 'red', () => host.event('delete')],
    ['4', 'PROD DOWN', 'red', () => host.event('prod_down')],
    ['5', 'MIGRATION DAY', 'grn', () => host.event('migration')],
    ['6', 'BLOCKCHAIN', 'grn', () => host.event('blockchain')],
    ['7', 'GDPR AUDIT', 'red', () => host.event('gdpr')],
    ['8', 'CASCADE', 'red', () => host.event('cascade')],
    ['v', `VOTES ${cfg.marry_votes}`, 'amb', () => host.config(cfg.marry_votes === 10 ? 3 : cfg.marry_votes === 3 ? 5 : 10, cfg.bot_level)],
    ['b', `BOTS ${cfg.bot_level}`, 'amb', () => host.config(cfg.marry_votes, (cfg.bot_level + 1) % 4)],
    ['9', cfg.revealed ? 'REOPEN' : 'REVEAL SQL', 'cya', host.reveal],
  ] : [];

  const cycle = () => setLayout(layout === 1 ? 4 : layout === 4 ? 9 : 1);
  const keys = useRef({ actions, cycle });
  keys.current = { actions, cycle };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'c') { keys.current.cycle(); return; }
      const a = keys.current.actions.find((x) => x[0] === e.key);
      if (a) run(a[1], a[3]);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  // backup heartbeat: pg_cron ticks the market every second; a TV only nudges it when that has stalled
  // (more than 2.5 s since the last tick), e.g. in demo mode with no pg_cron. Fewer calls, no pile-ups.
  const lastTick = useRef<string | undefined>(undefined);
  lastTick.current = raw?.market.last_tick;
  useEffect(() => {
    const t = setInterval(() => {
      const lt = lastTick.current ? Date.parse(lastTick.current) : 0;
      if (Date.now() - lt > 2500) be.tick().catch(() => {});
    }, 1000);
    return () => clearInterval(t);
  }, [be]);

  // no sound on the TV (owner's call): fak and bruh play only on the phone of the person who taps

  const chaosIn = Math.max(0, Math.round((Date.parse(raw.market.next_chaos_at) - now) / 1000));

  return (
    <div className="tv-wrap">
      <div className="tv" style={{ transform: `scale(${scale})` }}>
        <div className="tv-cmd">
          <span className="badge">FKX</span>
          <span className="amb how ell">HOW IT WORKS: BUY pushes a price up · SELL pushes it down · SWIPE MARRY on your phone · {raw.market.marry_votes} votes = a REAL foreign key · LIST your own table</span>
          <span className={raw.market.status === 'open' ? 'up' : 'dn'}>● MKT {raw.market.status.toUpperCase()}</span>
          <span className="dim2">{raw.stocks.length} TABLES · {liveMarriages(raw).length} MARRIED · {raw.players.length} TRADERS</span>
          <span className="dn b">CHAOS IN {Math.floor(chaosIn / 60)}:{String(chaosIn % 60).padStart(2, '0')}</span>
          <span className="amb">{hhmmss(now)} SGT</span>
        </div>
        <div className="tv-grid2">
          <div className="col" style={{ gridTemplateRows: '540px minmax(0,1fr) 220px' }}>
            <Heatmap raw={raw} />
            <AllTables raw={raw} />
            <Traders raw={raw} />
          </div>
          <ChartGrid raw={raw} layout={layout} setLayout={setLayout} />
          <div className="col" style={{ gridTemplateRows: '186px 214px 262px minmax(0,1fr)' }}>
            <Join />
            <Love raw={raw} />
            <Sales raw={raw} />
            <Wire raw={raw} />
          </div>
        </div>
        <div className="tv-status">
          <button className="fkey" onClick={cycle}><b className="amb">C</b>{layout} CHART{layout > 1 ? 'S' : ''}</button>
          {actions.map(([k, label, c, f]) => (
            <button key={k} className="fkey" onClick={() => run(label, f)}><b className={c}>{k.toUpperCase()}</b>{label}</button>
          ))}
          {!host && <span className="dim">VIEW ONLY · open /#/tv?pin=YOURPIN to host</span>}
          <span style={{ flex: 1 }} />
          {flash && <span className="amb">{flash}</span>}
          <span className="up">● {be.mode === 'demo' ? 'DEMO · SUPABASE SQL IN THIS BROWSER' : 'REALTIME · SUPABASE'}</span>
        </div>
        <Breaking raw={raw} />
        {raw.market.revealed && <Reveal raw={raw} />}
      </div>
    </div>
  );
}

type Layout = 1 | 4 | 9;

function Panel({ n, title, sub, right, children }: { n: number; title: string; sub?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="p">
      <div className="h"><span>{n}) {title}</span>{right ?? (sub && <i>{sub}</i>)}</div>
      {children}
    </section>
  );
}

// heat colour from % change: deeper green or red the bigger the move, grey when flat (the arrow carries the sign too)
function heat(p: number) {
  const t = Math.min(1, Math.abs(p) / 6);
  if (Math.abs(p) < 0.15) return '#2A2A2A';
  return p > 0 ? `rgb(${Math.round(10 + 0 * t)}, ${Math.round(70 + 120 * t)}, ${Math.round(40 + 50 * t)})`
               : `rgb(${Math.round(90 + 140 * t)}, ${Math.round(28 + 10 * t)}, ${Math.round(28 + 10 * t)})`;
}

function Heatmap({ raw }: { raw: Raw }) {
  const W = 432, H = 500;
  const top = [...raw.stocks].sort((a, b) => mcap(b) - mcap(a)).slice(0, 15);   // the 15 biggest by market cap
  const tiles = treemap(top, W, H);
  const total = raw.stocks.reduce((a, s) => a + mcap(s), 0);
  return (
    <Panel n={1} title="HEATMAP" sub={`top ${top.length} by mcap · colour = 1h · ${compact(total)}`}>
      <div className="hm" style={{ width: W, height: H }}>
        {tiles.map(({ s, x, y, w, h }) => {
          const p = pct(s), big = w > 90 && h > 60, fs = Math.max(12, Math.min(30, Math.sqrt(w * h) / 8));   // label grows with the tile
          return (
            <div key={s.id} className="hm-t" style={{ left: x, top: y, width: w - 2, height: h - 2, background: heat(p) }} title={`${s.sym} ${fmt(s.price)} · mcap ${compact(mcap(s))}`}>
              {w > 46 && h > 26 && <b style={{ fontSize: fs }}>{s.sym}</b>}
              {w > 46 && h > 40 && <span style={{ fontSize: fs * 0.85 }}>{arrow(p)}{fmt(Math.abs(p), 1)}%</span>}
              {big && <i>{fmt(s.price)} · {compact(mcap(s))}</i>}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

function AllTables({ raw }: { raw: Raw }) {
  const rows = [...raw.stocks].sort((a, b) => mcap(b) - mcap(a));
  return (
    <Panel n={2} title="ALL TABLES" sub="price · book value · 1h change">
      <div className="at head"><span>TICKER</span><span>PRICE</span><span>BOOK</span><span>MCAP</span><span>1H %</span></div>
      {rows.map((s, i) => (
        <div key={s.id} className={'at' + (i % 2 ? ' alt' : '')}>
          <span className="amb b ell">{s.sym}</span>
          <span>{fmt(s.price)}</span>
          <span style={{ color: '#8A8A8A' }}>{fmt(s.fair)}</span>
          <span className="dim2">{compact(mcap(s))}</span>
          <span style={{ color: col(pct(s)) }}>{arrow(pct(s))}{fmt(Math.abs(pct(s)), 1)}%</span>
        </div>
      ))}
    </Panel>
  );
}

function Traders({ raw }: { raw: Raw }) {
  const rows = leaderboard(raw).slice(0, 10);
  return (
    <Panel n={3} title="TOP TRADERS" sub="start 1,000">
      {rows.length === 0 && <div className="dim" style={{ padding: 8 }}>No traders yet. Scan the QR to play.</div>}
      {rows.map((r, i) => (
        <div key={r.id} className="tr">
          <span className="dim">{i + 1}</span><span className="ell">{r.name} <i className="ttl">{r.title}</i></span><span>{fmt(r.worth, 0)}</span>
          <span style={{ color: col(r.pnl) }}>{signed(r.pnl, 1)}%</span>
        </div>
      ))}
    </Panel>
  );
}

// which table each chart slot shows: null = AUTO (next most traded). Saved per browser.
const SLOTS_KEY = 'fkx-slots';
const loadSlots = (): (string | null)[] => { try { const v = JSON.parse(localStorage.getItem(SLOTS_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

function ChartGrid({ raw, layout, setLayout }: { raw: Raw; layout: Layout; setLayout: (l: Layout) => void }) {
  const [slots, setSlots] = useState<(string | null)[]>(loadSlots);
  const pick = (i: number, id: string | null) => {
    const next = Array.from({ length: 9 }, (_, k) => slots[k] ?? null);
    next[i] = id;
    localStorage.setItem(SLOTS_KEY, JSON.stringify(next));
    setSlots(next);
  };
  const vol = volume5m(raw);
  // pinned slots first, then fill the AUTO slots with the most traded tables not already shown
  const ids = new Set(raw.stocks.map((x) => x.id));
  const pinned = Array.from({ length: layout }, (_, i) => (slots[i] && ids.has(slots[i]!) ? slots[i]! : null));
  const auto = top9(raw).concat([...raw.stocks]).filter((x) => !pinned.includes(x.id));
  const seen = new Set<string>();
  const tops = pinned.map((id) => {
    const st = id ? raw.stocks.find((x) => x.id === id)! : auto.find((x) => !seen.has(x.id));
    if (st) seen.add(st.id);
    return st;
  });
  // 4 charts stack as 4 wide rows; 9 is a 3×3 grid
  const cols = layout === 9 ? 3 : 1, rows = layout === 9 ? 3 : layout;
  const right = (
    <span className="lay">
      <i>dashed = book value · pick a table on each chart · C to switch</i>
      {([1, 4, 9] as Layout[]).map((l) => <button key={l} className={l === layout ? 'on' : ''} onClick={() => setLayout(l)}>{l}</button>)}
    </span>
  );
  return (
    <Panel n={4} title={layout === 1 ? 'MARKET · 1 CHART' : `MARKET · ${layout} CHARTS`} right={right}>
      <div className={'cgrid' + (layout === 1 ? ' one' : '')} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
        {tops.map((s, i) => s && (
          <MiniChart key={i + s.id} raw={raw} s={s} vol={vol.get(s.id) ?? 0} count={layout === 9 ? 30 : 60}
            picker={
              <select className="pick" value={pinned[i] ?? ''} onChange={(e) => pick(i, e.target.value || null)} aria-label={`Table shown in chart ${i + 1}`}>
                <option value="">AUTO</option>
                {[...raw.stocks].sort((a, b) => (a.id < b.id ? -1 : 1)).map((x) => <option key={x.id} value={x.id}>{x.sym}</option>)}
              </select>
            } />
        ))}
      </div>
    </Panel>
  );
}

function MiniChart({ raw, s, vol, count, picker }: { raw: Raw; s: Stock; vol: number; count: number; picker?: React.ReactNode }) {
  const cs = useMemo(() => candles(raw, s.id, 10000, count), [raw, s.id, count]);
  const W = 300, H = 160, cw = W / cs.length;
  // the book line is a reference: drawn only when it is near the candles, so a far-off book value never squashes the chart
  const ch = Math.max(...cs.map((c) => c.h)), cl = Math.min(...cs.map((c) => c.l));
  const book = s.fair <= ch * 1.15 && s.fair >= cl * 0.85;
  const hi = Math.max(book ? s.fair : 0, ch) * 1.01, lo = Math.min(book ? s.fair : Infinity, cl) * 0.99;
  const y = (v: number) => ((hi - v) / (hi - lo || 1)) * H;
  const st = statusOf(s);
  const p = pct(s);
  const partners = liveMarriages(raw).filter((m) => m.a === s.id || m.b === s.id).map((m) => (m.a === s.id ? m.b : m.a));
  return (
    <div className="mc" style={{ borderColor: st === 'NEW IPO' ? 'var(--cya)' : undefined }}>
      <div className="mc-h">
        <span className="amb ell" style={{ fontSize: 19, fontWeight: 800 }}>{s.sym} {picker}</span>
        <span style={{ fontSize: 21, fontWeight: 800, whiteSpace: 'nowrap' }}>{fmt(s.price)} <span style={{ fontSize: 14, color: col(p) }}>{arrow(p)}{fmt(Math.abs(p), 1)}%</span></span>
      </div>
      <div className="mc-s">
        <span className="ell" style={{ color: statusColor(st) }}>{st}{partners.length ? ` ♥ ${partners.join(', ')}` : ''}</span>
        <span>VOL 5M {vol}</span>
      </div>
      <div className="mc-c">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${s.sym} price chart`}>
          {book && <line x1="0" x2={W} y1={y(s.fair)} y2={y(s.fair)} stroke="#3AC7FF" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />}
          {cs.map((c, i) => {
            const color = c.c >= c.o ? '#00D26A' : '#FF3B3B', x = i * cw;
            return (
              <g key={c.t}>
                <rect x={x + cw / 2 - 0.75} width="1.5" y={y(c.h)} height={Math.max(1, y(c.l) - y(c.h))} fill={color} />
                <rect x={x + 2} width={cw - 4} y={y(Math.max(c.o, c.c))} height={Math.max(1.5, Math.abs(y(c.o) - y(c.c)))} fill={color} />
              </g>
            );
          })}
        </svg>
        {book && <span className="mc-fair" style={{ top: `${(y(s.fair) / H) * 100}%`, transform: y(s.fair) < H * 0.15 ? 'translateY(20%)' : undefined }}>BOOK {fmt(s.fair)}</span>}
      </div>
    </div>
  );
}

function Join() {
  const [qr, setQr] = useState('');
  useEffect(() => {
    QRCode.toDataURL(`${location.origin}${location.pathname}#/play`, { margin: 1, width: 300, color: { dark: '#000000', light: '#FFB000' } }).then(setQr);
  }, []);
  return (
    <Panel n={5} title="PLAY ON YOUR PHONE" sub="no sign-up">
      <div style={{ display: 'flex', gap: 14, padding: 8, alignItems: 'center' }}>
        {qr && <img src={qr} width={140} height={140} alt="QR code to join the game" />}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14 }}>
          <b className="amb" style={{ fontSize: 20 }}>SCAN TO TRADE</b>
          <span>1,000 coins to start</span>
          <span className="dim2">BUY · SELL · SWIPE · LIST</span>
          <span className="cya" style={{ fontSize: 12 }}>{location.host}/#/play</span>
        </div>
      </div>
    </Panel>
  );
}

function Love({ raw }: { raw: Raw }) {
  const need = raw.market.marry_votes;
  const rows = loveMeter(raw);
  return (
    <Panel n={6} title="LOVE METER" sub={`${need} net MARRY swipes = marriage`}>
      {rows.length === 0 && <div className="dim" style={{ padding: 8, fontSize: 13 }}>Every pair is married. Long live the schema.</div>}
      {rows.map((p) => (
        <div key={p.a + p.b} className="love">
          <div><span><span className="amb">{p.a}</span> × <span className="amb">{p.b}</span>{p.fk_from ? '' : <span className="dim"> (no key)</span>}</span><span className={p.love < 0 ? 'dn' : ''}>{p.love}/{need}</span></div>
          <div className="lbar"><div style={{ width: `${Math.max(0, Math.min(100, (p.love / need) * 100))}%` }} /></div>
        </div>
      ))}
    </Panel>
  );
}

function Sales({ raw }: { raw: Raw }) {
  const sym = new Map(raw.stocks.map((s) => [s.id, s.sym]));
  return (
    <Panel n={7} title="TIME & SALES" sub="every buy and sell, newest first">
      {raw.trades.slice(0, 11).map((t) => (
        <div key={t.id} className={'ts' + (t.player_id ? ' human' : '')}>
          <span className="dim">{hhmmss(t.at)}</span><span className="ell">{t.who}</span><span className="amb ell">{sym.get(t.stock_id)}</span>
          <span className={t.side === 'BUY' ? 'up' : 'dn'}>{t.side}</span><span>{t.qty}@{fmt(t.price)}</span>
        </div>
      ))}
    </Panel>
  );
}

const KIND: Record<string, string> = { marriage: 'up', divorce: 'dn', ipo: 'cya', spike: 'amb', rumor: 'amb', orphan: 'dn', chaos: 'dn', excuse: 'dn', info: 'dim2' };

function Wire({ raw }: { raw: Raw }) {
  return (
    <Panel n={8} title="NEWS WIRE" sub="events move prices">
      <div className="wire">
        {raw.news.slice(0, 7).map((n, i) => (
          <div key={n.id} className={i < 2 ? 'nw-hot nw-' + (KIND[n.kind] ?? 'dim2') : ''}>
            <b className={KIND[n.kind] ?? 'dim2'}>{hhmmss(n.at)}</b> {n.headline}
            {n.kind === 'excuse' && <div style={{ fontSize: 12, marginTop: 2 }}><span className="up">BELIEVE {n.believe}</span> · <span className="dn">DON'T BUY IT {n.doubt}</span> <span className="dim">· vote on your phone within 60 s</span></div>}
          </div>
        ))}
      </div>
    </Panel>
  );
}

// big banner for the events that matter, so the room looks up
const LOUD = new Set(['chaos', 'marriage', 'divorce', 'ipo']);
function Breaking({ raw }: { raw: Raw }) {
  const [shown, setShown] = useState<{ id: number; kind: string; text: string } | null>(null);
  const seen = useRef<number | null>(null);
  const top = raw.news[0];
  useEffect(() => {
    if (!top) return;
    if (seen.current !== null && top.id > seen.current) {
      const fresh = raw.news.find((n) => n.id > seen.current! && LOUD.has(n.kind));
      if (fresh) {
        setShown({ id: fresh.id, kind: fresh.kind, text: fresh.headline });
        const t = setTimeout(() => setShown(null), 6000);
        seen.current = top.id;
        return () => clearTimeout(t);
      }
    }
    seen.current = top.id;
  }, [top?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!shown) return null;
  const label = shown.kind === 'marriage' ? 'JUST MARRIED' : shown.kind === 'divorce' ? 'DIVORCE' : shown.kind === 'ipo' ? 'NEW LISTING' : 'BREAKING';
  return (
    <div key={shown.id} className={'breaking br-' + shown.kind} role="alert">
      <b>{label}</b><span>{shown.text}</span>
    </div>
  );
}

function Reveal({ raw }: { raw: Raw }) {
  const live = liveMarriages(raw);
  const winner = leaderboard(raw)[0];
  return (
    <div className="reveal">
      <div className="h" style={{ fontSize: 18, height: 36 }}><span>MARKET CLOSED · THE TWIST</span><i>you all just designed a schema</i></div>
      <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {winner && <div style={{ fontSize: 28 }}>RICHEST TRADER: <b className="amb">{winner.name}</b> · {fmt(winner.worth, 0)}</div>}
        <div className="dim2">Every marriage was a real ALTER TABLE on the sandbox schema. This is the migration you wrote together:</div>
        <pre className="sql">{live.length ? live.map((m) => m.sql).join('\n') : '-- nobody got married. a very lonely schema.'}</pre>
      </div>
    </div>
  );
}
