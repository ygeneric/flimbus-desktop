import { spawn } from 'node:child_process';
import path from 'node:path';
import { launchApp, reporter, sleep, appDir } from './harness.mjs';

const R = reporter();
const check = R.check;
const PORT = 5239;
const root = path.join(appDir, '..');
const feedDir = path.join(root, 'downloads');
const server = spawn(process.execPath, [path.join(root, 'server.js')], { env: { ...process.env, PORT: String(PORT), DOWNLOAD_DIR: feedDir }, stdio: 'ignore' });
let app = null;
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch('http://127.0.0.1:' + PORT + '/download/info'); if (r.ok) break; } catch {}
    await sleep(150);
  }
  const info = await (await fetch('http://127.0.0.1:' + PORT + '/download/info')).json();
  check('the feed is older than this build, so nothing can be downloaded or installed', info.available && info.version === '0.2.0', JSON.stringify(info));
  app = await launchApp({ url: 'http://127.0.0.1:' + PORT, env: { FLIMBUS_UPDATE_URL: 'http://127.0.0.1:' + PORT + '/download/' }, args: ['--hidden'] });
  await sleep(800);
  await app.page.evaluate(() => window.flimbusDesktop.update.check());
  await sleep(1500);
  const st = await app.state();
  check('with a test feed the updater never installs on quit', st.autoInstall === false, JSON.stringify(st.autoInstall));
  const u = await app.page.evaluate(() => window.flimbusDesktop.update.state());
  check('and it correctly sees nothing newer', u.phase === 'current', JSON.stringify(u));
} catch (e) {
  console.log('FAIL ' + (e && e.stack || e));
  R.failed++;
} finally {
  if (app) await app.stop();
  server.kill();
}
console.log(R.failed ? 'FAILED ' + R.failed : 'all ' + R.passed + ' passed');
process.exit(R.failed ? 1 : 0);
