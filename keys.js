const SCAN = {
  Backquote: 0x29, Digit1: 0x02, Digit2: 0x03, Digit3: 0x04, Digit4: 0x05, Digit5: 0x06, Digit6: 0x07, Digit7: 0x08, Digit8: 0x09, Digit9: 0x0a, Digit0: 0x0b, Minus: 0x0c, Equal: 0x0d,
  KeyQ: 0x10, KeyW: 0x11, KeyE: 0x12, KeyR: 0x13, KeyT: 0x14, KeyY: 0x15, KeyU: 0x16, KeyI: 0x17, KeyO: 0x18, KeyP: 0x19, BracketLeft: 0x1a, BracketRight: 0x1b,
  KeyA: 0x1e, KeyS: 0x1f, KeyD: 0x20, KeyF: 0x21, KeyG: 0x22, KeyH: 0x23, KeyJ: 0x24, KeyK: 0x25, KeyL: 0x26, Semicolon: 0x27, Quote: 0x28, Backslash: 0x2b, IntlBackslash: 0x56,
  KeyZ: 0x2c, KeyX: 0x2d, KeyC: 0x2e, KeyV: 0x2f, KeyB: 0x30, KeyN: 0x31, KeyM: 0x32, Comma: 0x33, Period: 0x34, Slash: 0x35,
};

const VK = {
  Space: 0x20, Tab: 0x09, CapsLock: 0x14, Escape: 0x1b, Enter: 0x0d, NumpadEnter: 0x0d, Backspace: 0x08,
  ShiftLeft: 0xa0, ShiftRight: 0xa1, ControlLeft: 0xa2, ControlRight: 0xa3, AltLeft: 0xa4, AltRight: 0xa5, MetaLeft: 0x5b, MetaRight: 0x5c, ContextMenu: 0x5d,
  Insert: 0x2d, Delete: 0x2e, Home: 0x24, End: 0x23, PageUp: 0x21, PageDown: 0x22, ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28,
  NumpadMultiply: 0x6a, NumpadAdd: 0x6b, NumpadSubtract: 0x6d, NumpadDecimal: 0x6e, NumpadDivide: 0x6f, NumLock: 0x90, ScrollLock: 0x91, Pause: 0x13, PrintScreen: 0x2c,
  Mouse3: 0x04, Mouse4: 0x05, Mouse5: 0x06,
  MediaPlayPause: 0xb3, MediaNextTrack: 0xb0, MediaPrevTrack: 0xb1, MediaStop: 0xb2, VolumeMute: 0xad, VolumeDown: 0xae, VolumeUp: 0xaf,
};
for (let i = 1; i <= 24; i++) VK['F' + i] = 0x6f + i;
for (let i = 0; i <= 9; i++) VK['Numpad' + i] = 0x60 + i;

const MODS = { Ctrl: [0x11], Shift: [0x10], Alt: [0x12], Win: [0x5b, 0x5c] };
const MOD_ORDER = ['Ctrl', 'Shift', 'Alt', 'Win'];
const NAME_RE = /^[a-z][a-zA-Z]{1,15}$/;
const POLL_MS = 12;

let api = null;
let tried = false;

function native() {
  if (tried) return api;
  tried = true;
  if (process.platform !== 'win32') return null;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    api = {
      state: user32.func('short __stdcall GetAsyncKeyState(int vKey)'),
      map: user32.func('uint32_t __stdcall MapVirtualKeyW(uint32_t uCode, uint32_t uMapType)'),
      front: user32.func('void * __stdcall GetForegroundWindow()'),
      owner: user32.func('uint32_t __stdcall GetWindowThreadProcessId(void *hWnd, _Out_ uint32_t *pid)'),
    };
  } catch { api = null; }
  return api;
}

function resolveKey(code) {
  const n = native();
  if (!n || typeof code !== 'string' || !code) return 0;
  if (Object.prototype.hasOwnProperty.call(VK, code)) return VK[code];
  if (Object.prototype.hasOwnProperty.call(SCAN, code)) {
    try { return n.map(SCAN[code], 3) || 0; } catch { return 0; }
  }
  return 0;
}

function parse(spec) {
  if (typeof spec !== 'string' || !spec || spec.length > 48) return null;
  const parts = spec.split('+');
  const key = parts.pop();
  const mods = new Set();
  for (const p of parts) {
    if (!MODS[p] || mods.has(p)) return null;
    mods.add(p);
  }
  const vk = resolveKey(key);
  if (!vk) return null;
  if (mods.size && /^(Shift|Control|Alt|Meta)(Left|Right)$/.test(key)) return null;
  return { vk, mods, spec };
}

function isDown(read, vks) {
  for (const v of vks) if (read(v)) return true;
  return false;
}

function active(binding, read) {
  if (!read(binding.vk)) return false;
  if (!binding.mods.size) return true;
  for (const m of MOD_ORDER) {
    if (isDown(read, MODS[m]) !== binding.mods.has(m)) return false;
  }
  return true;
}

function inFront() {
  const n = native();
  if (!n) return true;
  try {
    const w = n.front();
    if (!w) return false;
    const pid = [0];
    n.owner(w, pid);
    return pid[0] === process.pid;
  } catch { return true; }
}

function create(send, opts = {}) {
  let binds = {};
  let down = {};
  let timer = null;
  const read = opts.read || ((vk) => {
    const n = native();
    if (!n) return false;
    try { return (n.state(vk) & 0x8000) !== 0; } catch { return false; }
  });

  function tick() {
    for (const name of Object.keys(binds)) {
      const now = active(binds[name], read);
      if (now !== !!down[name]) { down[name] = now; send(name, now); }
    }
  }

  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
    binds = {};
    down = {};
  }

  function set(cfg) {
    const next = {};
    const out = {};
    if (cfg && typeof cfg === 'object') {
      for (const name of Object.keys(cfg)) {
        if (!NAME_RE.test(name)) continue;
        const b = parse(cfg[name]);
        if (b) next[name] = b;
        out[name] = !!b;
      }
    }
    for (const name of Object.keys(down)) {
      const keep = next[name] && binds[name] && next[name].spec === binds[name].spec;
      if (down[name] && !keep) { down[name] = false; send(name, false); }
      if (!keep) delete down[name];
    }
    binds = next;
    const any = Object.keys(binds).length > 0;
    if (any && !timer) timer = setInterval(tick, POLL_MS);
    if (!any && timer) { clearInterval(timer); timer = null; }
    return out;
  }

  function resend() {
    for (const name of Object.keys(binds)) send(name, !!down[name]);
  }

  function armed() {
    return Object.keys(binds).map((n) => [n, binds[n].spec]);
  }

  return { set, stop, resend, armed };
}

module.exports = { create, parse, active, resolveKey: (c) => resolveKey(c), inFront, NAME_RE };
