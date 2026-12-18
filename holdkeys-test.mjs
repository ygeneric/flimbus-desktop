import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const dir = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const electron = require(path.join(dir, 'node_modules', 'electron'));
const koffi = require(path.join(dir, 'node_modules', 'koffi'));
const URL_ = process.env.FLIMBUS_URL || 'http://localhost:5220';
process.env.BASE = URL_;
const { launch, phone, pair, sleep, DESKTOP } = await import('../test/lib-pair.mjs');
const PORT = 9461;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'flimbus-desktop-'));
let failed = 0;
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) failed++; };

const user32 = koffi.load('user32.dll');
const keybd = user32.func('void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)');
const foreground = user32.func('void * __stdcall GetForegroundWindow()');
const threadPid = user32.func('uint32_t __stdcall GetWindowThreadProcessId(void *hWnd, _Out_ uint32_t *pid)');
const showWindow = user32.func('bool __stdcall ShowWindow(void *hWnd, int nCmdShow)');
const F13 = 0x7c;
const F14 = 0x7d;
const press = (vk) => keybd(vk, 0, 0, 0);
const release = (vk) => keybd(vk, 0, 2, 0);

const app = spawn(electron, [dir, '--remote-debugging-port=' + PORT, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], { env: { ...process.env, FLIMBUS_URL: URL_, FLIMBUS_USER_DATA: data }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
app.stdout.on('data', (d) => { log += d; });
app.stderr.on('data', (d) => { log += d; });
let edge = null;

try {
  let browser = null;
  for (let i = 0; i < 40 && !browser; i++) {
    try { browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:' + PORT, defaultViewport: null }); } catch { await sleep(500); }
  }
  if (!browser) throw new Error('could not attach to the app\n' + log);
  let page = null;
  for (let i = 0; i < 40 && !page; i++) {
    page = (await browser.pages()).find((p) => p.url().startsWith(URL_));
    if (!page) await sleep(400);
  }
  if (!page) throw new Error('app page not found | ' + log.slice(-1500));
  await sleep(1200);

  const keys = await page.evaluate(() => Object.keys(window.flimbusDesktop || {}).sort().join(','));
  check('the bridge has the expected calls', keys.includes('holdKeys') && keys.includes('setBinds') && keys.includes('onBind') && keys.includes('notify'), keys);
  const sup = await page.evaluate(async () => window.flimbusDesktop.holdKeys({ ptt: 'F13', ptm: 'NotAKey' }));
  check('a real key is accepted and a made up one is refused', sup && sup.ptt === true && sup.ptm === false, JSON.stringify(sup));
  const layout = await page.evaluate(async () => window.flimbusDesktop.holdKeys({ ptt: 'Backquote', ptm: 'KeyV' }));
  check('letter and symbol keys resolve on this keyboard layout', layout && layout.ptt && layout.ptm, JSON.stringify(layout));
  await page.evaluate(async () => window.flimbusDesktop.holdKeys({ ptt: '', ptm: '' }));

  const errors = [];
  edge = await launch();
  const A = { page, name: 'app' };
  const B = await phone(edge, 'bob', errors, DESKTOP);
  await pair(A, B);

  const st = (P) => P.page.evaluate(async () => {
    const { calls } = await import('/js/call.js');
    const c = calls.call;
    if (!c) return null;
    return { state: c.state, peer: c.peer, ptt: c.pttHeld, ptm: c.ptmHeld, enabled: c.local.mic ? c.local.mic.enabled : null, focus: document.hasFocus() };
  });
  const waitFor = async (P, pred, timeout = 8000) => {
    const t0 = Date.now();
    let last = null;
    while (Date.now() - t0 < timeout) {
      last = await st(P);
      if (pred(last)) return last;
      await sleep(40);
    }
    throw new Error('timeout ' + JSON.stringify(last));
  };
  const attempt = async (name, fn) => {
    try { const r = await fn(); check(name, true, r && typeof r === 'object' ? JSON.stringify({ ptt: r.ptt, ptm: r.ptm, mic: r.enabled, focus: r.focus, peerMuted: r.peer && r.peer.m }) : ''); } catch (e) { check(name, false, String(e.message).split('\n')[0]); }
  };
  const settings = (P, patch) => P.page.evaluate(async (p) => { const { calls } = await import('/js/call.js'); await calls.saveSettings(p); }, patch);

  await settings(A, { sensAuto: false, sens: -100, ptt: true, pttKey: 'F13', ptm: false, ptmKey: 'F14' });
  await A.page.evaluate(async () => { const { calls } = await import('/js/call.js'); const { engine } = await import('/js/engine.js'); calls.start([...engine.chats.values()][0], {}); });
  await waitFor(B, (s) => s && s.state === 'incoming');
  await B.page.evaluate(async () => { const { calls } = await import('/js/call.js'); await calls.accept({}); });
  await waitFor(A, (s) => s && s.state === 'connected');
  await waitFor(B, (s) => s && s.state === 'connected');
  await attempt('push to talk starts with the mic closed', () => waitFor(B, (s) => s.peer.m === 1, 4000));

  const frontPid = () => { const p = [0]; threadPid(foreground(), p); return p[0]; };
  const mine = frontPid() === app.pid;
  if (mine) showWindow(foreground(), 6);
  await sleep(600);
  const bg = await st(A);
  check('the app window is in the background for the test', frontPid() !== app.pid, JSON.stringify({ pageThinksFocused: bg && bg.focus, minimized: mine }));

  press(F13);
  await attempt('holding the talk key in the background opens the mic', () => waitFor(A, (s) => s.ptt === true && s.enabled === true, 3000));
  release(F13);
  await attempt('letting go closes it again', () => waitFor(A, (s) => s.ptt === false && s.enabled === false, 3000));

  await settings(A, { ptt: false, ptm: true });
  await attempt('with push to mute the mic is open by default', () => waitFor(B, (s) => s.peer.m === 0, 4000));
  press(F13);
  await sleep(300);
  check('the old talk key does nothing once push to talk is off', (await st(A)).ptt === false);
  release(F13);
  press(F14);
  await attempt('holding the mute key in the background mutes', () => waitFor(A, (s) => s.ptm === true && s.enabled === false, 3000));
  await attempt('the other person sees the mute', () => waitFor(B, (s) => s.peer.m === 1, 4000));
  release(F14);
  await attempt('letting go unmutes', () => waitFor(A, (s) => s.ptm === false, 3000));
  await attempt('the other person sees the unmute', () => waitFor(B, (s) => s.peer.m === 0, 4000));

  await A.page.evaluate(async () => { const { calls } = await import('/js/call.js'); calls.hangup(); });
  await sleep(500);
  let fired = 0;
  await A.page.exposeFunction('__held', () => { fired++; });
  await A.page.evaluate(() => window.flimbusDesktop.onHoldKey(() => window.__held()));
  press(F14);
  await sleep(300);
  release(F14);
  await sleep(200);
  check('after the call ends the app stops watching the keys', fired === 0, 'events ' + fired);

  await browser.disconnect();
} catch (e) {
  console.log('FAIL ' + (e && e.stack || e));
  failed++;
} finally {
  release(F13);
  release(F14);
  if (edge) await edge.close().catch(() => {});
  app.kill();
  await sleep(500);
  try { fs.rmSync(data, { recursive: true, force: true }); } catch {}
}
process.exit(failed ? 1 : 0);
