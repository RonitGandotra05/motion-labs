const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('motionLabsDesktop', {
  revealLibrary: () => ipcRenderer.invoke('library:reveal')
});
