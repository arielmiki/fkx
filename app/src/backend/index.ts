import type { Backend } from '../types';
import { createDemo } from './demo';
import { createSupabase } from './supabase';

let backend: Backend | null = null;

// Supabase when VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are set (and ?demo is absent); else the in-browser demo.
export function getBackend(): Backend {
  if (backend) return backend;
  // a phone embedded in the TV page (demo recordings) shares the TV's market
  try {
    const parentBackend = window.parent !== window ? (window.parent as unknown as { __fkx?: Backend }).__fkx : undefined;
    if (parentBackend) return (backend = parentBackend);
  } catch { /* cross-origin parent */ }
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  // accept ?pin= and ?demo either in the hash (#/tv?pin=) or the real query string (/?pin=)
  const params = new URLSearchParams(location.hash.split('?')[1] ?? '');
  new URLSearchParams(location.search).forEach((v, k) => params.set(k, v));
  const pin = params.get('pin');
  if (pin) sessionStorage.setItem('fkx-pin', pin);
  const demo = params.has('demo') || !url || !key;
  backend = demo ? createDemo() : createSupabase(url!, key!, sessionStorage.getItem('fkx-pin'), location.hash.startsWith('#/play'));
  (window as unknown as { __fkx?: Backend }).__fkx = backend;
  return backend;
}
