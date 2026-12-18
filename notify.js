const { Notification, nativeImage } = require('electron');

const live = new Map();
const log = [];
let onClick = () => {};
let appIcon = null;

function init(handler, iconPath) {
  onClick = handler;
  try { appIcon = nativeImage.createFromPath(iconPath); } catch { appIcon = null; }
}

function text(v, max) {
  return typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max) : '';
}

function iconOf(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > 260000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) return appIcon || undefined;
  try {
    const img = nativeImage.createFromDataURL(dataUrl);
    return img.isEmpty() ? appIcon || undefined : img.resize({ width: 96, height: 96, quality: 'good' });
  } catch { return appIcon || undefined; }
}

function show(n) {
  if (!Notification.isSupported() || !n || typeof n !== 'object') return false;
  const tag = text(n.tag, 80) || 'flimbus';
  const prev = live.get(tag);
  if (prev) { try { prev.close(); } catch {} live.delete(tag); }
  const chat = /^[0-9a-f]{8,64}$/i.test(String(n.chat || '')) ? String(n.chat) : '';
  const note = new Notification({
    title: text(n.title, 120) || 'Flimbus',
    body: text(n.body, 300),
    silent: !!n.silent,
    icon: iconOf(n.icon),
    urgency: n.urgent ? 'critical' : 'normal',
    timeoutType: n.urgent ? 'never' : 'default',
  });
  note.on('click', () => { live.delete(tag); onClick({ act: 'open', chat, tag }); });
  note.on('close', () => { if (live.get(tag) === note) live.delete(tag); });
  live.set(tag, note);
  log.push({ tag, title: text(n.title, 120), body: text(n.body, 300), silent: !!n.silent, chat });
  if (log.length > 50) log.shift();
  note.show();
  return true;
}

function close(tag) {
  const note = live.get(tag);
  if (note) { try { note.close(); } catch {} live.delete(tag); }
}

function closeAll() {
  for (const note of live.values()) { try { note.close(); } catch {} }
  live.clear();
}

function state() {
  return { live: [...live.keys()], log: log.slice() };
}

function fire(tag) {
  const note = live.get(tag);
  if (note) note.emit('click');
  return !!note;
}

module.exports = { init, show, close, closeAll, state, fire };
