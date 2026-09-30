'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const apiBaseArgument = process.argv.find((arg) => arg.startsWith('--lv-api-base='));
const apiBase = apiBaseArgument ? apiBaseArgument.slice('--lv-api-base='.length) : null;

contextBridge.exposeInMainWorld('literatureViewer', {
  apiBase,
  platform: process.platform,
  selectDirectory: (defaultPath) => ipcRenderer.invoke('dialog:select-directory', defaultPath),
  selectFile: (defaultPath) => ipcRenderer.invoke('dialog:select-file', defaultPath),
  openDataDirectory: () => ipcRenderer.invoke('app:open-data-directory'),
});
