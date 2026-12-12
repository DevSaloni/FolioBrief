import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const frontendDir = path.join(rootDir, 'frontend');

function parseCliArgs(argv) {
  let port;
  let host;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      port = argv[++i];
    } else if (arg.startsWith('--port=')) {
      port = arg.slice('--port='.length);
    } else if ((arg === '--host' || arg === '-H') && argv[i + 1]) {
      host = argv[++i];
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    }
  }
  return { port, host };
}

const cli = parseCliArgs(process.argv.slice(2));
const frontendPort = cli.port || process.env.PORT || '3000';
const frontendHost = cli.host || process.env.HOST || '0.0.0.0';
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

async function waitForBackend(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (shuttingDown) return;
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
const children = new Set();

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  if (children.size === 0) {
    process.exit(exitCode);
  }

  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }

  const checkDone = setInterval(() => {
    if (children.size === 0) {
      clearInterval(checkDone);
      process.exit(exitCode);
    }
  }, 50);
  checkDone.unref();

  setTimeout(() => {
    clearInterval(checkDone);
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

async function warmFrontendRoot(url) {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    if (shuttingDown) return;
    try {
      const res = await fetch(url);
      if (res.status < 500) {
        return;
      }
    } catch {
      // Next.js still binding port
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}

function spawnFrontend(nextBin, allowCacheReset = true) {
  const startedAt = Date.now();
  const frontend = spawn(nextBin, ['dev', '-p', frontendPort, '-H', frontendHost], {
    cwd: frontendDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: frontendPort,
      BACKEND_INTERNAL_URL: backendInternalUrl,
      NODE_ENV: 'development',
    },
  });
  children.add(frontend);

  frontend.on('exit', (code) => {
    children.delete(frontend);
    if (shuttingDown) return;

    // If Next.js/Turbopack crashed right after startup (e.g. from stale lock or
    // corrupted .next/dev cache), wipe .next/dev once and retry cleanly.
    const ranLessThanMs = Date.now() - startedAt;
    if (allowCacheReset && code !== 0 && ranLessThanMs < 10000) {
      console.warn(
        `[dev] Next.js exited early with code ${code ?? 1}; resetting frontend/.next/dev cache and retrying once...`
      );
      fs.rmSync(path.join(frontendDir, '.next', 'dev'), { recursive: true, force: true });
      spawnFrontend(nextBin, false);
      return;
    }

    console.error(`[dev] Next.js frontend exited unexpectedly with code ${code ?? 1}`);
    shutdown(code ?? 1);
  });
}

async function main() {
  const tsxBin = resolveBin(backendDir, 'tsx');
  const nextBin = resolveBin(frontendDir, 'next');

  const backend = spawn(tsxBin, ['src/server.ts'], {
    cwd: backendDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      BACKEND_PORT: backendPort,
      FOLIOBRIEF_DATA_ROOT: rootDir,
      NODE_ENV: 'development',
    },
  });
  children.add(backend);

  backend.on('exit', (code) => {
    children.delete(backend);
    if (!shuttingDown) {
      console.error(`[dev] Express backend exited unexpectedly with code ${code ?? 1}`);
      shutdown(code ?? 1);
    }
  });

  // Start Next.js immediately in parallel with backend initialization to reduce
  // cold-start time, and pre-compile the landing route while backend starts.
  spawnFrontend(nextBin, true);
  await Promise.all([
    waitForBackend(backendInternalUrl),
    warmFrontendRoot(`http://127.0.0.1:${frontendPort}/`),
  ]);
}

main().catch((err) => {
  console.error('[dev] failed to start services:', err);
  shutdown(1);
});
