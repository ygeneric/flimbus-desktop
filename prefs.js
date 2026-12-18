const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const keys = require('./keys');

const BIND_NAMES = ['show', 'mute', 'deafen', 'camera', 'screen', 'answer', 'hangup'];

const DEFAULT_BINDS = {
  show: '',
  mute: 'Ctrl+Shift+KeyM',
  deafen: 'Ctrl+Shift+KeyD',
  camera: '',
  screen: '',
  answer: 'Ctrl+Shift+KeyA',
  hangup: 'Ctrl+Shift+KeyH',
};

const DEFAULTS = {
  closeToTray: true,
  autoStart: false,
  startHidden: true,
  flash: true,
  badge: true,
  updates: true,
  trayHinted: false,
  pinHinted: false,
  startupInit: false,
};

function file() {
  return path.join(app.getPath('userData'), 'config.json');
}

function readConfig() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')) || {}; } catch { return {}; }
}

function writeConfig(patch) {
  try { fs.writeFileSync(file(), JSON.stringify({ ...readConfig(), ...patch })); } catch {}
}

function clean(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = typeof src[k] === 'boolean' ? src[k] : DEFAULTS[k];
  out.binds = {};
  const sb = src.binds && typeof src.binds === 'object' ? src.binds : {};
  for (const n of BIND_NAMES) {
    const v = typeof sb[n] === 'string' ? sb[n] : DEFAULT_BINDS[n];
    out.binds[n] = v === '' || keys.parse(v) ? v : DEFAULT_BINDS[n];
  }
  return out;
}

function get() {
  return clean(readConfig().prefs);
}

function set(patch) {
  const cur = get();
  const next = { ...cur, binds: { ...cur.binds } };
  if (patch && typeof patch === 'object') {
    for (const k of Object.keys(DEFAULTS)) if (typeof patch[k] === 'boolean') next[k] = patch[k];
    if (patch.binds && typeof patch.binds === 'object') {
      for (const n of BIND_NAMES) {
        const v = patch.binds[n];
        if (typeof v === 'string' && (v === '' || keys.parse(v))) next.binds[n] = v;
      }
    }
  }
  writeConfig({ prefs: next });
  return next;
}

module.exports = { get, set, readConfig, writeConfig, DEFAULT_BINDS, BIND_NAMES };
