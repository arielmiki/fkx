// Trade sounds: "fak" on a buy, "bruh" on a sell (app/public/sfx/*.mp3).
// Browsers only allow sound after the person has tapped or clicked the page, and on phones the
// sound must start inside the tap itself, so the phone calls play() before it waits for the server.
type Kind = 'buy' | 'sell';
const FILE: Record<Kind, string> = { buy: '/sfx/fak.mp3', sell: '/sfx/bruh.mp3' };

const clips: Partial<Record<Kind, HTMLAudioElement>> = {};
const clip = (k: Kind) => (clips[k] ??= Object.assign(new Audio(FILE[k]), { preload: 'auto' }));

let muted = localStorage.getItem('fkx-mute') === '1';
let unlocked = false;
let last = 0;
const listeners = new Set<() => void>();

export const isMuted = () => muted;
export const setMuted = (m: boolean) => { muted = m; localStorage.setItem('fkx-mute', m ? '1' : '0'); };
export const isUnlocked = () => unlocked;
export const onUnlock = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

// the first tap or key press anywhere unlocks audio for the page
function unlock() {
  if (unlocked) return;
  unlocked = true;
  for (const k of ['buy', 'sell'] as Kind[]) {
    const a = clip(k);
    a.muted = true;
    a.play().then(() => { a.pause(); a.currentTime = 0; a.muted = false; }).catch(() => { a.muted = false; });
  }
  listeners.forEach((f) => f());
}
for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, unlock, { capture: true, passive: true });

export function play(k: Kind) {
  if (muted) return;
  const now = Date.now();
  if (now - last < 250) return; // a burst of trades plays once, not as noise
  last = now;
  const a = clip(k);
  a.currentTime = 0;
  a.play().catch(() => {});
}
