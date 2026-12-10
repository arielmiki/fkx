// The audience's phone: join, trade, swipe pairs nonstop, list a table, vote on press releases.
import { useMemo, useRef, useState } from 'react';
import { getBackend } from '../backend';
import { arrow, fmt, hhmmss, leaderboard, nextPair, pct, signed, statusColor, statusOf, houseQuote } from '../derive';
import type { Raw } from '../types';
import { useRaw } from '../useRaw';
import { play } from '../sfx';
import './phone.css';

type Tab = 'trade' | 'swipe' | 'portfolio' | 'news';
type Act = (f: () => Promise<void>, ok?: string) => void;

export default function Phone() {
  const raw = useRaw();
  const be = getBackend();
  const [tab, setTab] = useState<Tab>('trade');
  const [guide, setGuide] = useState(() => localStorage.getItem('fkx-guided') !== '1');
  const closeGuide = () => { localStorage.setItem('fkx-guided', '1'); setGuide(false); };
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const act: Act = async (f, ok) => {
    let next: { ok: boolean; text: string } | null = null;
    try { await f(); if (ok) next = { ok: true, text: ok }; } catch (e) { next = { ok: false, text: (e as Error).message }; }
    setMsg(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(null), 3000);
  };

  if (!raw) return <div className="ph"><div className="ph-load">FKX&gt; CONNECTING…</div></div>;
  const me = raw.players.find((p) => p.id === be.meId);
  if (!me) return <Join onJoin={(n) => act(() => be.join(n))} err={msg?.ok === false ? msg.text : null} demo={be.mode === 'demo'} />;

  return (
    <div className="ph">
      <header className="ph-top">
        <span className="badge">FKX</span>
        <button className="help" onClick={() => setGuide(true)} aria-label="How to play">?</button>
        <span className="dim2" style={{ textAlign: 'right', marginLeft: 'auto' }}>@{me.name} · #{leaderboard(raw).findIndex((r) => r.id === me.id) + 1} of {raw.players.length}<br /><b className="amb" style={{ fontSize: 12 }}>{leaderboard(raw).find((r) => r.id === me.id)?.title}</b></span>
      </header>
      {msg && <div className={msg.ok ? 'ph-ok' : 'ph-err'} role="status">{msg.text}</div>}
      <main className="ph-main">
        {tab === 'trade' && <TradeTab raw={raw} meId={me.id} act={act} />}
        {tab === 'swipe' && <SwipeTab raw={raw} act={act} />}
        {tab === 'portfolio' && <PortfolioTab raw={raw} meId={me.id} act={act} />}
        {tab === 'news' && <NewsTab raw={raw} act={act} />}
      </main>
      <nav className="ph-nav">
        {(['trade', 'swipe', 'portfolio', 'news'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'portfolio' ? 'WALLET' : t.toUpperCase()}</button>
        ))}
      </nav>
      {guide && <Guide onClose={closeGuide} />}
    </div>
  );
}

function Join({ onJoin, err, demo }: { onJoin: (n: string) => void; err: string | null; demo: boolean }) {
  const [name, setName] = useState('');
  return (
    <div className="ph" style={{ gap: 14, paddingBottom: 24 }}>
      <span className="badge" style={{ alignSelf: 'flex-start', fontSize: 22 }}>FKX</span>
      <h1 className="ph-h1">Foreign Key Exchange</h1>
      <p className="dim2" style={{ margin: 0 }}>Database tables are stocks. You get 1,000 coins. Get rich.</p>
      <ol className="how">
        <li><b className="up">BUY</b> pushes a price up, <b className="dn">SELL</b> pushes it down. Everyone sees it live.</li>
        <li><b className="amb">SWIPE</b> pairs of tables: MARRY or NOPE. Enough votes and they marry: a <b>real foreign key</b> is created. Married tables are worth more.</li>
        <li><b className="cya">LIST</b> your own table (IPO) from WALLET for 250 coins, once per game. You get 5 shares.</li>
        <li>Chaos hits every 2 minutes. Prices always drift back to their <b>fair value</b>.</li>
      </ol>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) onJoin(name.trim()); }} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label htmlFor="nm" className="dim">TRADER NAME</label>
        <input id="nm" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} placeholder="e.g. drop_table_andi" autoFocus />
        <button className="btn buy" type="submit">START TRADING</button>
      </form>
      {err && <div className="ph-err" role="alert">{err}</div>}
      {demo && <p className="dim" style={{ fontSize: 12 }}>DEMO MODE: the market runs in this browser only. Connect Supabase to play together.</p>}
    </div>
  );
}

function TradeTab({ raw, meId, act }: { raw: Raw; meId: string; act: Act }) {
  const be = getBackend();
  const [sel, setSel] = useState(raw.stocks[0]?.id);
  const [qty, setQty] = useState(1);
  const me = raw.players.find((p) => p.id === meId)!;
  const lb = leaderboard(raw).find((r) => r.id === meId)!;
  const s = raw.stocks.find((x) => x.id === sel) ?? raw.stocks[0];
  const h = raw.holdings.find((x) => x.player_id === meId && x.stock_id === s.id);
  const st = statusOf(s);
  return (
    <>
      <div className="card">
        <div className="dim">NET WORTH</div>
        <div style={{ fontSize: 30, fontWeight: 800 }}>{fmt(lb.worth, 0)} <span style={{ fontSize: 15, color: lb.pnl >= 0 ? 'var(--up)' : 'var(--dn)' }}>{signed(lb.pnl, 1)}%</span></div>
        <div className="dim2" style={{ fontSize: 13 }}>CASH {fmt(me.cash)} · SHARES {fmt(lb.worth - me.cash)}</div>
      </div>
      <div className="card">
        <div className="row"><b className="amb" style={{ fontSize: 22 }}>{s.sym}</b>
          <span style={{ fontSize: 18 }}>{fmt(s.price)} <span style={{ fontSize: 13, color: pct(s) >= 0 ? 'var(--up)' : 'var(--dn)' }}>{arrow(pct(s))}{fmt(Math.abs(pct(s)), 1)}%</span></span></div>
        <div className="row" style={{ fontSize: 13 }}>
          <span style={{ color: statusColor(st) }}>{st}</span>
          <span className="dim2">FAIR <b className={s.price < s.fair ? 'cya' : ''}>{fmt(s.fair)}</b> {s.price < s.fair ? '(cheap)' : '(pricey)'}</span>
        </div>
        <p className="profile">"{s.profile}"</p>
        <div className="dim" style={{ fontSize: 12 }}>YOU OWN {h?.qty ?? 0}{h?.qty ? ` · AVG ${fmt(h.avg)}` : ''}</div>
        <div className="row">
          <button className="step" aria-label="Fewer shares" onClick={() => setQty(Math.max(1, qty - 1))}>−</button>
          <span style={{ fontSize: 17, textAlign: 'center' }}>{qty} share{qty > 1 ? 's' : ''}</span>
          <button className="step" aria-label="More shares" onClick={() => setQty(Math.min(50, qty + 1))}>+</button>
        </div>
        <div className="two" style={{ fontSize: 12, textAlign: 'center' }}>
          <span className="dim2">PAY ~<b style={{ color: 'var(--up)' }}>{fmt(houseQuote(s, qty, 'buy'))}</b> · ASK {fmt(houseQuote(s, 1, 'buy'))}</span>
          <span className="dim2">GET ~<b style={{ color: 'var(--dn)' }}>{fmt(houseQuote(s, qty, 'sell'))}</b> · BID {fmt(houseQuote(s, 1, 'sell'))}</span>
        </div>
        <div className="two">
          <button className="btn buy" onClick={() => { play('buy'); act(() => be.trade(s.id, qty), `Bought ${qty} ${s.sym}. fak.`); }}>BUY</button>
          <button className="btn sell" onClick={() => { play('sell'); act(() => be.trade(s.id, -qty), `Sold ${qty} ${s.sym}. bruh.`); }} disabled={(h?.qty ?? 0) < qty}>SELL</button>
        </div>
      </div>
      <div className="dim" style={{ fontSize: 12 }}>MARKET · tap to select</div>
      {raw.stocks.map((x) => {
        const mine = raw.holdings.find((y) => y.player_id === meId && y.stock_id === x.id)?.qty;
        return (
          <button key={x.id} className={'mkt' + (x.id === s.id ? ' on' : '')} onClick={() => setSel(x.id)}>
            <span><b className="amb">{x.sym}</b> <span style={{ fontSize: 11, color: statusColor(statusOf(x)) }}>{statusOf(x)}</span>{mine ? <span className="dim2" style={{ fontSize: 11 }}> · own {mine}</span> : null}</span>
            <span>{fmt(x.price)} <span style={{ color: pct(x) >= 0 ? 'var(--up)' : 'var(--dn)' }}>{arrow(pct(x))}{fmt(Math.abs(pct(x)), 1)}%</span></span>
          </button>
        );
      })}
    </>
  );
}

function SwipeTab({ raw, act }: { raw: Raw; act: Act }) {
  const be = getBackend();
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [count, setCount] = useState(0);
  // pick once per vote, not on every realtime refresh
  const card = useMemo(() => nextPair(raw, skip), [count, raw.stocks.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!card) return <div className="card"><b className="amb">YOU SWIPED EVERY PAIR</b><p className="dim2">Each pair can be voted again after 3 minutes. Go trade meanwhile.</p></div>;
  const { a, b, fk } = card;
  const pair = raw.pairs.find((p) => p.a === a.id && p.b === b.id);
  const need = raw.market.marry_votes;
  const love = pair?.love ?? 0;
  const vote = (yes: boolean) => act(async () => {
    await be.swipe(a.id, b.id, yes);
    setSkip(new Set(skip).add(`${a.id}|${b.id}`));
    setCount(count + 1);
  }, yes ? `♥ ${a.id} × ${b.id}: +1 love, both +0.3%` : `✕ ${a.id} × ${b.id}: −1 love, both −0.3%`);
  return (
    <>
      <div className="row"><b style={{ fontSize: 20 }}>Should these two get married?</b><span className="dim">#{count + 1}</span></div>
      <div className="two">
        {[a, b].map((s) => (
          <div key={s.id} className="card" style={{ gap: 3 }}>
            <b className="amb">{s.sym}</b>
            <span style={{ fontSize: 13 }}>{fmt(s.price)}</span>
            {s.cols.map((c) => <span key={c} className={c === fk?.col ? 'amb' : 'dim2'} style={{ fontSize: 12 }}>{c}</span>)}
          </div>
        ))}
      </div>
      <div className="card">
        <div className="row"><b style={{ fontSize: 15 }}>{pair?.status === 'married' ? 'ALREADY MARRIED. NOPE votes push toward divorce.' : `LOVE ${love}/${need}`}</b><span className="dim2" style={{ fontSize: 12 }}>{pair ? `${pair.yes} ♥ · ${pair.no} ✕` : 'first vote'}</span></div>
        {pair?.status !== 'married' && <div className="lbar"><div style={{ width: `${Math.max(0, Math.min(100, (love / need) * 100))}%` }} /></div>}
        <div className="dim2" style={{ fontSize: 13 }}>{fk ? `${fk.from}.${fk.col} points at ${fk.to}.id. A real match.` : 'No shared key. They can marry for love, but no foreign key gets created.'}</div>
        {fk && <code className="sqlmini">ALTER TABLE {fk.from} ADD FOREIGN KEY ({fk.col}) REFERENCES {fk.to}(id);</code>}
      </div>
      <div className="two">
        <button className="btn sell big" onClick={() => vote(false)}>✕ NOPE</button>
        <button className="btn buy big" onClick={() => vote(true)}>♥ MARRY</button>
      </div>
      <div className="dim" style={{ fontSize: 12, textAlign: 'center', lineHeight: 1.5 }}>{need} net votes with 70% MARRY = marriage: fair value +10% for both.<br />Tip: buy before the wedding.</div>
    </>
  );
}

function ListTab({ raw, meId, act }: { raw: Raw; meId: string; act: Act }) {
  const be = getBackend();
  const [name, setName] = useState('');
  const [cols, setCols] = useState('');
  const me = raw.players.find((p) => p.id === meId)!;
  const done = !!me.last_ipo_at;
  const list = cols.split(',').map((c) => c.trim()).filter(Boolean);
  const matches = raw.stocks.filter((s) => list.some((c) => c.endsWith('_id') && (c.slice(0, -3) === s.id || c.slice(0, -3) + 's' === s.id || c.slice(0, -3) + 'es' === s.id)));
  const mine = raw.stocks.filter((s) => s.listed_by === meId);
  return (
    <>
      <div className="card">
        <b className="cya" style={{ fontSize: 18 }}>LIST A TABLE (IPO)</b>
        <p className="dim2" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>Creates a real table in the sandbox schema and a new stock on the big screen. Costs <b className="amb">250 coins</b>; you get 5 shares. Once per game. Add a column like <b className="amb">user_id</b> so it can marry <b>users</b>.</p>
        <label htmlFor="tn" className="dim">TABLE NAME</label>
        <input id="tn" value={name} maxLength={24} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="e.g. invoices" />
        <label htmlFor="tc" className="dim">COLUMNS (comma separated, max 8)</label>
        <input id="tc" value={cols} onChange={(e) => setCols(e.target.value.toLowerCase())} placeholder="order_id, amount, memo" />
        {matches.length > 0 && <div className="up" style={{ fontSize: 13 }}>Can marry: {matches.map((m) => m.sym).join(', ')}</div>}
        <div className="row" style={{ fontSize: 13 }}><span className="dim">YOUR CASH</span><b className={me.cash < 250 ? 'dn' : ''}>{fmt(me.cash)}</b></div>
        <button className="btn buy" disabled={!name || !list.length || done || me.cash < 250}
          onClick={() => act(async () => { await be.listTable(name, list); setName(''); setCols(''); }, `$${name.toUpperCase()} is listed. You own 5 shares.`)}>
          {done ? 'YOU ALREADY LISTED A TABLE' : me.cash < 250 ? 'NEED 250 COINS' : 'RING THE BELL · 250'}
        </button>
        <div className="dim" style={{ fontSize: 12 }}>{raw.stocks.length}/20 tables listed · one listing per player</div>
      </div>
      {mine.length > 0 && <div className="dim" style={{ fontSize: 12 }}>YOUR COMPANIES</div>}
      {mine.map((s) => (
        <div key={s.id} className="mkt"><span><b className="amb">{s.sym}</b> <span className="dim" style={{ fontSize: 11 }}>{s.cols.join(' · ')}</span></span><span>{fmt(s.price)}</span></div>
      ))}
    </>
  );
}

function PortfolioTab({ raw, meId, act }: { raw: Raw; meId: string; act: Act }) {
  const me = raw.players.find((p) => p.id === meId)!;
  const lb = leaderboard(raw);
  const mine = lb.find((r) => r.id === meId)!;
  const rows = raw.holdings.filter((h) => h.player_id === meId && h.qty > 0).map((h) => {
    const s = raw.stocks.find((x) => x.id === h.stock_id)!;
    const value = h.qty * s.price, cost = h.qty * h.avg;
    return { h, s, value, pnl: value - cost, pct: cost ? (value / cost - 1) * 100 : 0 };
  }).sort((a, b) => b.value - a.value);
  const trades = raw.trades.filter((t) => t.player_id === meId).slice(0, 8);
  return (
    <>
      <div className="card">
        <div className="dim">BALANCE</div>
        <div style={{ fontSize: 30, fontWeight: 800 }}>{fmt(mine.worth, 0)} <span style={{ fontSize: 15, color: mine.pnl >= 0 ? 'var(--up)' : 'var(--dn)' }}>{signed(mine.pnl, 1)}%</span></div>
        <div className="two" style={{ fontSize: 13 }}>
          <div><div className="dim">CASH</div><b>{fmt(me.cash)}</b></div>
          <div><div className="dim">IN STOCKS</div><b>{fmt(mine.worth - me.cash)}</b></div>
        </div>
        <div className="row" style={{ fontSize: 13 }}><span className="dim">RANK</span><b className="amb">#{lb.findIndex((r) => r.id === meId) + 1} of {lb.length} · {mine.title}</b></div>
      </div>
      <div className="dim" style={{ fontSize: 12 }}>HOLDINGS</div>
      {rows.length === 0 && <div className="card dim2" style={{ fontSize: 13 }}>No shares yet. Go to TRADE and buy something.</div>}
      {rows.map(({ h, s, value, pnl, pct: p }) => (
        <div key={s.id} className="mkt" style={{ flexDirection: 'column', gap: 4 }}>
          <div className="row"><b className="amb">{s.sym}</b><b>{fmt(value)}</b></div>
          <div className="row dim2" style={{ fontSize: 12 }}>
            <span>{h.qty} × {fmt(s.price)} · avg {fmt(h.avg)}</span>
            <span style={{ color: pnl >= 0 ? 'var(--up)' : 'var(--dn)' }}>{signed(pnl)} ({signed(p, 1)}%)</span>
          </div>
        </div>
      ))}
      {trades.length > 0 && <div className="dim" style={{ fontSize: 12 }}>YOUR LAST TRADES</div>}
      {trades.map((t) => (
        <div key={t.id} className="row" style={{ fontSize: 13, padding: '2px 4px' }}>
          <span className={t.side === 'BUY' ? 'up' : 'dn'}>{t.side}</span>
          <span className="amb">{raw.stocks.find((x) => x.id === t.stock_id)?.sym}</span>
          <span>{t.qty} @ {fmt(t.price)}</span>
        </div>
      ))}
      <ListTab raw={raw} meId={meId} act={act} />
    </>
  );
}

const STEPS = [
  { t: 'Tables are stocks', d: 'Every database table is a company on the big screen. You start with 1,000 coins. Richest trader wins.', c: 'amb' },
  { t: 'BUY makes it go up', d: 'Buying pushes the price up, selling pushes it down, and the whole room hears it: "fak" on a buy, "bruh" on a sell.', c: 'up' },
  { t: 'SWIPE to marry tables', d: 'Vote MARRY or NOPE on pairs. Enough votes and they marry: a real foreign key is created and both prices jump. Buy before the wedding.', c: 'amb' },
  { t: 'LIST your own table', d: 'In WALLET, pay 250 coins to launch your own table (IPO) on the big screen. You get 5 shares. Add a column like user_id so it can marry.', c: 'cya' },
  { t: 'Watch for chaos', d: 'Every ~2 minutes something breaks: DELETE without WHERE, GDPR audits, the CEO discovers blockchain. Prices always drift back to fair value.', c: 'dn' },
];

function Guide({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0);
  const st = STEPS[i];
  return (
    <div className="guide" role="dialog" aria-modal="true" aria-label="How to play">
      <div className="guide-card">
        <div className="row"><span className="badge">HOW TO PLAY</span><span className="dim">{i + 1}/{STEPS.length}</span></div>
        <b className={st.c} style={{ fontSize: 24, lineHeight: 1.2 }}>{st.t}</b>
        <p className="dim2" style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>{st.d}</p>
        <div className="dots">{STEPS.map((_, k) => <span key={k} className={k === i ? 'on' : ''} />)}</div>
        <div className="two">
          <button className="btn sell" onClick={onClose}>SKIP</button>
          <button className="btn buy" onClick={() => (i < STEPS.length - 1 ? setI(i + 1) : onClose())}>{i < STEPS.length - 1 ? 'NEXT' : "LET'S TRADE"}</button>
        </div>
      </div>
    </div>
  );
}

function NewsTab({ raw, act }: { raw: Raw; act: Act }) {
  const be = getBackend();
  return (
    <>
      {raw.news.slice(0, 20).map((n) => (
        <div key={n.id} className={'card' + (n.kind === 'excuse' ? ' exc' : '')}>
          <div className="dim" style={{ fontSize: 11 }}>{hhmmss(n.at)} · {n.kind.toUpperCase()}</div>
          <div style={{ fontSize: 14, lineHeight: 1.4 }}>{n.headline}</div>
          {n.kind === 'excuse' && (raw.myNewsVotes.includes(n.id) || Date.now() - Date.parse(n.at) > 60_000 ? (   // votes close after 60 s
            <div className="dim2" style={{ fontSize: 13 }}>BELIEVE {n.believe} · DON'T BUY IT {n.doubt}</div>
          ) : (
            <div className="two">
              <button className="btn buy" onClick={() => act(() => be.voteNews(n.id, true), 'Believed. The chart twitches up.')}>BELIEVE</button>
              <button className="btn sell" onClick={() => act(() => be.voteNews(n.id, false), 'Doubted. The chart twitches down.')}>DON'T BUY IT</button>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}
