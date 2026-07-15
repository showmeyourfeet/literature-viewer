import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const executable =
  process.env.LV_BACKEND_EXECUTABLE ??
  path.join(
    rootDirectory,
    'release-resources',
    'backend',
    process.platform === 'win32'
      ? 'literature-viewer-backend.exe'
      : 'literature-viewer-backend',
  );

assert.ok(fs.existsSync(executable), `Backend bundle does not exist: ${executable}`);

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

function samplePdf() {
  const stream = 'BT\n/F1 18 Tf\n72 720 Td\n(Hello Literature Viewer) Tj\nET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  pdf += `startxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

async function waitForHealth(baseUrl, child, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    assert.equal(child.exitCode, null, 'Backend exited before the health check passed');
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch {
      // The one-file executable needs a few seconds to unpack on its first start.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Timed out waiting for the packaged backend');
}

function stopChild(child) {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    child.kill('SIGTERM');
  }
}

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'literature-viewer-smoke-'));
const storageDirectory = path.join(temporaryDirectory, 'storage');
const archiveDirectory = path.join(temporaryDirectory, 'archives');
const repoDirectory = path.join(temporaryDirectory, 'repo');
fs.mkdirSync(repoDirectory, { recursive: true });
fs.writeFileSync(path.join(repoDirectory, 'notes.txt'), 'desktop repo context smoke test\n');

const port = await freePort();
const apiBase = `http://127.0.0.1:${port}/api`;
const child = spawn(executable, ['--host', '127.0.0.1', '--port', String(port)], {
  env: {
    ...process.env,
    LV_STORAGE_DIR: storageDirectory,
    LV_ARCHIVE_DIR: archiveDirectory,
    LV_ENV_FILE: path.join(temporaryDirectory, '.env'),
    LV_REPO_ROOTS: temporaryDirectory,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let logs = '';
child.stdout.on('data', (chunk) => {
  logs += chunk.toString();
});
child.stderr.on('data', (chunk) => {
  logs += chunk.toString();
});

try {
  await waitForHealth(apiBase, child);

  const modelResponse = await fetch(`${apiBase}/models/default`);
  assert.equal(modelResponse.status, 200);

  const repoResponse = await fetch(
    `${apiBase}/repo/tree?path=${encodeURIComponent(repoDirectory)}`,
  );
  assert.equal(repoResponse.status, 200);
  const repoTree = await repoResponse.json();
  assert.ok(repoTree.files.some((file) => file.path === 'notes.txt'));

  const uploadBody = new FormData();
  uploadBody.append('file', new Blob([samplePdf()], { type: 'application/pdf' }), 'smoke.pdf');
  const uploadResponse = await fetch(`${apiBase}/documents/upload`, {
    method: 'POST',
    body: uploadBody,
  });
  const uploadText = await uploadResponse.text();
  assert.equal(uploadResponse.status, 200, uploadText);
  const document = JSON.parse(uploadText);
  assert.equal(document.name, 'smoke.pdf');
  assert.equal(document.pages, 1);

  const listResponse = await fetch(`${apiBase}/documents`);
  const documents = await listResponse.json();
  assert.ok(documents.some((item) => item.id === document.id));

  const textResponse = await fetch(`${apiBase}/documents/${document.id}/pages/1/text`);
  assert.equal(textResponse.status, 200);
  const page = await textResponse.json();
  assert.match(page.text, /Hello Literature Viewer/);

  const rangeResponse = await fetch(`${apiBase}/documents/${document.id}/file`, {
    headers: { Range: 'bytes=0-7' },
  });
  assert.equal(rangeResponse.status, 206);
  assert.match(rangeResponse.headers.get('content-range') ?? '', /^bytes 0-7\//);

  const deleteResponse = await fetch(`${apiBase}/documents/${document.id}`, {
    method: 'DELETE',
  });
  assert.equal(deleteResponse.status, 200);

  console.log('Packaged backend smoke test passed');
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  stopChild(child);
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
}
