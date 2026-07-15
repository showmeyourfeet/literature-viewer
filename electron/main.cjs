'use strict';

const { app, BrowserWindow, dialog, shell } = require('electron');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const BACKEND_HOST = '127.0.0.1';
const BACKEND_START_TIMEOUT_MS = 60_000;

let backendProcess;
let backendLogStream;
let mainWindow;
let isQuitting = false;

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, BACKEND_HOST, () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Unable to allocate a backend port')));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function resolveDevelopmentPython() {
  if (process.env.LV_PYTHON_EXECUTABLE) return process.env.LV_PYTHON_EXECUTABLE;

  const backendDirectory = path.join(app.getAppPath(), 'backend');
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(backendDirectory, '.venv', 'Scripts', 'python.exe'),
          path.join(backendDirectory, 'venv', 'Scripts', 'python.exe'),
        ]
      : [
          path.join(backendDirectory, '.venv', 'bin', 'python'),
          path.join(backendDirectory, 'venv', 'bin', 'python'),
        ];

  return candidates.find((candidate) => fs.existsSync(candidate)) ??
    (process.platform === 'win32' ? 'python.exe' : 'python3');
}

function backendLaunchSpec(port) {
  const serverArguments = ['--host', BACKEND_HOST, '--port', String(port)];

  if (app.isPackaged) {
    const executable = path.join(
      process.resourcesPath,
      'backend',
      process.platform === 'win32'
        ? 'literature-viewer-backend.exe'
        : 'literature-viewer-backend',
    );
    if (!fs.existsSync(executable)) {
      throw new Error(`Packaged backend is missing: ${executable}`);
    }
    return {
      command: executable,
      args: serverArguments,
      cwd: path.dirname(executable),
    };
  }

  const backendDirectory = path.join(app.getAppPath(), 'backend');
  return {
    command: resolveDevelopmentPython(),
    args: ['-m', 'uvicorn', 'app.main:app', ...serverArguments],
    cwd: backendDirectory,
  };
}

function appendBackendLog(chunk) {
  if (!backendLogStream) return;
  backendLogStream.write(chunk);
}

function startBackend(port) {
  const userDataDirectory = app.getPath('userData');
  const logsDirectory = path.join(userDataDirectory, 'logs');
  fs.mkdirSync(logsDirectory, { recursive: true });
  backendLogStream = fs.createWriteStream(path.join(logsDirectory, 'backend.log'), {
    flags: 'a',
  });
  appendBackendLog(`\n--- backend start ${new Date().toISOString()} ---\n`);

  const spec = backendLaunchSpec(port);
  backendProcess = spawn(spec.command, spec.args, {
    cwd: spec.cwd,
    env: {
      ...process.env,
      PYTHONUNBUFFERED: '1',
      LV_STORAGE_DIR: path.join(userDataDirectory, 'storage'),
      LV_ARCHIVE_DIR: path.join(userDataDirectory, 'archives'),
      LV_ENV_FILE: path.join(userDataDirectory, '.env'),
      LV_REPO_ROOTS: app.getPath('home'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  backendProcess.stdout?.on('data', appendBackendLog);
  backendProcess.stderr?.on('data', appendBackendLog);
  backendProcess.once('error', (error) => appendBackendLog(`${error.stack ?? error}\n`));
  backendProcess.once('exit', (code, signal) => {
    appendBackendLog(`--- backend exit code=${code} signal=${signal} ---\n`);
    backendProcess = undefined;
    backendLogStream?.end();
    backendLogStream = undefined;
    if (!isQuitting && mainWindow && !mainWindow.isDestroyed()) {
      dialog.showErrorBox(
        'Literature Viewer backend stopped',
        `The local backend exited unexpectedly. See ${path.join(logsDirectory, 'backend.log')}`,
      );
    }
  });
}

function stopBackend() {
  if (!backendProcess || backendProcess.killed) return;
  const pid = backendProcess.pid;
  if (process.platform === 'win32' && pid) {
    spawnSync('taskkill.exe', ['/pid', String(pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    backendProcess.kill('SIGTERM');
  }
  backendProcess = undefined;
}

function healthCheck(port) {
  return new Promise((resolve, reject) => {
    const request = http.get(
      {
        hostname: BACKEND_HOST,
        port,
        path: '/api/health',
        timeout: 1_000,
      },
      (response) => {
        response.resume();
        response.once('end', () =>
          response.statusCode === 200
            ? resolve()
            : reject(new Error(`Backend health check returned ${response.statusCode}`)),
        );
      },
    );
    request.once('timeout', () => request.destroy(new Error('Backend health check timed out')));
    request.once('error', reject);
  });
}

async function waitForBackend(port) {
  const deadline = Date.now() + BACKEND_START_TIMEOUT_MS;
  let lastError;
  while (Date.now() < deadline) {
    if (!backendProcess) throw new Error('Backend exited before it became ready');
    try {
      await healthCheck(port);
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`Backend did not become ready: ${lastError?.message ?? 'unknown error'}`);
}

function isExternalUrl(url) {
  return url.startsWith('https://') || url.startsWith('http://');
}

async function createMainWindow(port) {
  const apiBaseUrl = `http://${BACKEND_HOST}:${port}/api`;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 640,
    show: false,
    backgroundColor: '#f5f0e8',
    title: 'Literature Viewer',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: [`--lv-api-base=${apiBaseUrl}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const currentUrl = mainWindow?.webContents.getURL();
    if (url === currentUrl) return;
    event.preventDefault();
    if (isExternalUrl(url)) void shell.openExternal(url);
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.once('closed', () => {
    mainWindow = undefined;
  });

  if (app.isPackaged) {
    await mainWindow.loadFile(path.join(__dirname, '..', 'frontend', 'dist', 'index.html'));
  } else {
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL ?? 'http://127.0.0.1:5173');
    if (process.env.LV_OPEN_DEVTOOLS === '1') mainWindow.webContents.openDevTools();
  }
}

if (hasSingleInstanceLock) {
  app.whenReady().then(async () => {
    try {
      const port = await findFreePort();
      startBackend(port);
      await waitForBackend(port);
      await createMainWindow(port);
    } catch (error) {
      stopBackend();
      dialog.showErrorBox('Literature Viewer could not start', error.stack ?? String(error));
      app.quit();
    }
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  stopBackend();
});

app.on('window-all-closed', () => app.quit());
