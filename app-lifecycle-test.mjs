import { launchApp, reporter, sleep } from './harness.mjs';

const URL_ = process.env.FLIMBUS_URL || 'http://localhost:5231';
const R = reporter();
const check = R.check;
let app = null;

try {
  app = await launchApp({ url: URL_ });
  await sleep(1500);
  let st = await app.state();
  check('the window opens and the tray icon exists', st.visible && st.tray, JSON.stringify({ visible: st.visible, tray: st.tray }));

  await app.cmd('close');
  await sleep(600);
  st = await app.state();
  check('closing the window hides it and the app keeps running', !st.visible && app.alive() && !st.quitting);

  const relay = await app.page.evaluate(async () => { const { engine } = await import('/js/engine.js'); return engine.relay ? engine.relay.state : 'none'; }).catch((e) => String(e.message).slice(0, 80));
  check('the page keeps running while hidden', typeof relay === 'string' && relay !== 'none', relay);
  const hiddenVis = await app.page.evaluate(() => document.visibilityState);
  check('the hidden window reports itself as hidden', hiddenVis === 'hidden', hiddenVis);

  await app.cmd('tray-click');
  await sleep(500);
  st = await app.state();
  check('clicking the tray icon brings it back', st.visible && st.focused, JSON.stringify({ visible: st.visible, focused: st.focused }));

  await app.cmd('tray-click');
  await sleep(400);
  st = await app.state();
  check('clicking it again while focused tucks it away', !st.visible);

  await app.cmd('quit');
  const code = await Promise.race([app.exited, sleep(5000).then(() => 'timeout')]);
  check('quit from the tray really quits', code !== 'timeout', String(code));
  app = null;
} catch (e) {
  console.log('FAIL ' + (e && e.stack || e));
  R.failed++;
} finally {
  if (app) await app.stop();
}
console.log(R.failed ? 'FAILED ' + R.failed : 'all ' + R.passed + ' passed');
process.exit(R.failed ? 1 : 0);
