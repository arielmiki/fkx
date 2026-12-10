// Full-screen QR to the Supabase Builder Day voting page, for showing on a laptop or TV.
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export const VOTE_URL = 'https://supabase.com/builderday/city/singapore/p/fkx';

export default function Vote() {
  const [qr, setQr] = useState('');
  useEffect(() => {
    QRCode.toDataURL(VOTE_URL, { margin: 2, width: 1200, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#FFFFFF' } }).then(setQr);
  }, []);
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000', color: '#E6E6E6', font: '16px var(--mono)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5vw', padding: '4vh 5vw', boxSizing: 'border-box' }}>
      {qr && <img src={qr} alt="QR code to vote for $FKX" style={{ height: 'min(88vh, 55vw)', aspectRatio: '1', imageRendering: 'pixelated' }} />}
      <div style={{ maxWidth: '36vw' }}>
        <div style={{ display: 'inline-block', background: '#FFB000', color: '#000', fontWeight: 800, padding: '0.2em 0.5em', fontSize: 'clamp(20px, 2.4vw, 40px)' }}>$FKX</div>
        <h1 style={{ fontSize: 'clamp(40px, 6vw, 110px)', lineHeight: 1, margin: '0.4em 0 0.3em', color: '#FFB000' }}>VOTE FOR US</h1>
        <p style={{ fontSize: 'clamp(18px, 1.8vw, 32px)', margin: 0, lineHeight: 1.4 }}>Scan to vote for <b>Foreign Key Exchange</b> at Supabase Builder Day Singapore.</p>
        <p style={{ fontSize: 'clamp(12px, 1vw, 18px)', color: '#3AC7FF', marginTop: '1.5em', wordBreak: 'break-all' }}>{VOTE_URL.replace('https://', '')}</p>
      </div>
    </div>
  );
}
