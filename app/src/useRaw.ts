import { useEffect, useState } from 'react';
import { getBackend } from './backend';
import type { Raw } from './types';

export function useRaw(): Raw | null {
  const [raw, setRaw] = useState<Raw | null>(null);
  useEffect(() => getBackend().subscribe(setRaw), []);
  return raw;
}

// re-render every `ms` (clock, countdowns)
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
