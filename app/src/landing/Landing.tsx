// The front door: what $FKX is, in one screen, then it opens the terminal by itself.
// It also starts the market connection, so the terminal opens already full of data.
import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { arrow, fmt, pct } from '../derive';
import { useNow, useRaw } from '../useRaw';
import './landing.css';

const SECONDS = 15;

const STEPS = [
  { k: 'BUY / SELL', c: 'up', t: 'Tables are stocks', d: 'Every database table trades on the big screen. Buying pushes a price up ("fak"), selling pushes it down ("bruh").' },
  { k: 'SWIPE', c: 'amb', t: 'Marry two tables', d: 'Phones vote MARRY or NOPE on pairs. Enough love and the room runs a real ALTER TABLE … ADD FOREIGN KEY.' },
  { k: 'IPO', c: 'cya', t: 'List your own table', d: 'Pay 250 coins and a real table appears in the database, with its own ticker, live.' },
  { k: 'CHAOS', c: 'dn', t: 'Prod breaks. Often.', d: 'DELETE without WHERE, GDPR audits, the CEO discovers blockchain. Prices crash, then drift back to fair value.' },
];

const STACK = ['Anonymous Auth', 'Postgres functions', 'Row Level Security', 'Realtime', 'pg_cron · 1 s ticks', 'Real foreign keys'];

export default function Landing() {
  const raw = useRaw();
  const now = useNow(250);
  const [start] = useState(() => Date.now());
  const [leaving, setLeaving] = useState(false);
  const [qr, setQr] = useState('');
  const left = Math.max(0, SECONDS - (now - start) / 1000);

  const open = () => {
    if (leaving) return;
    setLeaving(true);
    setTimeout(() => { location.hash = '#/tv'; }, 600);
  };
  useEffect(() => { if (left <= 0) open(); });
  useEffect(() => {
    QRCode.toDataURL(`${location.origin}${location.pathname}#/play`, { margin: 1, width: 320, color: { dark: '#000000', light: '#FFB000' } }).then(setQr);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') open(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stocks = raw?.stocks ?? [];
  const tape = stocks.length ? [...stocks, ...stocks] : [];
  // the backdrop: the most active table's real last minutes, drawn as faint candles
  const hero = useMemo(() => {
    if (!raw?.ticks.length) return [];
    const byStock = new Map<string, number[]>();
    for (const t of [...raw.ticks].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
      const a = byStock.get(t.stock_id) ?? []; a.push(t.price); byStock.set(t.stock_id, a);
    }
    const series = [...byStock.values()].sort((a, b) => b.length - a.length)[0] ?? [];
    const out: { o: number; h: number; l: number; c: number }[] = [];
    for (let i = 0; i + 10 <= series.length; i += 10) {
      const w = series.slice(i, i + 10);
      out.push({ o: w[0], h: Math.max(...w), l: Math.min(...w), c: w[w.length - 1] });
    }
    return out.slice(-60);
  }, [raw?.ticks.length]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={'lp' + (leaving ? ' lp-out' : '')}>
      <Backdrop candles={hero} />
      <header className="lp-top">
        <span className="lp-badge">FKX</span>
        <span className="lp-dim">FOREIGN KEY EXCHANGE</span>
        <span className="lp-live"><i />{raw ? `MARKET OPEN · ${stocks.length} TABLES · ${raw.players.length} TRADERS` : 'CONNECTING TO THE EXCHANGE'}</span>
      </header>

      <div className="lp-tape" aria-hidden="true">
        <div className="lp-tape-run">
          {tape.map((s, i) => (
            <span key={i}><b>{s.sym}</b> {fmt(s.price)} <em className={pct(s) >= 0 ? 'up' : 'dn'}>{arrow(pct(s))}{fmt(Math.abs(pct(s)), 1)}%</em></span>
          ))}
        </div>
      </div>

      <main className="lp-main">
        <section className="lp-hero">
          <div className="lp-kicker">SUPABASE HACKATHON · LIVE MARKET</div>
          <h1>The stock market where <span>database tables</span> are the stocks.</h1>
          <p>Scan the code, get 1,000 coins, and trade. Every buy, swipe and crash is a real write to Postgres, and when two tables fall in love the room creates a <b>real foreign key</b>.</p>
          <div className="lp-cta">
            <button className="lp-btn" onClick={open}>OPEN TERMINAL <kbd>↵</kbd></button>
            <a className="lp-btn ghost" href="#/play">PLAY ON THIS DEVICE</a>
          </div>
          <div className="lp-stack">{STACK.map((x) => <span key={x}>{x}</span>)}</div>
        </section>

        <aside className="lp-join">
          {qr ? <img src={qr} alt="QR code to join the game on your phone" /> : <div className="lp-qr-ph" />}
          <b>SCAN TO TRADE</b>
          <span>{location.host}/#/play</span>
        </aside>

        <section className="lp-steps">
          {STEPS.map((s, i) => (
            <article key={s.k} style={{ animationDelay: `${0.15 + i * 0.12}s` }}>
              <div className={'lp-tag ' + s.c}>{String(i + 1).padStart(2, '0')} · {s.k}</div>
              <h2>{s.t}</h2>
              <p>{s.d}</p>
            </article>
          ))}
        </section>
      </main>

      <footer className="lp-foot">
        <div className="lp-bar"><div style={{ width: `${(1 - left / SECONDS) * 100}%` }} /></div>
        <div className="lp-foot-row">
          <span>OPENING THE TERMINAL IN <b>{Math.ceil(left)}s</b></span>
          <span className="lp-dim">press ENTER or click OPEN TERMINAL to skip</span>
        </div>
      </footer>
    </div>
  );
}

function Backdrop({ candles }: { candles: { o: number; h: number; l: number; c: number }[] }) {
  if (!candles.length) return <div className="lp-bg" />;
  const W = 1200, H = 400, cw = W / candles.length;
  const hi = Math.max(...candles.map((c) => c.h)), lo = Math.min(...candles.map((c) => c.l));
  const y = (v: number) => 20 + ((hi - v) / (hi - lo || 1)) * (H - 40);
  return (
    <div className="lp-bg" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {candles.map((c, i) => {
          const color = c.c >= c.o ? '#00D26A' : '#FF3B3B', x = i * cw;
          return (
            <g key={i}>
              <rect x={x + cw / 2 - 1} width="2" y={y(c.h)} height={Math.max(1, y(c.l) - y(c.h))} fill={color} />
              <rect x={x + 3} width={cw - 6} y={y(Math.max(c.o, c.c))} height={Math.max(2, Math.abs(y(c.o) - y(c.c)))} fill={color} />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
