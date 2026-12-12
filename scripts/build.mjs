import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const frontendDir = path.join(rootDir, 'frontend');
const rootDistDir = path.join(rootDir, 'dist');
const rootNextDir = path.join(rootDir, '.next');

function runStep(label, command, args, cwd, extraEnv = {}) {
  console.log(`[build] ${label}...`);
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...extraEnv,
    },
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? 1}`);
  }
}

function assertNonEmptyFile(filePath, description) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing expected build output (${description}): ${filePath}`);
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error(`Expected non-empty file (${description}): ${filePath}`);
  }
}

function copyDirExcludingDev(srcDir, destDir) {
  const devPrefix = path.join(srcDir, 'dev');
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    dereference: true,
    filter: (src) => src !== devPrefix && !src.startsWith(`${devPrefix}${path.sep}`),
  });
}

function main() {
  // Remove stale root or backend build outputs before building, without
  // touching frontend/.next directly so an active dev server stays intact.
  fs.rmSync(rootDistDir, { recursive: true, force: true });
  fs.rmSync(rootNextDir, { recursive: true, force: true });
  fs.rmSync(path.join(backendDir, 'dist'), { recursive: true, force: true });

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

  runStep('Building Express backend (TypeScript)', npmCmd, ['--prefix', 'backend', 'run', 'build'], rootDir);
  const backendEntry = path.join(backendDir, 'dist', 'server.js');
  assertNonEmptyFile(backendEntry, 'compiled backend server');

  runStep(
    'Building Next.js frontend (App Router)',
    npmCmd,
    ['--prefix', 'frontend', 'run', 'build'],
    rootDir,
    { NODE_ENV: 'production' }
  );
  const frontendBuildId = path.join(frontendDir, '.next', 'BUILD_ID');
  assertNonEmptyFile(frontendBuildId, 'Next.js BUILD_ID');

  // Stage unified build outputs at the repository root so deployment artifact
  // collectors targeting either ./dist or ./.next receive valid, non-empty output.
  fs.mkdirSync(path.join(rootDistDir, 'frontend'), { recursive: true });
  fs.cpSync(path.join(backendDir, 'dist'), path.join(rootDistDir, 'backend'), {
    recursive: true,
    dereference: true,
  });
  copyDirExcludingDev(path.join(frontendDir, '.next'), path.join(rootDistDir, 'frontend', '.next'));

  const frontendPublicDir = path.join(frontendDir, 'public');
  if (fs.existsSync(frontendPublicDir)) {
    fs.cpSync(frontendPublicDir, path.join(rootDistDir, 'frontend', 'public'), {
      recursive: true,
      dereference: true,
    });
  }

  copyDirExcludingDev(path.join(frontendDir, '.next'), rootNextDir);

  assertNonEmptyFile(path.join(rootDistDir, 'backend', 'server.js'), 'staged backend server');
  assertNonEmptyFile(
    path.join(rootDistDir, 'frontend', '.next', 'BUILD_ID'),
    'staged frontend BUILD_ID'
  );
  assertNonEmptyFile(path.join(rootNextDir, 'BUILD_ID'), 'root .next BUILD_ID');

  console.log('[build] Verified build artifacts in backend/dist, frontend/.next, ./dist, and ./.next');
}

try {
  main();
} catch (err) {
  console.error('[build] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
}
