'use strict';

const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const APP_NAME = 'Literature Viewer';
const BACKEND_HOST = '127.0.0.1';
const PREFERRED_BACKEND_PORT = 43127;
const BACKEND_PORT_ATTEMPTS = 20;
const BACKEND_START_TIMEOUT_MS = 120_000;
const SMOKE_TEST = process.argv.includes('--smoke-test');

// 仅作为远程桌面/网络盘等无可用 GPU 进程环境的兼容开关；正常安装默认保留加速。
if (process.env.LV_DISABLE_GPU === '1') app.disableHardwareAcceleration();

let backendProcess = null;
let backendLog = null;
let backendStopping = false;
let mainWindow = null;
let rendererUrl = null;
let runtimeApiBase = null;

function projectRoot() {
  return path.resolve(__dirname, '..');
}

function dataPaths() {
  const root = app.getPath('userData');
  return {
    root,
    storage: path.join(root, 'storage'),
    archives: path.join(root, 'archives'),
    envFile: path.join(root, '.env'),
    logFile: path.join(root, 'backend.log'),
  };
}

function canListen(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.listen({ host: BACKEND_HOST, port, exclusive: true }, () => {
      probe.close(() => resolve(true));
    });
  });
}

async function chooseBackendPort() {
  for (let offset = 0; offset < BACKEND_PORT_ATTEMPTS; offset += 1) {
    const port = PREFERRED_BACKEND_PORT + offset;
    if (await canListen(port)) return port;
  }

  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', reject);
    probe.listen({ host: BACKEND_HOST, port: 0, exclusive: true }, () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => (port ? resolve(port) : reject(new Error('Unable to allocate a port'))));
    });
  });
}

function backendLaunch(port) {
  const commonArgs = ['--host', BACKEND_HOST, '--port', String(port)];

  if (app.isPackaged) {
    const executableName = process.platform === 'win32'
      ? 'literature-viewer-backend.exe'
      : 'literature-viewer-backend';
    const executable = path.join(process.resourcesPath, 'backend', executableName);
    if (!fs.existsSync(executable)) {
      throw new Error(`Packaged backend is missing: ${executable}`);
    }
    return { command: executable, args: commonArgs, cwd: path.dirname(executable) };
  }

  const root = projectRoot();
  const backendDir = path.join(root, 'backend');
  const uvCommand = process.platform === 'win32' ? 'uv.exe' : 'uv';
  return {
    command: uvCommand,
    args: [
      'run',
      '--project',
      backendDir,
      '--no-dev',
      'python',
      path.join(backendDir, 'desktop_entry.py'),
      ...commonArgs,
    ],
    cwd: backendDir,
  };
}

function backendEnvironment() {
  const env = { ...process.env, PYTHONUNBUFFERED: '1', LV_DESKTOP: '1' };

  if (app.isPackaged) {
    const paths = dataPaths();
    const rendererDir = path.join(process.resourcesPath, 'renderer');
    if (!fs.existsSync(path.join(rendererDir, 'index.html'))) {
      throw new Error(`Packaged renderer is missing: ${rendererDir}`);
    }
    fs.mkdirSync(paths.storage, { recursive: true });
    fs.mkdirSync(paths.archives, { recursive: true });
    env.LV_STORAGE_DIR = paths.storage;
    env.LV_ARCHIVE_DIR = paths.archives;
    env.LV_ENV_FILE = paths.envFile;
    env.LV_FRONTEND_DIR = rendererDir;
  } else {
    env.UV_PROJECT_ENVIRONMENT = path.join(
      projectRoot(),
      '.electron-build',
      `venv-dev-${process.platform}-${process.arch}`,
    );
  }

  return env;
}

function appendBackendLog(chunk) {
  const text = chunk.toString();
  if (!app.isPackaged) process.stdout.write(`[backend] ${text}`);
  if (backendLog) backendLog.write(text);
}

function appendStartupFailure(detail) {
  if (!app.isPackaged) return;
  try {
    fs.appendFileSync(
      dataPaths().logFile,
      `[${new Date().toISOString()}] Application startup failed: ${detail}\n`,
      'utf8',
    );
  } catch {
    // 启动失败路径中日志也可能不可写；错误框仍会展示原始异常。
  }
}

function startBackend(port) {
  const launch = backendLaunch(port);
  const env = backendEnvironment();

  if (app.isPackaged) {
    backendLog = fs.createWriteStream(dataPaths().logFile, { flags: 'a' });
    backendLog.write(`\n[${new Date().toISOString()}] Starting backend on ${BACKEND_HOST}:${port}\n`);
  }

  backendProcess = spawn(launch.command, launch.args, {
    cwd: launch.cwd,
    env,
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  backendProcess.stdout.on('data', appendBackendLog);
  backendProcess.stderr.on('data', appendBackendLog);
  backendProcess.once('error', (error) => appendBackendLog(`Backend process error: ${error.stack || error}\n`));
  backendProcess.once('exit', (code, signal) => {
    appendBackendLog(`Backend exited (code=${code}, signal=${signal})\n`);
    backendProcess = null;
    if (!backendStopping && !app.isQuitting) {
      dialog.showErrorBox(APP_NAME, '本地后端意外退出。请查看应用数据目录中的 backend.log。');
      app.quit();
    }
  });
}

function requestHealth(apiBase) {
  return new Promise((resolve) => {
    const req = http.get(`${apiBase}/health`, { timeout: 1_500 }, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    req.once('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.once('error', () => resolve(false));
  });
}

async function waitForBackend(apiBase) {
  const deadline = Date.now() + BACKEND_START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!backendProcess) throw new Error('Backend process exited during startup');
    if (await requestHealth(apiBase)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Backend did not become healthy within ${BACKEND_START_TIMEOUT_MS / 1000}s`);
}

function stopBackend() {
  backendStopping = true;
  if (backendProcess && !backendProcess.killed) {
    if (process.platform === 'win32') {
      // PyInstaller onefile 在 Windows 上会派生真正运行 Python 的子进程；只
      // kill 外层 bootloader 会留下孤儿后端，因此必须结束整棵进程树。
      spawnSync('taskkill.exe', ['/pid', String(backendProcess.pid), '/t', '/f'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } else {
      try {
        process.kill(-backendProcess.pid, 'SIGTERM');
      } catch {
        backendProcess.kill('SIGTERM');
      }
    }
  }
  backendProcess = null;
  if (backendLog) backendLog.end();
  backendLog = null;
}

function safeExternalUrl(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function configureWindowNavigation(window) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('data:image/')) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
        },
      };
    }
    if (safeExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (rendererUrl && new URL(url).origin === new URL(rendererUrl).origin) return;
    event.preventDefault();
    if (safeExternalUrl(url)) void shell.openExternal(url);
  });
}

function createWindow(apiBase) {
  const preload = path.join(__dirname, 'preload.cjs');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 680,
    show: false,
    backgroundColor: '#fdfdfb',
    title: APP_NAME,
    webPreferences: {
      preload,
      additionalArguments: [`--lv-api-base=${apiBase}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  configureWindowNavigation(mainWindow);
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  if (SMOKE_TEST) {
    // CI/打包验收：确认页面实际加载后走正常 app.quit 生命周期。
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => app.quit(), 3_000);
    });
  }
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  void mainWindow.loadURL(rendererUrl);
}

function configureIpc() {
  ipcMain.handle('dialog:select-directory', async (_event, defaultPath) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      defaultPath: typeof defaultPath === 'string' && defaultPath ? defaultPath : undefined,
      properties: ['openDirectory'],
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });

  ipcMain.handle('dialog:select-file', async (_event, defaultPath) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      defaultPath: typeof defaultPath === 'string' && defaultPath ? defaultPath : undefined,
      properties: ['openFile'],
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });

  ipcMain.handle('app:open-data-directory', async () => shell.openPath(dataPaths().root));
}

function configureMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        {
          label: '打开应用数据目录',
          click: () => void shell.openPath(dataPaths().root),
        },
        { type: 'separator' },
        process.platform === 'darwin' ? { role: 'close' } : { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'togglefullscreen', label: '切换全屏' },
        ...(!app.isPackaged ? [{ role: 'toggleDevTools', label: '开发者工具' }] : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function launch() {
  const port = await chooseBackendPort();
  const apiBase = `http://${BACKEND_HOST}:${port}/api`;
  runtimeApiBase = apiBase;
  startBackend(port);
  await waitForBackend(apiBase);

  rendererUrl = process.env.ELECTRON_RENDERER_URL || `http://${BACKEND_HOST}:${port}`;
  createWindow(apiBase);
}

app.isQuitting = false;
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.on('before-quit', () => {
  app.isQuitting = true;
  stopBackend();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (!mainWindow && rendererUrl && runtimeApiBase) createWindow(runtimeApiBase);
});

if (hasSingleInstanceLock) {
  app.whenReady()
    .then(() => {
      configureIpc();
      configureMenu();
      return launch();
    })
    .catch((error) => {
      const detail = error instanceof Error ? error.stack || error.message : String(error);
      appendBackendLog(`Application startup failed: ${detail}\n`);
      appendStartupFailure(detail);
      dialog.showErrorBox(APP_NAME, `应用启动失败：\n\n${detail}`);
      app.quit();
    });
}
