import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const sharedOptions = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  external: ['electron', 'ffmpeg-static'],
};

await Promise.all([
  build({
    ...sharedOptions,
    entryPoints: [path.join(rootDir, 'electron/main.ts')],
    outfile: path.join(rootDir, 'dist-electron/main.cjs'),
  }),
  build({
    ...sharedOptions,
    entryPoints: [path.join(rootDir, 'electron/preload.ts')],
    outfile: path.join(rootDir, 'dist-electron/preload.cjs'),
  }),
]);

fs.copyFileSync(
  path.join(rootDir, 'electron/splash.html'),
  path.join(rootDir, 'dist-electron/splash.html')
);

console.log('Electron main and preload built successfully.');
