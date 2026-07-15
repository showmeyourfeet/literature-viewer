import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(rootDirectory, 'release-resources', 'backend');
const workDirectory = path.join(rootDirectory, 'build', 'pyinstaller');
const specDirectory = path.join(rootDirectory, 'build', 'pyinstaller-spec');

fs.rmSync(outputDirectory, { recursive: true, force: true });
fs.rmSync(workDirectory, { recursive: true, force: true });
fs.rmSync(specDirectory, { recursive: true, force: true });
fs.mkdirSync(outputDirectory, { recursive: true });
fs.mkdirSync(workDirectory, { recursive: true });
fs.mkdirSync(specDirectory, { recursive: true });

const args = [
  'run',
  '--project',
  path.join(rootDirectory, 'backend'),
  '--with',
  'pyinstaller',
  'pyinstaller',
  '--noconfirm',
  '--clean',
  '--onefile',
  '--name',
  'literature-viewer-backend',
  '--paths',
  path.join(rootDirectory, 'backend'),
  '--distpath',
  outputDirectory,
  '--workpath',
  workDirectory,
  '--specpath',
  specDirectory,
  '--collect-all',
  'pymupdf',
  '--collect-submodules',
  'uvicorn',
  '--hidden-import',
  'uvicorn.logging',
  '--hidden-import',
  'uvicorn.loops.auto',
  '--hidden-import',
  'uvicorn.protocols.http.auto',
  '--hidden-import',
  'uvicorn.protocols.websockets.auto',
  '--hidden-import',
  'uvicorn.lifespan.on',
  path.join(rootDirectory, 'backend', 'desktop_entry.py'),
];

const result = spawnSync(process.env.UV_EXECUTABLE ?? 'uv', args, {
  cwd: rootDirectory,
  env: process.env,
  stdio: 'inherit',
  shell: false,
});

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

const executableName =
  process.platform === 'win32' ? 'literature-viewer-backend.exe' : 'literature-viewer-backend';
const executablePath = path.join(outputDirectory, executableName);
if (!fs.existsSync(executablePath)) {
  throw new Error(`PyInstaller did not produce ${executablePath}`);
}

console.log(`Packaged backend: ${executablePath}`);
