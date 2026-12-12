import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const frontendDir = path.join(rootDir, 'frontend');

const frontendPort = process.env.PORT || '3000';
const requestedBackendPort = process.env.BACKEND_PORT || '4000';
const backendPort =
  requestedBackendPort === frontendPort
    ? frontendPort === '4001'
      ? '4002'
      : '4001'
    : requestedBackendPort;
const backendInternalUrl = `http://127.0.0.1:${backendPort}`;

function resolveBin(pkgDir, binName) {
  const localBin = path.join(pkgDir, 'node_modules', '.bin', binName);
  if (fs.existsSync(localBin)) return localBin;
  const rootBin = path.join(rootDir, 'node_modules', '.bin', binName);
  if (fs.existsSync(rootBin)) return rootBin;
  return binName;
}

function resolveBackendEntry() {
  const direct = path.join(backendDir, 'dist', 'server.js');
  if (fs.existsSync(direct)) return direct;
  const staged = path.join(rootDir, 'dist', 'backend', 'server.js');
  if (fs.existsSync(staged)) return staged;
  throw new Error('Compiled Express backend not found. Run `npm run build` first.');
}

function ensureFrontendBuild() {
  const directBuildId = path.join(frontendDir, '.next', 'BUILD_ID');
  if (fs.existsSync(directBuildId)) return;

  const candidates = [
    path.join(rootDir, 'dist', 'frontend', '.next'),
    path.join(rootDir, '.next'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'BUILD_ID'))) {
      fs.cpSync(candidate, path.join(frontendDir, '.next'), { recursive: true, dereference: true });
      return;
    }
  }
  throw new Error('Next.js production build not found. Run `npm run build` first.');
}

async function waitForBackend(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.status === 200 || res.status === 503) {
        return;
      }
    } catch {
      // Backend still starting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Express backend did not respond on ${url}/api/health within ${timeoutMs}ms`);
}

let shuttingDown = false;
const children = [];

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => {
    for (const child of children) {
      if (!child.killed) {
        child.kill('SIGKILL');
      }
    }
    process.exit(exitCode);
  }, 1500).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function main() {
  const nextBin = resolveBin(frontendDir, 'next');
  const backendEntry = resolveBackendEntry();
  ensureFrontendBuild();

  const backend = spawn(process.execPath, [backendEntry], {
    cwd: backendDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      BACKEND_PORT: backendPort,
      FOLIOBRIEF_DATA_ROOT: rootDir,
    },
  });
  children.push(backend);

  backend.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[start] Express backend exited unexpectedly with code ${code ?? 1}`);
      shutdown(code ?? 1);
    }
  });

  await waitForBackend(backendInternalUrl);

  const frontend = spawn(nextBin, ['start', '-p', frontendPort, '-H', '0.0.0.0'], {
    cwd: frontendDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: frontendPort,
      BACKEND_INTERNAL_URL: backendInternalUrl,
    },
  });
  children.push(frontend);

  frontend.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[start] Next.js frontend exited unexpectedly with code ${code ?? 1}`);
      shutdown(code ?? 1);
    }
  });
}

main().catch((err) => {
  console.error('[start] failed to start services:', err);
  shutdown(1);
});
