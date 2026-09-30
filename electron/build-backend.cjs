'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const outputDir = path.join(root, 'backend-dist');
const workDir = path.join(root, '.electron-build', 'pyinstaller');
const environmentDir = path.join(
  root,
  '.electron-build',
  `venv-build-${process.platform}-${process.arch}`,
);

fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });
fs.mkdirSync(workDir, { recursive: true });

const command = process.platform === 'win32' ? 'uv.exe' : 'uv';
const args = [
  'run',
  '--project',
  path.join(root, 'backend'),
  '--no-dev',
  '--with',
  'pyinstaller',
  'pyinstaller',
  path.join(root, 'electron', 'backend.spec'),
  '--noconfirm',
  '--clean',
  '--distpath',
  outputDir,
  '--workpath',
  workDir,
];

const result = spawnSync(command, args, {
  cwd: root,
  env: { ...process.env, UV_PROJECT_ENVIRONMENT: environmentDir },
  stdio: 'inherit',
  windowsHide: true,
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);

