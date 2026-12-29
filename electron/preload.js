const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flameLionAPI', {
  exportPdfReport: (htmlContent, defaultFilename) =>
    ipcRenderer.invoke('export-pdf-report', { htmlContent, defaultFilename }),
  switchGpu: (mode) =>
    ipcRenderer.invoke('switch-gpu', mode),
  setStressActive: (active) =>
    ipcRenderer.invoke('set-stress-active', Boolean(active))
});
