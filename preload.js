const { contextBridge, ipcRenderer } = require('electron');

const arg = process.argv.find((a) => a.startsWith('--flimbus-origin='));
const origin = arg ? arg.slice('--flimbus-origin='.length) : '';

function listen(channel, map) {
  return (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on(channel, (_e, ev) => { try { cb(map(ev)); } catch {} });
  };
}

if (origin && location.origin === origin) {
  contextBridge.exposeInMainWorld('flimbusDesktop', {
    desktop: true,
    platform: process.platform,
    caps: ['notify', 'tray', 'binds', 'popup', 'sysaudio', 'update', 'prefs'],
    sources: () => ipcRenderer.invoke('flimbus:sources'),
    setCapture: (sel) => ipcRenderer.invoke('flimbus:capture', { id: String(sel && sel.id || ''), audio: !!(sel && sel.audio) }),
    info: () => ipcRenderer.invoke('flimbus:info'),
    holdKeys: (cfg) => ipcRenderer.invoke('flimbus:holdkeys', { ptt: String(cfg && cfg.ptt || ''), ptm: String(cfg && cfg.ptm || '') }),
    onHoldKey: listen('flimbus:holdkey', (ev) => ({ k: String(ev && ev.k || ''), down: !!(ev && ev.down), front: !!(ev && ev.front) })),
    setBinds: (cfg) => {
      const out = {};
      if (cfg && typeof cfg === 'object') for (const k of Object.keys(cfg).slice(0, 16)) out[String(k)] = String(cfg[k] || '');
      return ipcRenderer.invoke('flimbus:binds', out);
    },
    onBind: listen('flimbus:bind', (ev) => ({ k: String(ev && ev.k || ''), down: !!(ev && ev.down), front: !!(ev && ev.front) })),
    prefs: () => ipcRenderer.invoke('flimbus:prefs'),
    setPrefs: (patch) => ipcRenderer.invoke('flimbus:setprefs', patch && typeof patch === 'object' ? JSON.parse(JSON.stringify(patch)) : {}),
    onPrefs: listen('flimbus:prefs', (p) => JSON.parse(JSON.stringify(p || {}))),
    notify: (n) => ipcRenderer.invoke('flimbus:notify', {
      tag: String(n && n.tag || ''),
      title: String(n && n.title || ''),
      body: String(n && n.body || ''),
      chat: String(n && n.chat || ''),
      icon: typeof (n && n.icon) === 'string' ? n.icon : '',
      silent: !!(n && n.silent),
      urgent: !!(n && n.urgent),
      flash: !(n && n.flash === false),
    }),
    closeNotice: (tag) => ipcRenderer.invoke('flimbus:notify-close', String(tag || '')),
    onNotice: listen('flimbus:notice', (ev) => ({ act: String(ev && ev.act || ''), chat: String(ev && ev.chat || ''), call: String(ev && ev.call || ''), tag: String(ev && ev.tag || '') })),
    setStatus: (s) => ipcRenderer.invoke('flimbus:status', { unread: Number(s && s.unread) || 0, call: !!(s && s.call), ring: !!(s && s.ring) }),
    callPopup: (info) => ipcRenderer.invoke('flimbus:popup', info ? { box: String(info.box || ''), name: String(info.name || ''), video: !!info.video, avatar: typeof info.avatar === 'string' ? info.avatar : '' } : null),
    show: () => ipcRenderer.invoke('flimbus:show'),
    onResume: listen('flimbus:resume', () => true),
    sysAudio: {
      start: (sel) => ipcRenderer.invoke('flimbus:sys-start', { id: String(sel && sel.id || '') }),
      stop: () => ipcRenderer.invoke('flimbus:sys-stop'),
      onData: (cb) => {
        if (typeof cb !== 'function') return;
        ipcRenderer.on('flimbus:sysaudio', (_e, buf) => { try { cb(buf); } catch {} });
      },
      onEnd: listen('flimbus:sysaudio-end', () => true),
    },
    update: {
      state: () => ipcRenderer.invoke('flimbus:update'),
      check: () => ipcRenderer.invoke('flimbus:update-check'),
      install: () => ipcRenderer.invoke('flimbus:update-install'),
      onState: listen('flimbus:update', (s) => JSON.parse(JSON.stringify(s || {}))),
    },
  });
}
