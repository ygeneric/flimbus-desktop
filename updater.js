const { app } = require('electron');

const CHECK_FIRST_MS = 45 * 1000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

let au = null;
let timer = null;
let sendState = () => {};
let enabled = () => true;
let beforeInstall = () => {};
let busy = false;
const state = { phase: 'idle', version: '', next: '', percent: 0, error: '', checkedAt: 0 };

function publish(patch) {
  Object.assign(state, patch);
  try { sendState({ ...state }); } catch {}
}

function load() {
  if (au) return au;
  try {
    au = require('electron-updater').autoUpdater;
  } catch { return null; }
  const feed = process.env.FLIMBUS_UPDATE_URL;
  if (feed) {
    au.forceDevUpdateConfig = true;
    au.setFeedURL({ provider: 'generic', url: feed });
  }
  au.autoDownload = true;
  au.autoInstallOnAppQuit = !feed;
  au.allowPrerelease = false;
  au.logger = null;
  au.on('checking-for-update', () => publish({ phase: 'checking', error: '' }));
  au.on('update-available', (info) => publish({ phase: 'downloading', next: String(info && info.version || ''), percent: 0 }));
  au.on('update-not-available', () => { busy = false; publish({ phase: 'current', next: '', percent: 0, checkedAt: Date.now() }); });
  au.on('download-progress', (p) => publish({ phase: 'downloading', percent: Math.round(p && p.percent || 0) }));
  au.on('update-downloaded', (info) => { busy = false; publish({ phase: 'ready', next: String(info && info.version || state.next), percent: 100, checkedAt: Date.now() }); });
  au.on('error', (e) => { busy = false; publish({ phase: 'error', error: String(e && e.message || e).slice(0, 160), checkedAt: Date.now() }); });
  return au;
}

function canRun() {
  return app.isPackaged || !!process.env.FLIMBUS_UPDATE_URL;
}

function check(manual) {
  state.version = app.getVersion();
  if (!canRun()) { publish({ phase: 'unavailable' }); return Promise.resolve({ ...state }); }
  if (!manual && !enabled()) return Promise.resolve({ ...state });
  const u = load();
  if (!u) { publish({ phase: 'unavailable' }); return Promise.resolve({ ...state }); }
  if (busy || state.phase === 'ready') return Promise.resolve({ ...state });
  busy = true;
  return u.checkForUpdates().then(() => ({ ...state })).catch((e) => {
    busy = false;
    publish({ phase: 'error', error: String(e && e.message || e).slice(0, 160), checkedAt: Date.now() });
    return { ...state };
  });
}

function install() {
  if (state.phase !== 'ready' || !au) return false;
  beforeInstall();
  setImmediate(() => au.quitAndInstall(true, true));
  return true;
}

function init(opts) {
  sendState = opts.send;
  enabled = opts.enabled;
  beforeInstall = opts.beforeInstall;
  state.version = app.getVersion();
  if (!canRun()) { state.phase = 'unavailable'; return; }
  setTimeout(() => check(false), CHECK_FIRST_MS);
  timer = setInterval(() => check(false), CHECK_EVERY_MS);
  if (timer.unref) timer.unref();
}

function get() {
  state.version = app.getVersion();
  return { ...state };
}

function autoInstall() {
  return au ? au.autoInstallOnAppQuit : null;
}

module.exports = { init, check, install, get, autoInstall };
