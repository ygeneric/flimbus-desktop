import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, reporter, sleep, appDir } from './harness.mjs';

const R = reporter();
const check = R.check;
const PORT = 5238;
const feedDir = path.join(appDir, 'release-next');
const exe = process.env.FLIMBUS_EXE || path.join(appDir, 'release', 'win-unpacked', 'Flimbus.exe');
const root = path.join(appDir, '..');
const cacheDir = path.join(process.env.LOCALAPPDATA || '', 'flimbus-desktop-updater');
const cacheExisted = fs.existsSync(cacheDir);

const server = spawn(process.execPath, [path.join(root, 'server.js')], { env: { ...process.env, PORT: String(PORT), DOWNLOAD_DIR: feedDir }, stdio: 'ignore' });
let app = null;
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch('http://127.0.0.1:' + PORT + '/download/info'); if (r.ok) break; } catch {}
    await sleep(150);
  }
  const info = await (await fetch('http://127.0.0.1:' + PORT + '/download/info')).json();
  check('the feed serves 0.2.1', info.available && info.version === '0.2.1', JSON.stringify(info));
  process.env.FLIMBUS_EXE = exe;
  app = await launchApp({ url: 'http://127.0.0.1:' + PORT, env: { FLIMBUS_UPDATE_URL: 'http://127.0.0.1:' + PORT + '/download/' }, args: ['--hidden'] });
  await sleep(1000);
  const first = await app.page.evaluate(() => window.flimbusDesktop.update.state());
  check('the app starts on 0.2.0 with nothing pending', first.version === '0.2.0' && first.phase !== 'ready', JSON.stringify(first));
  await app.page.evaluate(() => {
    window.__phases = [];
    window.flimbusDesktop.update.onState((s) => window.__phases.push(s.phase));
    window.flimbusDesktop.update.check();
  });
  let last = null;
  for (let i = 0; i < 240; i++) {
    last = await app.page.evaluate(() => window.flimbusDesktop.update.state());
    if (last.phase === 'ready' || last.phase === 'error') break;
    await sleep(500);
  }
  check('it finds the newer version and downloads it', last && last.phase === 'ready' && last.next === '0.2.1', JSON.stringify(last));
  const phases = await app.page.evaluate(() => window.__phases);
  check('the page hears the progress as it happens', phases.includes('downloading') && phases[phases.length - 1] === 'ready', phases.join(','));
  const menu = await app.cmd('tray-menu');
  check('the tray menu offers the restart', /ready/.test(String(menu)), String(menu));
  const sheet = await app.page.evaluate(async () => {
    const { desktopSheet } = await import('/js/desktopsheet.js');
    desktopSheet();
    await new Promise((r) => setTimeout(r, 900));
    const text = [...document.querySelectorAll('.desk-body .set-row')].map((r) => r.textContent).find((t) => /Flimbus 0\.2\.0/.test(t)) || '';
    const btn = [...document.querySelectorAll('.desk-body .btn')].map((b) => b.textContent);
    return { text, btn };
  });
  check('the settings sheet says it is ready and offers Restart', /0\.2\.1 is ready/.test(sheet.text) && sheet.btn.includes('Restart'), JSON.stringify(sheet));
} catch (e) {
  console.log('FAIL ' + (e && e.stack || e));
  R.failed++;
} finally {
  if (app) await app.stop();
  server.kill();
  await sleep(500);
  if (!cacheExisted && cacheDir.endsWith('flimbus-desktop-updater') && fs.existsSync(cacheDir)) {
    try { fs.rmSync(cacheDir, { recursive: true, force: true }); console.log('removed the updater cache this test created'); } catch (e) { console.log('could not remove ' + cacheDir + ': ' + e.message); }
  } else if (cacheExisted) {
    console.log('the updater cache folder existed before this test, left alone: ' + cacheDir);
  }
}
console.log(R.failed ? 'FAILED ' + R.failed : 'all ' + R.passed + ' passed');
process.exit(R.failed ? 1 : 0);
