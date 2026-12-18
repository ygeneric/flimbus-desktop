const { app, BrowserWindow, session, desktopCapturer, ipcMain, shell, Menu, Tray, nativeImage, clipboard, powerMonitor } = require('electron');
const path = require('node:path');
const keys = require('./keys');
const prefs = require('./prefs');
const badge = require('./badge');
const notify = require('./notify');
const popup = require('./popup');
const sysaudio = require('./sysaudio');
const updater = require('./updater');
const startup = require('./startup');

const DEFAULT_URL = 'https://flimbus.generic.city';
const SOURCE_ID = /^(screen|window):\d+:\d+$/;
const CAPS = ['notify', 'tray', 'binds', 'popup', 'sysaudio', 'update', 'prefs'];
const ICON_PATH = path.join(__dirname, 'build', 'icon.png');
const LAUNCHED_HIDDEN = process.argv.includes('--hidden');
const SANDBOX = !!(process.env.FLIMBUS_TEST || process.env.FLIMBUS_USER_DATA);
const systemApp = () => app.isPackaged && !SANDBOX;
let startupFlipped = false;

app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,TabHoverCardImages');
app.commandLine.appendSwitch('enable-features', 'AllowWgcScreenCapturer,AllowWgcWindowCapturer,AllowWgcDesktopCapturer');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

app.setAppUserModelId('city.generic.flimbus');
if (process.env.FLIMBUS_USER_DATA) app.setPath('userData', process.env.FLIMBUS_USER_DATA);

function pickUrl() {
  const raw = process.env.FLIMBUS_URL || prefs.readConfig().url || DEFAULT_URL;
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return u.href;
  } catch {}
  return DEFAULT_URL;
}

const START_URL = pickUrl();
const ORIGIN = new URL(START_URL).origin;
let win = null;
let tray = null;
let baseIcon = null;
let quitting = false;
let pending = null;
let pageBinds = {};
let status = { unread: 0, call: false, ring: false };
let trayShown = '';

const hold = keys.create((name, down) => {
  if (name === 'show') { if (down) toggleWindow(); return; }
  const front = down ? keys.inFront() : false;
  sendPage('flimbus:bind', { k: name, down, front });
  if (name === 'ptt' || name === 'ptm') sendPage('flimbus:holdkey', { k: name, down, front });
});
let holdSync = null;

function resendHold() {
  clearTimeout(holdSync);
  holdSync = setTimeout(() => hold.resend(), 60);
}

function armKeys() {
  const cfg = { ...pageBinds };
  const show = prefs.get().binds.show;
  if (show) cfg.show = show;
  return hold.set(cfg);
}

function ours(url) {
  try { return new URL(url).origin === ORIGIN; } catch { return false; }
}

function sendPage(channel, payload) {
  if (win && !win.isDestroyed() && ours(win.webContents.getURL())) win.webContents.send(channel, payload);
}

function offlinePage() {
  const html = '<!doctype html><meta charset="utf-8"><title>Flimbus</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#1b1820;color:#f1ece4;font:16px system-ui,sans-serif;text-align:center"><div><div style="font-size:22px;font-weight:600;margin-bottom:8px">Can’t reach Flimbus</div><div style="color:#a9a2b6">Check your connection. Trying again…</div></div><script>setTimeout(function(){location.href=' + JSON.stringify(START_URL) + '},4000)</script>';
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

function trayWorks() {
  return !!tray && !tray.isDestroyed();
}

function showWindow() {
  if (!win || win.isDestroyed()) { createWindow(false); return; }
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.setAlwaysOnTop(true);
  win.focus();
  win.setAlwaysOnTop(false);
  win.flashFrame(false);
}

function toggleWindow() {
  if (win && !win.isDestroyed() && win.isVisible() && win.isFocused() && trayWorks()) win.hide();
  else showWindow();
}

function quitApp() {
  quitting = true;
  app.quit();
}

function trayHint() {
  const p = prefs.get();
  if (p.trayHinted) return;
  prefs.set({ trayHinted: true });
  notify.show({ tag: 'tray-hint', title: 'Flimbus is still running', body: 'It stays in the tray so you keep getting messages and calls. Click the icon to open it, or right-click it to quit.', silent: true });
}

function setupNotice() {
  if (!systemApp()) return;
  if (!startupFlipped && prefs.get().pinHinted) return;
  setTimeout(() => {
    if (!startupFlipped && prefs.get().pinHinted) return;
    const flipped = startupFlipped;
    startupFlipped = false;
    prefs.set({ pinHinted: true });
    notify.show(flipped
      ? { tag: 'setup-hint', title: 'Flimbus now starts with Windows', body: 'It opens quietly in the tray when you sign in. Change that in Settings, Desktop app. To keep it on your taskbar, right-click its icon and choose Pin to taskbar.', silent: true, flash: false }
      : { tag: 'pin-hint', title: 'Keep Flimbus on your taskbar', body: 'Right-click its icon on the taskbar and choose Pin to taskbar.', silent: true, flash: false });
  }, 9000);
}

function createWindow(allowHidden) {
  const cfg = prefs.readConfig();
  const b = cfg.bounds || {};
  win = new BrowserWindow({
    width: b.width || 1280,
    height: b.height || 820,
    x: b.x,
    y: b.y,
    minWidth: 360,
    minHeight: 520,
    backgroundColor: '#1b1820',
    title: 'Flimbus',
    icon: ICON_PATH,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: ['--flimbus-origin=' + ORIGIN],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required',
      spellcheck: true,
    },
  });
  const w = win;
  if (cfg.maximized) w.maximize();
  const startHidden = !!allowHidden && LAUNCHED_HIDDEN && prefs.get().startHidden && trayWorks();
  w.once('ready-to-show', () => { if (!startHidden) { w.show(); setupNotice(); } });
  w.on('close', (e) => {
    if (w.isDestroyed()) return;
    prefs.writeConfig({ maximized: w.isMaximized(), bounds: w.isMaximized() ? prefs.readConfig().bounds : w.getBounds() });
    if (!quitting && prefs.get().closeToTray && trayWorks()) {
      e.preventDefault();
      w.hide();
      trayHint();
    }
  });
  w.on('session-end', () => { quitting = true; });
  w.on('closed', () => {
    hold.stop();
    if (win === w) win = null;
    if (!quitting && (!trayWorks() || !prefs.get().closeToTray)) quitApp();
  });
  w.on('blur', resendHold);
  w.on('focus', () => w.flashFrame(false));
  w.on('show', () => { applyBadge(); refreshTray(); });
  w.on('hide', () => refreshTray());
  w.webContents.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) { hold.stop(); pageBinds = {}; sysaudio.stop(); popup.hide(); } });
  w.webContents.on('did-finish-load', () => armKeys());
  w.webContents.on('render-process-gone', () => { hold.stop(); sysaudio.stop(); });
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('data:text/html')) return;
    if (!ours(url)) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); }
  });
  w.webContents.on('did-fail-load', (_e, code, _desc, url, isMain) => {
    if (isMain && code !== -3 && !String(url).startsWith('data:')) w.loadURL(offlinePage());
  });
  w.webContents.on('context-menu', (_e, p) => {
    const items = [];
    if (p.misspelledWord) {
      for (const s of (p.dictionarySuggestions || []).slice(0, 5)) items.push({ label: s, click: () => w.webContents.replaceMisspelling(s) });
      if (!items.length) items.push({ label: 'No suggestions', enabled: false });
      items.push({ type: 'separator' });
    }
    if (p.isEditable) {
      items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' });
    } else if (p.selectionText) {
      items.push({ role: 'copy' });
    }
    if (p.linkURL && /^https?:/i.test(p.linkURL)) {
      if (items.length) items.push({ type: 'separator' });
      items.push({ label: 'Open link in your browser', click: () => shell.openExternal(p.linkURL) }, { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) });
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: w });
  });
  w.loadURL(START_URL);
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Flimbus', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn', accelerator: 'CommandOrControl+=' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools', visible: false }, { type: 'separator' }, { label: 'Quit', accelerator: 'CommandOrControl+Q', click: quitApp }] },
  ]));
}

function tooltip() {
  const bits = ['Flimbus'];
  if (status.ring) bits.push('Incoming call');
  else if (status.call) bits.push('In a call');
  if (status.unread > 0) bits.push(status.unread + (status.unread === 1 ? ' unread message' : ' unread messages'));
  return bits.join(' - ');
}

function refreshTray() {
  if (!trayWorks()) return;
  const key = status.unread + '|' + status.call + '|' + status.ring + '|' + (win && !win.isDestroyed() && win.isVisible()) + '|' + JSON.stringify(prefs.get().autoStart) + '|' + updater.get().phase;
  const imgKey = status.unread > 0 ? '1' : '0';
  if (imgKey !== trayShown && baseIcon) { tray.setImage(badge.trayImage(baseIcon, status.unread)); trayShown = imgKey; }
  tray.setToolTip(tooltip());
  if (tray.__key === key) return;
  tray.__key = key;
  const visible = !!(win && !win.isDestroyed() && win.isVisible());
  const up = updater.get();
  const items = [
    { label: visible ? 'Hide Flimbus' : 'Open Flimbus', click: () => (visible ? win.hide() : showWindow()) },
  ];
  if (status.ring) items.push({ label: 'Answer call', click: () => { showWindow(); sendPage('flimbus:notice', { act: 'answer', call: popup.state().call || '' }); } });
  items.push({ type: 'separator' });
  if (systemApp()) items.push({ label: 'Start Flimbus when Windows starts', type: 'checkbox', checked: prefs.get().autoStart, click: (i) => applyPrefs({ autoStart: i.checked }) });
  if (up.phase === 'ready') items.push({ label: 'Restart to update to ' + (up.next || 'the new version'), click: () => updater.install() });
  else items.push({ label: 'Check for updates', enabled: up.phase !== 'checking' && up.phase !== 'downloading', click: () => updater.check(true) });
  items.push({ type: 'separator' }, { label: 'Quit Flimbus', click: quitApp });
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

function createTray() {
  try {
    baseIcon = nativeImage.createFromPath(ICON_PATH);
    if (baseIcon.isEmpty()) baseIcon = null;
    tray = new Tray(baseIcon ? badge.trayImage(baseIcon, 0) : nativeImage.createEmpty());
    trayShown = '0';
    tray.on('click', toggleWindow);
    tray.on('double-click', showWindow);
    refreshTray();
  } catch { tray = null; }
}

function applyBadge() {
  if (!win || win.isDestroyed() || process.platform !== 'win32') return;
  const n = status.unread;
  try {
    if (prefs.get().badge && n > 0) win.setOverlayIcon(badge.overlay(n), n + (n === 1 ? ' unread message' : ' unread messages'));
    else win.setOverlayIcon(null, '');
  } catch {}
}

function applyPrefs(patch) {
  const before = prefs.get();
  const next = prefs.set(patch);
  if (systemApp() && next.autoStart !== before.autoStart) {
    try { app.setLoginItemSettings({ openAtLogin: next.autoStart, args: ['--hidden'] }); } catch {}
  }
  if (next.badge !== before.badge) applyBadge();
  if (JSON.stringify(next.binds) !== JSON.stringify(before.binds)) armKeys();
  if (tray) tray.__key = '';
  refreshTray();
  sendPage('flimbus:prefs', publicPrefs());
  return next;
}

function publicPrefs() {
  return { ...prefs.get(), packaged: systemApp(), tray: trayWorks(), platform: process.platform, defaults: prefs.DEFAULT_BINDS };
}

async function listSources() {
  const own = win && !win.isDestroyed() ? win.getMediaSourceId() : '';
  const list = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 480, height: 270 }, fetchWindowIcons: true });
  return list.filter((s) => s.id !== own && (s.name || s.id.startsWith('screen:'))).map((s) => ({
    id: s.id,
    name: s.name,
    kind: s.id.startsWith('screen:') ? 'screen' : 'window',
    thumb: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toJPEG(70).toString('base64') : '',
    icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.resize({ width: 32, height: 32 }).toPNG().toString('base64') : '',
  }));
}

function trusted(e) {
  try { return ours(e.senderFrame.url); } catch { return false; }
}

function onNoticeAction(ev) {
  if (ev.act === 'answer') showWindow();
  sendPage('flimbus:notice', ev);
  if (ev.act === 'open') showWindow();
}

function setup() {
  const ses = session.defaultSession;
  const allowed = new Set(['media', 'display-capture', 'notifications', 'clipboard-sanitized-write', 'fullscreen', 'pointerLock', 'speaker-selection']);
  ses.setPermissionRequestHandler((wc, permission, cb, details) => cb(allowed.has(permission) && ours(details.requestingUrl || wc.getURL())));
  ses.setPermissionCheckHandler((wc, permission, origin) => allowed.has(permission) && ours(origin || (wc && wc.getURL()) || ''));
  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      const want = pending;
      pending = null;
      const pick = (want && sources.find((s) => s.id === want.id)) || null;
      if (!pick) { callback({}); return; }
      if (want.audio && process.platform === 'win32') callback({ video: pick, audio: 'loopback' });
      else callback({ video: pick });
    } catch { callback({}); }
  }, { useSystemPicker: false });
  notify.init(onNoticeAction, ICON_PATH);
  popup.init(onNoticeAction);
  updater.init({ send: (s) => { sendPage('flimbus:update', s); if (tray) tray.__key = ''; refreshTray(); }, enabled: () => prefs.get().updates, beforeInstall: () => { quitting = true; } });
  ipcMain.handle('flimbus:sources', async (e) => (trusted(e) ? listSources() : []));
  ipcMain.handle('flimbus:capture', (e, sel) => {
    if (!trusted(e) || !sel || typeof sel.id !== 'string' || !SOURCE_ID.test(sel.id)) return false;
    pending = { id: sel.id, audio: !!sel.audio };
    return true;
  });
  ipcMain.handle('flimbus:holdkeys', (e, cfg) => {
    if (!trusted(e)) return { ptt: false, ptm: false };
    pageBinds = {
      ptt: cfg && typeof cfg.ptt === 'string' ? cfg.ptt.slice(0, 48) : '',
      ptm: cfg && typeof cfg.ptm === 'string' ? cfg.ptm.slice(0, 48) : '',
    };
    const r = armKeys();
    return { ptt: !!r.ptt, ptm: !!r.ptm };
  });
  ipcMain.handle('flimbus:binds', (e, cfg) => {
    if (!trusted(e)) return {};
    const next = {};
    if (cfg && typeof cfg === 'object') {
      for (const name of Object.keys(cfg).slice(0, 16)) {
        if (name !== 'show' && keys.NAME_RE.test(name) && typeof cfg[name] === 'string') next[name] = cfg[name].slice(0, 48);
      }
    }
    pageBinds = next;
    return armKeys();
  });
  ipcMain.handle('flimbus:info', (e) => (trusted(e) ? { version: app.getVersion(), platform: process.platform, electron: process.versions.electron, chrome: process.versions.chrome, packaged: app.isPackaged, caps: CAPS } : null));
  ipcMain.handle('flimbus:prefs', (e) => (trusted(e) ? publicPrefs() : null));
  ipcMain.handle('flimbus:setprefs', (e, patch) => {
    if (!trusted(e)) return null;
    applyPrefs(patch);
    return publicPrefs();
  });
  ipcMain.handle('flimbus:notify', (e, n) => {
    if (!trusted(e)) return false;
    const shown = notify.show(n);
    if (shown && n && n.flash !== false && prefs.get().flash && win && !win.isDestroyed() && win.isVisible() && !win.isFocused()) win.flashFrame(true);
    return shown;
  });
  ipcMain.handle('flimbus:notify-close', (e, tag) => {
    if (!trusted(e)) return false;
    if (tag === '*') notify.closeAll();
    else if (typeof tag === 'string') notify.close(tag.slice(0, 80));
    return true;
  });
  ipcMain.handle('flimbus:status', (e, s) => {
    if (!trusted(e) || !s || typeof s !== 'object') return false;
    status = { unread: Math.max(0, Math.min(9999, Math.floor(Number(s.unread) || 0))), call: !!s.call, ring: !!s.ring };
    applyBadge();
    refreshTray();
    return true;
  });
  ipcMain.handle('flimbus:popup', async (e, info) => {
    if (!trusted(e)) return false;
    if (!info) { popup.hide(); return true; }
    return popup.show(info);
  });
  ipcMain.handle('flimbus:show', (e) => { if (!trusted(e)) return false; showWindow(); return true; });
  ipcMain.handle('flimbus:sys-start', async (e, sel) => {
    if (!trusted(e)) return { ok: false, error: 'denied' };
    const id = sel && typeof sel.id === 'string' && SOURCE_ID.test(sel.id) ? sel.id : '';
    const target = e.sender;
    return sysaudio.start(id, (buf) => { if (!target.isDestroyed()) target.send('flimbus:sysaudio', buf); }, () => { if (!target.isDestroyed()) target.send('flimbus:sysaudio-end'); });
  });
  ipcMain.handle('flimbus:sys-stop', (e) => { if (!trusted(e)) return false; sysaudio.stop(); return true; });
  ipcMain.handle('flimbus:update', (e) => (trusted(e) ? updater.get() : null));
  ipcMain.handle('flimbus:update-check', async (e) => (trusted(e) ? updater.check(true) : null));
  ipcMain.handle('flimbus:update-install', (e) => (trusted(e) ? updater.install() : false));
}

function testHook() {
  const port = Number(process.env.FLIMBUS_TEST);
  if (!port) return;
  const net = require('node:net');
  const handle = async (m) => {
    const alive = win && !win.isDestroyed();
    if (m.cmd === 'state') return { visible: alive && win.isVisible(), focused: alive && win.isFocused(), minimized: alive && win.isMinimized(), tray: trayWorks(), tooltip: tray ? tooltip() : '', status, quitting, notices: notify.state(), popup: popup.state(), sys: sysaudio.state(), autoInstall: updater.autoInstall(), armed: hold.armed(), prefs: prefs.get(), url: alive ? win.webContents.getURL() : '' };
    if (m.cmd === 'close') { if (alive) win.close(); return true; }
    if (m.cmd === 'tray-click') { toggleWindow(); return true; }
    if (m.cmd === 'tray-menu') return tray ? tray.__key || '' : '';
    if (m.cmd === 'click-notice') return notify.fire(String(m.tag));
    if (m.cmd === 'popup') return popup.press(m.act);
    if (m.cmd === 'popup-shot') return popup.shot();
    if (m.cmd === 'popup-show') return popup.show({ box: 'a'.repeat(32), name: String(m.name || 'Dana'), video: !!m.video, avatar: m.avatar || '' });
    if (m.cmd === 'quit') { setTimeout(quitApp, 50); return true; }
    if (m.cmd === 'tray-image') return tray && baseIcon ? badge.trayImage(baseIcon, Number(m.n) || 0).toPNG({ scaleFactor: 2 }).toString('base64') : '';
    if (m.cmd === 'overlay-image') return badge.overlay(Number(m.n) || 1).toPNG().toString('base64');
    return null;
  };
  net.createServer((sock) => {
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('error', () => {});
    sock.on('data', async (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        let v = null;
        try { v = await handle(m); } catch (e) { v = { error: String(e && e.message) }; }
        sock.write(JSON.stringify({ id: m.id, v }) + '\n');
      }
    });
  }).listen(port, '127.0.0.1');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.on('before-quit', () => { quitting = true; sysaudio.stop(); hold.stop(); notify.closeAll(); });
  app.whenReady().then(() => {
    setup();
    buildMenu();
    createTray();
    let p = prefs.get();
    const plan = startup.plan(p, systemApp());
    if (plan.flip) { p = prefs.set(plan.patch); startupFlipped = true; }
    if (systemApp()) { try { app.setLoginItemSettings({ openAtLogin: p.autoStart, args: ['--hidden'] }); } catch {} }
    createWindow(true);
    for (const ev of ['resume', 'unlock-screen']) powerMonitor.on(ev, () => sendPage('flimbus:resume', true));
    testHook();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(false); });
  });
  app.on('window-all-closed', () => { if (quitting || !trayWorks() || !prefs.get().closeToTray) app.quit(); });
}
