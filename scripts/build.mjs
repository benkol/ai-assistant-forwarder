// Bundles main, worker, preload and UI into dist/.
// OAuth client ids come from environment variables (see README) and are
// written to dist/build-config.json, which is not committed.

import fs from 'node:fs';
import { build } from 'esbuild';

const watch = process.argv.includes('--watch');
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist/renderer', { recursive: true });

const common = { bundle: true, sourcemap: false, logLevel: 'warning', target: 'node22', platform: 'node' };
await Promise.all([
  build({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'dist/main.mjs', format: 'esm', packages: 'external', external: ['electron'] }),
  build({ ...common, entryPoints: ['src/main/whatsapp/worker.ts'], outfile: 'dist/worker.mjs', format: 'esm', packages: 'external' }),
  build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.cjs', format: 'cjs', external: ['electron'] }),
  build({
    entryPoints: ['src/renderer/main.tsx'], outfile: 'dist/renderer/app.js', bundle: true, format: 'iife',
    platform: 'browser', target: 'chrome130', minify: !watch, logLevel: 'warning', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
]);

for (const f of ['index.html', 'styles.css', 'icon.png']) fs.copyFileSync(`src/renderer/${f}`, `dist/renderer/${f}`);
fs.cpSync('src/renderer/images', 'dist/renderer/images', { recursive: true });

const env = process.env;
const config = {};
if (env.AAF_GOOGLE_CLIENT_ID) config.google = { clientId: env.AAF_GOOGLE_CLIENT_ID, clientSecret: env.AAF_GOOGLE_CLIENT_SECRET };
if (env.AAF_MICROSOFT_CLIENT_ID) config.microsoft = { clientId: env.AAF_MICROSOFT_CLIENT_ID };
// A local, untracked build-config.json overrides nothing; it is used when env vars are absent.
if (!Object.keys(config).length && fs.existsSync('build-config.json')) Object.assign(config, JSON.parse(fs.readFileSync('build-config.json', 'utf8')));
fs.writeFileSync('dist/build-config.json', JSON.stringify(config, null, 1));
if (!config.google && !config.microsoft) console.warn('Note: no OAuth client ids set; "Sign in with Google/Microsoft" will be unavailable in this build.');
console.log('Built dist/');
