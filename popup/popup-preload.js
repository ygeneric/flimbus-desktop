const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flimbusPopup', {
  onShow: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('popup:show', (_e, info) => {
      try { cb({ name: String(info && info.name || ''), video: !!(info && info.video), avatar: typeof (info && info.avatar) === 'string' ? info.avatar : '' }); } catch {}
    });
  },
  act: (a) => ipcRenderer.send('popup:act', a === 'answer' ? 'answer' : 'decline'),
});
