'use strict';

const { contextBridge } = require('electron');

const apiArgument = process.argv.find((argument) => argument.startsWith('--lv-api-base='));
const apiBaseUrl = apiArgument?.slice('--lv-api-base='.length);

if (!apiBaseUrl) {
  throw new Error('Literature Viewer API address was not provided to the renderer');
}

contextBridge.exposeInMainWorld('literatureViewer', {
  apiBaseUrl,
  isDesktop: true,
  platform: process.platform,
});
