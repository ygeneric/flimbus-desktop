const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('node:path');

const W = 392;
const H = 136;
const MAX_MS = 90000;

let win = null;
let current = null;
let timer = null;
let onAct = () => {};
let ready = null;

function init(handler) {
  onAct = handler;
  ipcMain.on('popup:act', (e, a) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents || !current) return;
    const call = current;
    hide();
    onAct({ act: a === 'answer' ? 'answer' : 'decline', call: call.box });
  });
}

function make() {
  const w = new BrowserWindow({
    width: W,
    height: H,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'popup', 'popup-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  w.setAlwaysOnTop(true, 'screen-saver');
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.on('closed', () => { win = null; ready = null; });
  ready = new Promise((resolve) => w.webContents.once('did-finish-load', resolve));
  w.loadFile(path.join(__dirname, 'popup', 'popup.html'));
  return w;
}

function place() {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const a = d.workArea;
  win.setBounds({ x: a.x + a.width - W - 8, y: a.y + a.height - H - 8, width: W, height: H });
}

async function show(info) {
  if (!info || typeof info !== 'object' || !/^[0-9a-f]{8,64}$/i.test(String(info.box || ''))) return false;
  if (!win || win.isDestroyed()) win = make();
  const w = win;
  await ready;
  if (!w || w.isDestroyed()) return false;
  current = { box: String(info.box), video: !!info.video };
  const avatar = typeof info.avatar === 'string' && info.avatar.length < 260000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(info.avatar) ? info.avatar : '';
  w.webContents.send('popup:show', { name: String(info.name || '').slice(0, 80), video: !!info.video, avatar });
  place();
  if (!w.isVisible()) w.showInactive();
  clearTimeout(timer);
  timer = setTimeout(hide, MAX_MS);
  return true;
}

function hide() {
  clearTimeout(timer);
  timer = null;
  current = null;
  if (win && !win.isDestroyed() && win.isVisible()) win.hide();
}

function state() {
  return { visible: !!(win && !win.isDestroyed() && win.isVisible()), call: current ? current.box : '', bounds: win && !win.isDestroyed() ? win.getBounds() : null };
}

function press(a) {
  if (!win || win.isDestroyed() || !current) return false;
  const call = current;
  hide();
  onAct({ act: a === 'answer' ? 'answer' : 'decline', call: call.box });
  return true;
}

async function shot() {
  if (!win || win.isDestroyed()) return '';
  const img = await win.webContents.capturePage();
  return img.toPNG().toString('base64');
}

module.exports = { init, show, hide, state, press, shot };
