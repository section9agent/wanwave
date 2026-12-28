'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (ch, fn) => {
  const h = (_e, d) => fn(d);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('tw', {
  pathForFile: file => webUtils.getPathForFile(file),
  imageInfo: p => ipcRenderer.invoke('image:info', p),
  pickImage: () => ipcRenderer.invoke('image:pick'),
  status: () => ipcRenderer.invoke('setup:status'),
  setSettings: patch => ipcRenderer.invoke('settings:set', patch),
  pickFile: key => ipcRenderer.invoke('setup:pickFile', key),
  forget: key => ipcRenderer.invoke('setup:forget', key),
  pickFolder: which => ipcRenderer.invoke('setup:pickFolder', which),
  download: key => ipcRenderer.invoke('setup:download', key),
  cancelDownload: key => ipcRenderer.invoke('setup:cancelDownload', key),
  checkEngine: () => ipcRenderer.invoke('engine:check'),
  start: req => ipcRenderer.invoke('job:start', req),
  cancel: () => ipcRenderer.invoke('job:cancel'),
  previewPrep: req => ipcRenderer.invoke('preview:prep', req),
  previewOutputPath: name => ipcRenderer.invoke('preview:outputPath', name),
  readFile: p => ipcRenderer.invoke('file:read', p),
  writeFile: (p, bytes) => ipcRenderer.invoke('file:write', p, bytes),
  saveAs: p => ipcRenderer.invoke('file:saveAs', p),
  show: p => ipcRenderer.invoke('shell:show', p),
  open: p => ipcRenderer.invoke('shell:open', p),
  history: () => ipcRenderer.invoke('history:list'),
  onJob: fn => on('job:event', fn),
  onDownload: fn => on('download:progress', fn),
  platform: process.platform
});
