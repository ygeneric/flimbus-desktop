import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { launchApp, reporter, sleep, appDir } from './harness.mjs';

const URL_ = process.env.FLIMBUS_URL || 'http://localhost:5231';
process.env.BASE = URL_;
const { launch, phone, pair, DESKTOP } = await import('../test/lib-pair.mjs');
const require = createRequire(import.meta.url);
const koffi = require(path.join(appDir, 'node_modules', 'koffi'));
const R = reporter();
const check = R.check;

const user32 = koffi.load('user32.dll');
const keybd = user32.func('void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)');
const press = (vk) => keybd(vk, 0, 0, 0);
const release = (vk) => keybd(vk, 0, 2, 0);
const tap = async (vk, mods = []) => { for (const m of mods) press(m); await sleep(40); press(vk); await sleep(90); release(vk); for (const m of mods.slice().reverse()) release(m); await sleep(60); };
const F13 = 0x7c, F14 = 0x7d, F15 = 0x7e, F16 = 0x7f, SHIFT = 0x10, CTRL = 0x11;

const attempt = async (name, fn) => {
  try { const r = await fn(); check(name, !!r, typeof r === 'string' ? r : ''); return r; } catch (e) { check(name, false, String(e && e.message || e).split('\n')[0]); return null; }
};

let app = null;
let edge = null;
const errors = [];

function until(fn, timeout = 8000, step = 100) {
  return (async () => {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < timeout) {
      last = await fn();
      if (last) return last;
      await sleep(step);
    }
    throw new Error('timed out');
  })();
}

try {
  app = await launchApp({ url: URL_, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--hidden'] });
  edge = await launch();
  const A = { page: app.page, name: 'app' };
  const B = await phone(edge, 'bob', errors, DESKTOP);
  await sleep(800);
  let st = await app.state();
  check('launched with --hidden it starts in the tray', !st.visible && st.tray, JSON.stringify({ visible: st.visible, tray: st.tray }));

  await app.cmd('tray-click');
  await sleep(500);
  st = await app.state();
  check('the tray icon opens the window', st.visible);
  await pair(A, B, 'Alice', 'Bob');
  const keys = await app.page.evaluate(() => Object.keys(window.flimbusDesktop || {}).sort().join(','));
  check('the bridge exposes exactly the expected calls', keys === 'callPopup,caps,closeNotice,desktop,holdKeys,info,notify,onBind,onHoldKey,onNotice,onPrefs,onResume,platform,prefs,setBinds,setCapture,setPrefs,setStatus,show,sources,sysAudio,update', keys);
  const caps = await app.page.evaluate(() => Array.from(window.flimbusDesktop.caps).sort().join(','));
  check('it advertises its capabilities', caps === 'binds,notify,popup,prefs,sysaudio,tray,update', caps);

  const profile = await app.page.evaluate(async () => { const { engine } = await import('/js/engine.js'); return { notify: !!engine.profile.notify, push: !!engine.pushOn }; });
  check('notifications are on by default in the app', profile.notify === true, JSON.stringify(profile));
  const cards = await app.page.evaluate(() => ({ install: document.querySelectorAll('.install-card:not(.note)').length, note: document.querySelectorAll('.install-card.note').length }));
  check('the app shows no install card and no push warning', cards.install === 0 && cards.note === 0, JSON.stringify(cards));

  const stale = await app.page.evaluate(() => { const d = window.flimbusDesktop; return { win: typeof d.show }; });
  check('the show call exists', stale.win === 'function');

  await app.cmd('close');
  await sleep(500);
  st = await app.state();
  check('closing it again hides it to the tray', !st.visible && app.alive());

  const ticks = await app.page.evaluate(() => new Promise((res) => { let n = 0; const t = setInterval(() => n++, 100); setTimeout(() => { clearInterval(t); res(n); }, 3000); }));
  check('timers keep running at full speed while hidden', ticks >= 25, ticks + ' ticks in 3 s');

  const clearCalls = (P) => P.page.evaluate(async () => { const { calls } = await import('/js/call.js'); if (calls.call) calls.hangup(); return !calls.call; });
  const noCalls = async () => { await clearCalls(B); await clearCalls(A); return until(async () => (await clearCalls(B)) && (await clearCalls(A)), 12000); };
  const callFromBob = async () => { await noCalls(); await B.page.evaluate(async () => { const { calls } = await import('/js/call.js'); const { engine } = await import('/js/engine.js'); calls.start([...engine.chats.values()][0], {}); }); };
  const bobSend = (text) => B.page.evaluate(async (t) => { const { engine } = await import('/js/engine.js'); const chat = [...engine.chats.values()][0]; await engine.sendText(chat, t); }, text);
  await bobSend('hello from bob');
  await attempt('a message while hidden raises a native notification', async () => {
    const s = await until(async () => { const x = await app.state(); return x.notices.log.some((m) => m.tag !== 'tray-hint') ? x : null; }, 6000);
    const n = s.notices.log.filter((m) => m.tag !== 'tray-hint').pop();
    return JSON.stringify({ title: n.title, body: n.body, silent: n.silent });
  });
  st = await app.state();
  check('the unread count reaches the tray', st.status.unread === 1 && /1 unread/.test(st.tooltip), JSON.stringify({ unread: st.status.unread, tooltip: st.tooltip }));
  const msgNotice = st.notices.log.filter((m) => m.tag !== 'tray-hint').pop();
  const chatId = msgNotice && msgNotice.chat;
  check('the notification carries the chat to open', /^[0-9a-f]{32}$/.test(chatId || ''), chatId);
  const ov = await app.cmd('overlay-image', { n: 3 });
  check('the taskbar badge image renders', typeof ov === 'string' && ov.length > 200);
  await app.cmd('click-notice', { tag: msgNotice.tag });
  await sleep(700);
  st = await app.state();
  const open = await app.page.evaluate(async () => { const { engine } = await import('/js/engine.js'); return { open: document.querySelector('.chat-open') !== null, unread: engine.totalUnread() }; });
  check('clicking it brings Flimbus up on that chat', st.visible && open.open, JSON.stringify({ visible: st.visible, open }));
  await sleep(600);
  st = await app.state();
  check('reading the message clears the unread count', st.status.unread === 0, String(st.status.unread));

  await app.cmd('close');
  await sleep(400);

  await app.page.evaluate(async () => { const { calls } = await import('/js/call.js'); await calls.saveSettings({ sensAuto: false, sens: -100, ptt: false, ptm: false }); });
  await callFromBob();
  await attempt('an incoming call while hidden shows the call popup', async () => {
    const s = await until(async () => { const x = await app.state(); return x.popup.visible ? x : null; }, 8000);
    return JSON.stringify({ call: s.popup.call.slice(0, 6), bounds: s.popup.bounds });
  });
  st = await app.state();
  check('the tray says a call is ringing', st.status.ring === true && /Incoming call/.test(st.tooltip), st.tooltip);
  check('the popup does not open the main window', !st.visible);
  await app.cmd('popup', { act: 'answer' });
  await attempt('answering from the popup connects the call and shows the window', async () => {
    await until(async () => app.page.evaluate(async () => { const { calls } = await import('/js/call.js'); return calls.call && calls.call.state === 'connected'; }), 10000);
    const s = await app.state();
    return s.visible && !s.popup.visible;
  });
  st = await app.state();
  check('the tray says you are in a call', st.status.call === true && /In a call/.test(st.tooltip), st.tooltip);

  const set = (patch) => app.page.evaluate((p) => window.flimbusDesktop.setPrefs(p), patch);
  await set({ binds: { mute: 'F13', deafen: 'Shift+F14', camera: '', screen: '', hangup: 'F15', show: 'F16', answer: '' } });
  await sleep(600);
  st = await app.state();
  const armed = Object.fromEntries(st.armed);
  check('the call shortcuts are armed during a call', armed.mute === 'F13' && armed.deafen === 'Shift+F14' && armed.hangup === 'F15' && armed.show === 'F16', JSON.stringify(armed));
  await app.cmd('close');
  await sleep(400);
  const me = () => app.page.evaluate(async () => { const { calls } = await import('/js/call.js'); const c = calls.call; return c ? { mic: c.me.mic, deaf: c.me.deaf, state: c.state } : null; });
  await tap(F13);
  await attempt('the mute shortcut works with the window in the tray', async () => (await until(async () => { const m = await me(); return m && m.mic === false ? m : null; }, 3000)) && true);
  await tap(F13);
  await attempt('pressing it again unmutes', async () => (await until(async () => { const m = await me(); return m && m.mic === true ? m : null; }, 3000)) && true);
  await tap(F14);
  await sleep(300);
  check('a combo shortcut ignores its key without the modifier', (await me()).deaf === false);
  await tap(F14, [SHIFT]);
  await attempt('the combo works when the modifier is held', async () => (await until(async () => { const m = await me(); return m && m.deaf === true ? m : null; }, 3000)) && true);
  await tap(F14, [SHIFT, CTRL]);
  await sleep(300);
  check('a combo with an extra modifier does not fire', (await me()).deaf === true);
  await tap(F14, [SHIFT]);
  await until(async () => { const m = await me(); return m && m.deaf === false; }, 3000).catch(() => {});
  await tap(F16);
  await attempt('the show shortcut brings the window out of the tray', async () => { await sleep(500); return (await app.state()).visible; });
  await app.cmd('close');
  await sleep(300);
  await tap(F15);
  await attempt('the hang up shortcut ends the call', async () => (await until(async () => !(await me()), 4000)) !== null);
  await sleep(600);
  st = await app.state();
  check('shortcuts disarm when the call is over', !Object.fromEntries(st.armed).mute && !!Object.fromEntries(st.armed).show, JSON.stringify(st.armed));
  check('the call status leaves the tray tooltip', st.status.call === false, st.tooltip);

  await callFromBob();
  await until(async () => (await app.state()).popup.visible, 8000);
  await app.cmd('popup', { act: 'decline' });
  await attempt('declining from the popup tells the caller it was declined', async () => (await until(async () => B.page.evaluate(async () => { const { calls } = await import('/js/call.js'); return !!calls.call && calls.call.state === 'alone' && calls.call.alone === 'declined'; }), 8000)) && true);
  st = await app.state();
  check('the popup closes after declining', !st.popup.visible);

  await callFromBob();
  await until(async () => (await app.state()).popup.visible, 8000);
  await B.page.evaluate(async () => { const { calls } = await import('/js/call.js'); calls.hangup(); });
  await set({ binds: { mute: '', deafen: '', camera: '', screen: '', hangup: 'F15', show: '', answer: 'F13' } });
  await callFromBob();
  await until(async () => (await app.state()).popup.visible, 8000);
  await sleep(400);
  const ringArmed = Object.fromEntries((await app.state()).armed);
  check('the answer and decline shortcuts are armed while it rings', ringArmed.answer === 'F13' && ringArmed.hangup === 'F15' && !ringArmed.mute, JSON.stringify(ringArmed));
  await tap(F13);
  await attempt('the answer shortcut picks up the call', async () => (await until(async () => { const m = await me(); return m && m.state === 'connected' ? m : null; }, 10000)) && true);
  await app.cmd('close');
  await tap(F15);
  await until(async () => !(await me()), 4000).catch(() => {});
  await callFromBob();
  await until(async () => (await app.state()).popup.visible, 8000);
  await sleep(300);
  await tap(F15);
  await attempt('the decline shortcut turns it down', async () => (await until(async () => B.page.evaluate(async () => { const { calls } = await import('/js/call.js'); return !!calls.call && calls.call.state === 'alone' && calls.call.alone === 'declined'; }), 8000)) && true);
  await callFromBob();
  await until(async () => (await app.state()).popup.visible, 8000);
  await B.page.evaluate(async () => { const { calls } = await import('/js/call.js'); calls.hangup(); });
  await attempt('the popup goes away when the caller gives up', async () => (await until(async () => !(await app.state()).popup.visible, 8000)) !== null);
  await sleep(500);
  st = await app.state();
  const missed = st.notices.log.filter((n) => /Missed/.test(n.body));
  check('a missed call leaves a notification', missed.length >= 1, JSON.stringify(missed.map((m) => m.body)));

  const wavPath = path.join(os.tmpdir(), 'flimbus-beep-880.wav');
  const rate = 48000;
  const wav = Buffer.alloc(44 + rate * 2 * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + rate * 4, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(rate * 4, 40);
  for (let i = 0; i < rate * 2; i++) wav.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 880 * i / rate) * 0.05 * 32767), 44 + i * 2);
  fs.writeFileSync(wavPath, wav);

  const sources = await app.page.evaluate(async () => (await window.flimbusDesktop.sources()).map((s) => ({ id: s.id, kind: s.kind })));
  const screenId = (sources.find((s) => s.kind === 'screen') || {}).id;
  check('there is a screen to capture', !!screenId, screenId);
  const measure = `
    const goertzel = (x, f, r) => { const k = 2 * Math.cos(2 * Math.PI * f / r); let a = 0, b = 0; for (let i = 0; i < x.length; i++) { const c = x[i] + k * a - b; b = a; a = c; } return Math.sqrt(a * a + b * b - k * a * b) / x.length * 2; };
  `;
  await app.page.evaluate(`(async () => {
    window.__ac = new AudioContext();
    await window.__ac.resume();
    const o = window.__ac.createOscillator(); const g = window.__ac.createGain(); g.gain.value = 0.05; o.frequency.value = 1234; o.connect(g); g.connect(window.__ac.destination); o.start();
    return true;
  })()`);
  const trackRun = app.page.evaluate(`(async () => {
    ${measure}
    const { startSystemAudio } = await import('/js/sysaudio.js');
    const r = await startSystemAudio(${JSON.stringify(screenId)});
    if (!r.track) return { error: r.error };
    const ac = new AudioContext({ sampleRate: 48000 });
    const src = ac.createMediaStreamSource(new MediaStream([r.track]));
    const proc = ac.createScriptProcessor(4096, 1, 1);
    const got = [];
    proc.onaudioprocess = (e) => got.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    src.connect(proc); proc.connect(ac.destination);
    await new Promise((res) => setTimeout(res, 4200));
    const total = got.reduce((n, a) => n + a.length, 0);
    const all = new Float32Array(total); let off = 0; for (const a of got) { all.set(a, off); off += a.length; }
    r.stop(); ac.close();
    return { mode: r.mode, secs: +(total / 48000).toFixed(2), flimbus: +goertzel(all, 1234, 48000).toFixed(4), foreign: +goertzel(all, 880, 48000).toFixed(4) };
  })()`);
  await sleep(1200);
  const ps = spawn('powershell', ['-NoProfile', '-Command', `(New-Object Media.SoundPlayer '${wavPath}').PlaySync()`], { stdio: 'ignore' });
  await new Promise((r) => ps.on('exit', r));
  const sys = await trackRun;
  check('sharing a screen captures other apps through the helper', sys && !sys.error && sys.foreign > 0.004, JSON.stringify(sys));
  check('Flimbus’s own sound is left out, so nobody hears themselves', sys && !sys.error && sys.flimbus < 0.003, JSON.stringify(sys));
  check('the track runs in real time', sys && sys.secs > 3 && sys.secs < 6, JSON.stringify(sys));
  st = await app.state();
  check('stopping the track stops the helper', st.sys.running === false, JSON.stringify(st.sys));
  try { fs.rmSync(wavPath, { force: true }); } catch {}

  const pick = await app.page.evaluate(async () => {
    const { pickScreenSource } = await import('/js/screenpick.js');
    const p = pickScreenSource();
    for (let i = 0; i < 40 && !document.querySelector('.sp-card'); i++) await new Promise((r) => setTimeout(r, 150));
    const cardsN = document.querySelectorAll('.sp-card').length;
    const sub = [...document.querySelectorAll('.sp-sheet .set-row span')].map((s) => s.textContent).join(' | ');
    document.querySelectorAll('.sp-tabs button')[1].click();
    await new Promise((r) => setTimeout(r, 400));
    const sub2 = [...document.querySelectorAll('.sp-sheet .set-row span')].map((s) => s.textContent).join(' | ');
    document.querySelectorAll('.sp-tabs button')[0].click();
    await new Promise((r) => setTimeout(r, 300));
    document.querySelector('.sp-card').click();
    const sel = await p;
    return { cardsN, sub, sub2, sel };
  });
  check('the picker lists screens and returns the chosen one', pick.cardsN >= 1 && pick.sel && /^screen:/.test(pick.sel.id) && pick.sel.audio === true, JSON.stringify({ n: pick.cardsN, sel: pick.sel }));
  check('the picker explains what sound is shared', /except Flimbus/.test(pick.sub) && /Only the sound from the window/.test(pick.sub2), pick.sub + ' || ' + pick.sub2);

  const sheet = await app.page.evaluate(async () => {
    const { desktopSheet } = await import('/js/desktopsheet.js');
    desktopSheet();
    await new Promise((r) => setTimeout(r, 900));
    const rows = [...document.querySelectorAll('.desk-body .set-row b')].map((b) => b.textContent);
    return rows;
  });
  check('the desktop settings sheet shows window, alerts, shortcuts and updates', ['Keep running in the tray', 'Flash the taskbar', 'Show or hide Flimbus', 'Mute and unmute', 'Answer an incoming call'].every((t) => sheet.includes(t)) && sheet.some((t) => /^Flimbus /.test(t)), sheet.join(', '));
  await app.page.evaluate(async () => { const done = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Done'); if (done) done.click(); });

  await set({ closeToTray: false });
  await sleep(300);
  await app.cmd('close');
  const code = await Promise.race([app.exited, sleep(5000).then(() => 'still running')]);
  check('with the tray option off, closing the window quits', code !== 'still running', String(code));
  app = null;

  const bad = errors.filter((e) => !/favicon|Failed to load resource|ERR_|net::|WebSocket|Notification|ws:\/\//.test(e));
  check('the peer saw no page errors', bad.length === 0, bad.slice(0, 3).join(' | '));
} catch (e) {
  console.log('FAIL ' + (e && e.stack || e));
  R.failed++;
} finally {
  release(F13); release(F14); release(F15); release(F16); release(SHIFT); release(CTRL);
  if (edge) await edge.close().catch(() => {});
  if (app) await app.stop();
}
console.log(R.failed ? 'FAILED ' + R.failed + ', passed ' + R.passed : 'all ' + R.passed + ' passed');
process.exit(R.failed ? 1 : 0);
