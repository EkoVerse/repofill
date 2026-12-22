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
if (existsSync('site/dist')) {
  // Add a short code to each file's address, so visitors never mix old and new files.
  const { createHash } = await import('node:crypto');
  const { readFile, writeFile } = await import('node:fs/promises');
  for (const page of ['index.html', 'make.html']) {
    let html = await readFile(`site/dist/${page}`, 'utf8');
    for (const file of ['style.css', 'app.js', 'make.js']) {
      const code = createHash('sha256').update(await readFile(`site/dist/${file}`)).digest('hex').slice(0, 8);
      html = html.replaceAll(`="${file}"`, `="${file}?v=${code}"`);
    }
    await writeFile(`site/dist/${page}`, html);
  }
}
console.log('Built.');
