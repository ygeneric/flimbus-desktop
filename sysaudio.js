const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

let child = null;
let token = 0;
let user32 = null;

function exePath() {
  const names = [
    app.isPackaged ? path.join(process.resourcesPath, 'native', 'flimbus-audio.exe') : '',
    path.join(__dirname, 'native', 'bin', 'flimbus-audio.exe'),
  ];
  for (const p of names) if (p && fs.existsSync(p)) return p;
  return '';
}

function available() {
  return process.platform === 'win32' && !!exePath();
}

function windowPid(id) {
  const m = /^window:(\d+):\d+$/.exec(String(id || ''));
  if (!m) return 0;
  try {
    if (!user32) {
      const koffi = require('koffi');
      const lib = koffi.load('user32.dll');
      user32 = { owner: lib.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t hWnd, _Out_ uint32_t *pid)') };
    }
    const pid = [0];
    user32.owner(Number(m[1]), pid);
    return pid[0] || 0;
  } catch { return 0; }
}

function plan(sourceId) {
  if (/^window:/.test(String(sourceId || ''))) {
    const pid = windowPid(sourceId);
    if (pid && pid !== process.pid) return { mode: 'include', pid };
  }
  return { mode: 'exclude', pid: process.pid };
}

function stop() {
  token++;
  const c = child;
  child = null;
  if (!c) return;
  try { c.stdin.end(); } catch {}
  setTimeout(() => { try { c.kill(); } catch {} }, 400);
}

function start(sourceId, onData, onEnd) {
  stop();
  const exe = exePath();
  if (process.platform !== 'win32' || !exe) return Promise.resolve({ ok: false, error: 'unavailable' });
  const p = plan(sourceId);
  const mine = ++token;
  return new Promise((resolve) => {
    let settled = false;
    let live = false;
    let err = '';
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    let proc;
    try {
      proc = spawn(exe, [p.mode === 'include' ? '--include-pid' : '--exclude-pid', String(p.pid)], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) { done({ ok: false, error: 'spawn' }); return; }
    child = proc;
    proc.stderr.on('data', (d) => {
      err += d;
      if (/ready/.test(err)) { live = true; done({ ok: true, mode: p.mode }); }
    });
    proc.stdout.on('data', (d) => { if (mine === token) onData(d); });
    proc.on('error', () => done({ ok: false, error: 'spawn' }));
    proc.on('exit', (code) => {
      done({ ok: false, error: (err.match(/error:[a-z]+(:[0-9a-f]+)?/) || ['exit ' + code])[0] });
      if (child === proc) child = null;
      if (live && mine === token) onEnd();
    });
    setTimeout(() => done({ ok: false, error: 'timeout' }), 8000);
  });
}

function state() {
  return { running: !!child, available: available() };
}

module.exports = { start, stop, available, state, plan };
