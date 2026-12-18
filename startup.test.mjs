import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { plan } = require('./startup.js');
let failed = 0;
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) failed++; };

const fresh = { autoStart: false, startupInit: false };
check('a fresh install turns start with Windows on', plan(fresh, true).flip === true && plan(fresh, true).patch.autoStart === true && plan(fresh, true).patch.startupInit === true);
check('it only happens once', plan({ autoStart: false, startupInit: true }, true).flip === false);
check('someone who turned it off afterwards is left alone', plan({ autoStart: false, startupInit: true }, true).patch === null);
check('someone who already has it on is not flipped again', plan({ autoStart: true, startupInit: true }, true).flip === false);
check('test runs and unpackaged builds never change it', plan(fresh, false).flip === false && plan(fresh, false).patch === null);
check('missing prefs never throw', plan(null, true).flip === false && plan(undefined, true).flip === false);
console.log(failed ? 'FAILED ' + failed : 'all passed');
process.exit(failed ? 1 : 0);
