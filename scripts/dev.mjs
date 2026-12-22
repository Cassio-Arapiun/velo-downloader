import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { context } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const sharedEsbuildOptions = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  external: ['electron', 'ffmpeg-static'],
};

const viteServer = await createServer({
  configFile: path.join(rootDir, 'vite.config.ts'),
});
await viteServer.listen();
const devUrl = viteServer.resolvedUrls?.local[0] ?? 'http://localhost:5173';
console.log(`[dev] Vite running at ${devUrl}`);

const [mainCtx, preloadCtx] = await Promise.all([
  context({
    ...sharedEsbuildOptions,
    entryPoints: [path.join(rootDir, 'electron/main.ts')],
    outfile: path.join(rootDir, 'dist-electron/main.cjs'),
  }),
  context({
    ...sharedEsbuildOptions,
    entryPoints: [path.join(rootDir, 'electron/preload.ts')],
    outfile: path.join(rootDir, 'dist-electron/preload.cjs'),
  }),
]);

await Promise.all([mainCtx.rebuild(), preloadCtx.rebuild()]);
fs.copyFileSync(
  path.join(rootDir, 'electron/splash.html'),
  path.join(rootDir, 'dist-electron/splash.html')
);
await Promise.all([mainCtx.watch(), preloadCtx.watch()]);

const require = createRequire(import.meta.url);
const electronBin = require('electron');

const electronProcess = spawn(electronBin, ['.'], {
  cwd: rootDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_DEV_SERVER_URL: devUrl,
  },
});

const cleanup = async () => {
  await Promise.all([mainCtx.dispose(), preloadCtx.dispose(), viteServer.close()]);
  if (!electronProcess.killed) {
    electronProcess.kill();
  }
  process.exit(0);
};

electronProcess.on('close', cleanup);
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
