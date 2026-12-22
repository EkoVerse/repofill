// Builds the action (dist/) and the website (site/dist/).
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';

await build({ entryPoints: ['src/action/index.js'], outfile: 'dist/index.js', bundle: true, platform: 'node', target: 'node20', format: 'cjs', legalComments: 'inline', logLevel: 'warning' });
await mkdir('dist', { recursive: true });
await (await import('node:fs/promises')).writeFile('dist/package.json', '{ "type": "commonjs" }\n');
if (existsSync('src/site/app.js')) {
  await rm('site/dist', { recursive: true, force: true });
  await cp('site/public', 'site/dist', { recursive: true });
  await build({ entryPoints: { app: 'src/site/app.js', make: 'src/site/make.js' }, outdir: 'site/dist', bundle: true, minify: true, format: 'esm', target: 'es2022', logLevel: 'warning' });
}
console.log('Built.');
