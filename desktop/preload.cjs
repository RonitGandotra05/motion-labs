const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('motionLabsDesktop', {
  revealLibrary: () => ipcRenderer.invoke('library:reveal'),
  updates: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    cancel: () => ipcRenderer.invoke('update:cancel'),
    install: () => ipcRenderer.invoke('update:install'),
    subscribe(callback) {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('update:state', listener);
      return () => ipcRenderer.removeListener('update:state', listener);
    }
  }
});
