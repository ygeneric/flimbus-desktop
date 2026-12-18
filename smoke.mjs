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
const URL_ = process.env.FLIMBUS_URL || 'http://localhost:5220';
const PORT = 9461;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'flimbus-desktop-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) failed++; };

const app = spawn(electron, [dir, '--remote-debugging-port=' + PORT], { env: { ...process.env, FLIMBUS_URL: URL_, FLIMBUS_USER_DATA: data }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
app.stdout.on('data', (d) => { log += d; });
app.stderr.on('data', (d) => { log += d; });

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
  if (!page) throw new Error('app page not found: ' + (await browser.pages()).map((p) => p.url()).join(' ') + ' | ' + log.slice(-1500));
  await sleep(1500);

  const info = await page.evaluate(async () => {
    const d = window.flimbusDesktop;
    return d ? { desktop: d.desktop, platform: d.platform, keys: Object.keys(d), info: await d.info() } : null;
  });
  check('the web page sees the desktop bridge', !!info && info.desktop === true && info.keys.includes('sources') && info.keys.includes('setCapture'), JSON.stringify(info));
  check('the bridge leaks no node or electron handles', info && !info.keys.some((k) => /^(require|process|ipcRenderer|electron)$/.test(k)), info && info.keys.join(','));

  const secure = await page.evaluate(() => ({ require: typeof require, process: typeof process, ipc: typeof window.ipcRenderer }));
  check('page code has no Node or IPC access', secure.require === 'undefined' && secure.process === 'undefined' && secure.ipc === 'undefined', JSON.stringify(secure));

  const sources = await page.evaluate(async () => (await window.flimbusDesktop.sources()).map((s) => ({ id: s.id, kind: s.kind, name: s.name, thumb: s.thumb.length })));
  const screens = sources.filter((s) => s.kind === 'screen');
  check('screens and windows are listed with thumbnails', screens.length >= 1 && screens[0].thumb > 500, JSON.stringify({ n: sources.length, screens: screens.length }));
  const bad = await page.evaluate(async () => window.flimbusDesktop.setCapture({ id: '../../etc', audio: true }));
  check('a made up source id is refused', bad === false);

  const cdp = await page.createCDPSession();
  const run = async (expr) => {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception && r.exceptionDetails.exception.description || 'eval failed');
    return r.result.value;
  };
  const cap = await run(`(async () => {
    const list = await window.flimbusDesktop.sources();
    const s = list.find((x) => x.kind === 'screen');
    await window.flimbusDesktop.setCapture({ id: s.id, audio: true });
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 }, width: { max: 2560 }, height: { max: 1440 } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, systemAudio: 'include' });
    window.__stream = stream;
    const v = stream.getVideoTracks()[0];
    const st = v.getSettings();
    return { w: st.width, h: st.height, fps: st.frameRate, audio: stream.getAudioTracks().length };
  })()`);
  check('the chosen screen is captured without the browser picker', cap.w > 0 && cap.h > 0, JSON.stringify(cap));
  check('computer sound comes along on Windows', process.platform !== 'win32' || cap.audio === 1, 'audio tracks ' + cap.audio);

  const codecs = await run("(() => { const r = RTCRtpReceiver.getCapabilities('video').codecs.map((c) => c.mimeType); const s = RTCRtpSender.getCapabilities('video').codecs.map((c) => c.mimeType); return { recv: [...new Set(r)], send: [...new Set(s)] }; })()");
  console.log('     codecs: ' + JSON.stringify(codecs));
  const trial = (codec) => run(`(async () => {
    const stream = window.__stream;
    const v = stream.getVideoTracks()[0];
    v.contentHint = 'motion';
    const a = new RTCPeerConnection();
    const b = new RTCPeerConnection();
    a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate);
    b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate);
    const tx = a.addTransceiver(v, { direction: 'sendonly', streams: [stream] });
    const caps = RTCRtpReceiver.getCapabilities('video').codecs;
    const want = caps.filter((c) => c.mimeType.toLowerCase() === 'video/${codec}'.toLowerCase());
    if (!want.length) { a.close(); b.close(); return { skipped: true }; }
    tx.setCodecPreferences([...want, ...caps.filter((c) => !want.includes(c))]);
    const got = new Promise((r) => { b.ontrack = (e) => r(e.track); });
    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer());
    await a.setRemoteDescription(b.localDescription);
    const p = tx.sender.getParameters();
    p.encodings[0].maxBitrate = 16000000;
    p.encodings[0].maxFramerate = 60;
    p.degradationPreference = 'maintain-framerate';
    await tx.sender.setParameters(p);
    await got;
    await new Promise((r) => setTimeout(r, 2500));
    const s0 = await b.getStats();
    let f0 = 0; let t0 = 0;
    s0.forEach((x) => { if (x.type === 'inbound-rtp' && x.kind === 'video') { f0 = x.framesDecoded; t0 = x.timestamp; } });
    await new Promise((r) => setTimeout(r, 4000));
    const s1 = await b.getStats();
    let out = {};
    s1.forEach((x) => {
      if (x.type === 'inbound-rtp' && x.kind === 'video') out = { w: x.frameWidth, h: x.frameHeight, fps: +((x.framesDecoded - f0) / ((x.timestamp - t0) / 1000)).toFixed(1), decoder: x.decoderImplementation };
      if (x.type === 'outbound-rtp' && x.kind === 'video') { out.encoder = x.encoderImplementation; out.codecId = x.codecId; out.limit = x.qualityLimitationReason; out.cpu = x.totalEncodeTime && x.framesEncoded ? +(x.totalEncodeTime / x.framesEncoded * 1000).toFixed(1) : null; }
    });
    s1.forEach((x) => { if (x.type === 'codec' && x.id === out.codecId) out.codec = x.mimeType; });
    a.close(); b.close();
    return out;
  })()`);
  const results = {};
  for (const codec of ['H264', 'VP9', 'AV1', 'VP8']) {
    try { results[codec] = await trial(codec); } catch (e) { results[codec] = { error: String(e.message || e).slice(0, 120) }; }
    console.log('     ' + codec + ': ' + JSON.stringify(results[codec]));
  }
  await run("window.__stream.getTracks().forEach((t) => t.stop())");
  const loop = Object.values(results).filter((r) => r && r.fps).sort((x, y) => y.fps - x.fps)[0] || {};
  check('a screen share round trip keeps frames flowing', loop.fps > 10 && loop.w > 0, JSON.stringify(loop));
  console.log('     (the capture above was your primary screen; only frame counts were read, nothing was saved or sent)');

  await browser.disconnect();
} catch (e) {
  console.log('FAIL ' + (e && e.stack || e));
  failed++;
} finally {
  app.kill();
  await sleep(500);
  try { fs.rmSync(data, { recursive: true, force: true }); } catch {}
}
process.exit(failed ? 1 : 0);
