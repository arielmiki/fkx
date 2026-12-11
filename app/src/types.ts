// Row shapes, mirroring supabase/migrations/*_fkx.sql. Both backends produce a Raw.

export interface Market {
  status: 'open' | 'closed'; revealed: boolean; marry_votes: number; bot_level: number; next_chaos_at: string; last_tick?: string;
}
export interface Stock {
  id: string; sym: string; cols: string[]; profile: string;
  base: number; fair: number; price: number; open: number; high: number; low: number;
  volume: number; marriages: number; refs: number; listed_by: string | null; listed_at: string; orphan_since: string | null;
  // the house market maker's quote (see the order book in the migration)
  spread: number; depth: number; heat: number; shock?: number; sentiment: number; ref_price: number | null;
}
export interface Player { id: string; name: string; cash: number; last_ipo_at: string | null; bot: string | null }
export interface Holding { player_id: string; stock_id: string; qty: number; avg: number }
export interface Trade { id: number; player_id: string | null; who: string; stock_id: string; side: 'BUY' | 'SELL'; qty: number; price: number; at: string }
export interface Tick { id: number; stock_id: string; price: number; fair: number; volume: number; at: string }
export interface Pair {
  a: string; b: string; fk_from: string | null; fk_col: string | null; fk_to: string | null;
  compat: number; yes: number; no: number; love: number; status: 'single' | 'married';
}
export interface Marriage { id: number; a: string; b: string; fk_from: string | null; fk_to: string | null; sql: string; applied: boolean; at: string; divorced_at: string | null }
export interface News { id: number; kind: string; syms: string[]; headline: string; believe: number; doubt: number; at: string }

export interface Raw {
  market: Market;
  stocks: Stock[];
  players: Player[];
  holdings: Holding[];
  trades: Trade[];      // newest first
  ticks: Tick[];        // oldest first, last ~10 minutes
  pairs: Pair[];
  marriages: Marriage[];
  news: News[];         // newest first
  mySwipes: { a: string; b: string; at: string }[];
  myNewsVotes: number[];
}

export type EventKind = 'delete' | 'prod_down' | 'migration' | 'blockchain' | 'gdpr' | 'n_plus_one' | 'index' | 'cascade';

export interface Backend {
  mode: 'supabase' | 'demo';
  meId: string | null;
  subscribe(cb: (raw: Raw) => void): () => void;
  join(name: string): Promise<void>;
  trade(stock: string, qty: number): Promise<void>;
  swipe(a: string, b: string, yes: boolean): Promise<void>;
  listTable(name: string, cols: string[]): Promise<void>;
  voteNews(id: number, believe: boolean): Promise<void>;
  tick(): Promise<void>;
  host: {
    event(kind: EventKind): Promise<void>;
    config(marryVotes: number, botLevel: number): Promise<void>;
    reveal(): Promise<void>;
  } | null;
}
