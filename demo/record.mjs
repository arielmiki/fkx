// Records the $FKX demo: real app in demo mode, phone embedded beside the TV, captions on top.
import { chromium } from 'playwright';

const BASE = process.argv[2] ?? 'http://127.0.0.1:5173';
const OUT = process.argv[3];
const EXE = process.argv[4];

const b = await chromium.launch({ executablePath: EXE });
const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } } });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
const t0 = Date.now();
const mark = (s) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(5), s);
const wait = (ms) => page.waitForTimeout(ms);

await page.goto(`${BASE}/#/tv?demo`);
await page.waitForSelector('.tv-grid');

// overlay: title card, caption bar, phone frame
await page.evaluate(() => {
  const css = document.createElement('style');
  css.textContent = `
    #ov-title{position:fixed;inset:0;z-index:100;pointer-events:none;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;font-family:'JetBrains Mono',monospace;transition:opacity .8s}
    #ov-title .b{background:#FFB000;color:#000;font-weight:800;font-size:96px;padding:6px 28px}
    #ov-title .t{color:#E6E6E6;font-size:44px;font-weight:800}
    #ov-title .s{color:#8A8A8A;font-size:26px;text-align:center;line-height:1.5}
    #ov-cap{pointer-events:none;position:fixed;left:50%;bottom:58px;transform:translateX(-50%) translateY(20px);z-index:90;max-width:1500px;background:rgba(0,0,0,.92);border:2px solid #FFB000;color:#fff;font:800 34px/1.35 'JetBrains Mono',monospace;padding:16px 28px;text-align:center;opacity:0;transition:opacity .35s, transform .35s}
    #ov-cap.on{opacity:1;transform:translateX(-50%) translateY(0)}
    #ov-cap b{color:#FFB000}
    #ov-phone{position:fixed;right:28px;top:76px;width:390px;height:844px;z-index:80;border:3px solid #FFB000;border-radius:28px;overflow:hidden;background:#000;box-shadow:0 0 0 10px #111, 0 20px 80px rgba(0,0,0,.9);transform:translateX(480px);transition:transform .6s cubic-bezier(.2,.8,.2,1)}
    #ov-phone.on{transform:translateX(0)}
    #ov-phone iframe{width:100%;height:100%;border:0}
    #ov-tag{position:fixed;right:28px;top:40px;z-index:81;color:#FFB000;font:800 18px 'JetBrains Mono',monospace;opacity:0;transition:opacity .4s}
    #ov-tag.on{opacity:1}`;
  document.head.appendChild(css);
  document.body.insertAdjacentHTML('beforeend', `
    <div id="ov-title"></div><div id="ov-cap"></div>
    <div id="ov-tag">AUDIENCE PHONE</div>
    <div id="ov-phone"><iframe id="phone" src="/#/"></iframe></div>`);
  window.__title = (html) => { const t = document.getElementById('ov-title'); if (html) { t.innerHTML = html; t.style.opacity = 1; } else t.style.opacity = 0; };
  window.__cap = (html) => { const c = document.getElementById('ov-cap'); if (html) { c.innerHTML = html; c.classList.add('on'); } else c.classList.remove('on'); };
  window.__phone = (on) => { document.getElementById('ov-phone').classList.toggle('on', on); document.getElementById('ov-tag').classList.toggle('on', on); };
  // a livelier market for the recording
  window.__busy = setInterval(() => window.__fkx.host.tick(), 2000);
});
const ev = (js) => page.evaluate(js);
const cap = (h) => ev(`window.__cap(${JSON.stringify(h)})`);
const phone = page.frameLocator('#phone');

// 0 · title
await ev(`window.__title('<div class=b>$FKX</div><div class=t>Foreign Key Exchange</div><div class=s>A stock market where every stock is a database table.<br>Built on Supabase.</div>')`);
mark('title'); await wait(4200);
await ev('window.__title(null)'); await wait(900);

// 1 · the terminal
await cap('Meet <b>$FKX</b>: a live trading terminal where every stock is a <b>database table</b>.');
mark('terminal'); await wait(5500);

// 2 · join
await ev('window.__phone(true)');
await cap('The audience scans the QR code and joins from their phone.');
mark('join'); await wait(1200);
for (let i = 1; i <= 4; i++) { await phone.locator('#nm').fill('budi'.slice(0, i)); await wait(150); }
await wait(400);
await phone.getByText('START TRADING').click();
await wait(1800);

// 3 · trade
await cap('Everyone starts with <b>1,000</b> coins. Buy the tables you believe in.');
mark('trade');
await phone.locator('button.mkt', { hasText: '$ORDERS' }).click(); await wait(500);
for (let i = 0; i < 3; i++) { await phone.getByLabel('More shares').click(); await wait(220); }
await phone.getByRole('button', { name: 'BUY', exact: true }).click(); await wait(1300);
await phone.locator('button.mkt', { hasText: '$USERS' }).click(); await wait(500);
await phone.getByRole('button', { name: 'BUY', exact: true }).click(); await wait(2200);

// 4 · swipe round
await ev('window.__fkx.host.nextRound()');
await cap('Swipe round: should <b>orders</b> and <b>users</b> get married?');
mark('swipe'); await wait(1200);
await phone.getByRole('button', { name: /SWIPE/ }).click(); await wait(3200);
await phone.getByRole('button', { name: '♥ MARRY' }).click();
await wait(3500);

// 5 · marriage
await ev('window.__fkx.host.closeRound()');
await cap('The room says yes. $FKX runs a <b>real</b> ALTER TABLE … ADD FOREIGN KEY. Both stocks jump <b>+25%</b>.');
mark('married'); await wait(7000);

// 6 · crash
await ev('window.__fkx.host.event("delete")');
await cap('Then the host causes chaos: an intern runs <b>DELETE without WHERE</b>.');
mark('crash'); await wait(5500);

// 7 · press release vote
await cap('Every crash comes with a <b>press release</b>. The room decides whether to believe it.');
mark('excuse');
await phone.getByRole('button', { name: 'NEWS' }).click(); await wait(2200);
await phone.getByRole('button', { name: "DON'T BUY IT" }).first().click(); await wait(3500);

// 8 · reveal
await ev('window.__phone(false)');
await cap(null); await wait(500);
await ev('window.__fkx.host.reveal()');
await wait(700);
await cap('The twist: every marriage was a <b>real schema change</b>. The room just designed a database.');
mark('reveal'); await wait(7000);

// 9 · end card
await cap(null);
await ev(`window.__title('<div class=b>$FKX</div><div class=s>Anonymous Auth · Row Level Security · Realtime<br>Postgres functions · real DDL in a sandbox schema</div><div class=t style=\"color:#FFB000\">Supabase Hackathon</div>')`);
mark('end'); await wait(4500);

await ev('clearInterval(window.__busy)');
const video = page.video();
await ctx.close();
console.log('video', await video.path());
console.log('errors', JSON.stringify(errs));
await b.close();
