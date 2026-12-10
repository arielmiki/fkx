import { useEffect, useState } from 'react';
import Phone from './phone/Phone';
import Terminal from './tv/Terminal';

// #/play → the phone controller; everything else → the big screen.
// A phone that opens the bare site is sent to #/play, so the plain link works for players too.
const isPhone = () => matchMedia('(pointer: coarse)').matches && innerWidth < 800;
// before the first render, so the backend starts in phone mode
if (!location.hash.startsWith('#/play') && !location.hash.startsWith('#/tv') && isPhone()) location.hash = '#/play';

export default function App() {
  const [route, setRoute] = useState(location.hash);
  useEffect(() => {
    const f = () => setRoute(location.hash);
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return route.startsWith('#/play') ? <Phone /> : <Terminal />;
}
