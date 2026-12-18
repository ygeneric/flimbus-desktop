import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { launchApp, reporter, sleep, appDir } from './harness.mjs';

const R = reporter();
const check = R.check;
const URL_ = process.env.FLIMBUS_URL || 'http://localhost:5231';
process.env.FLIMBUS_EXE = process.env.FLIMBUS_EXE || path.join(appDir, 'release', 'win-unpacked', 'Flimbus.exe');

const runKey = () => spawnSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'], { encoding: 'utf8' }).stdout.split(/\r?\n/).filter((l) => l.trim()).sort().join('\n');
const before = runKey();
let app = null;
try {
  app = await launchApp({ url: URL_, args: ['--hidden'] });
  await sleep(2500);
  const st = await app.state();
  check('this is a packaged build running in test mode', /win-unpacked/i.test(process.env.FLIMBUS_EXE));
  check('test mode never flips start with Windows on', st.prefs.autoStart === false && st.prefs.startupInit === false, JSON.stringify({ autoStart: st.prefs.autoStart, startupInit: st.prefs.startupInit }));
  const p = await app.page.evaluate(() => window.flimbusDesktop.prefs());
  check('and the settings sheet is told startup is not managed here', p.packaged === false, JSON.stringify({ packaged: p.packaged }));
  await app.page.evaluate(() => window.flimbusDesktop.setPrefs({ autoStart: true }));
  await sleep(500);
  check('even turning it on from the page leaves the real Run key alone', runKey() === before);
} catch (e) {
  console.log('FAIL ' + (e && e.stack || e));
  R.failed++;
} finally {
  if (app) await app.stop();
}
await sleep(500);
const after = runKey();
check('your Run key is exactly as it was', after === before);
check('there is no Flimbus entry in it', !/flimbus/i.test(after));
console.log(R.failed ? 'FAILED ' + R.failed : 'all ' + R.passed + ' passed');
process.exit(R.failed ? 1 : 0);
