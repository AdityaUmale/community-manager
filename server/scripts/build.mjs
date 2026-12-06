// Bundles each entry point with esbuild; dependencies stay external.
import { execSync } from 'node:child_process';
import { build } from 'esbuild';

// The commit the bundle was built from, sent with product events as `app_version`.
let version = 'unknown';
try {
  version = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
} catch {
  // Not a git checkout.
}

await build({
  entryPoints: ['src/entry/api.ts', 'src/entry/bot.ts', 'src/entry/worker.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  sourcemap: true,
  define: { 'process.env.APP_VERSION': JSON.stringify(version) },
  logLevel: 'info',
});
