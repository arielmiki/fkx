import { useEffect, useState } from 'react';
import Landing from './landing/Landing';
import Phone from './phone/Phone';
import Terminal from './tv/Terminal';
import Vote from './vote/Vote';

// /       → the landing page (explains the game, then opens the terminal by itself)
// #/tv    → the trading terminal (the big screen)
// #/play  → the phone controller
// #/vote  → a big QR to the hackathon voting page
// A phone that opens the bare site is sent to #/play, so the plain link works for players too.
const isPhone = () => matchMedia('(pointer: coarse)').matches && innerWidth < 800;
// before the first render, so the backend starts in phone mode
if (!location.hash.startsWith('#/play') && !location.hash.startsWith('#/tv') && !location.hash.startsWith('#/vote') && isPhone()) location.hash = '#/play';

export default function App() {
  const [route, setRoute] = useState(location.hash);
  useEffect(() => {
    const f = () => setRoute(location.hash);
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  if (route.startsWith('#/play')) return <Phone />;
  if (route.startsWith('#/tv')) return <Terminal />;
  if (route.startsWith('#/vote')) return <Vote />;
  return <Landing />;
}
