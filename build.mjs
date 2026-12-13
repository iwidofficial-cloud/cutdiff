import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { demos } from './web/examples.ts';
const read = (file) => readFile(file, 'utf8');
const result = await build({
  entryPoints: ['web/app.ts'],
  platform: 'browser',
  bundle: true,
  format: 'iife',
  target: 'es2022',
  charset: 'utf8',
  minify: true,
  write: false,
  legalComments: 'inline',
});
const notices = [];
for (const [name, path] of [
  ['IWID CutDiff', 'LICENSE'],
  ['Three.js', 'node_modules/three/LICENSE'],
  ['@flatten-js/core', 'node_modules/@flatten-js/core/LICENSE'],
  ['@flatten-js/interval-tree', 'node_modules/@flatten-js/interval-tree/LICENSE'],
  ['tslib', 'node_modules/tslib/LICENSE.txt'],
])
  notices.push(name + '\n\n' + (await read(path)).trim());
const license = notices.join('\n\n— — —\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const css = await read('web/style.css');
const html = (await read('web/index.html'))
  .replace('/*CSS*/', () => css)
  .replace('<!--NOTICES-->', () => license)
  .replace('/*APP*/', () => result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
await mkdir('dist/examples', { recursive: true });
await writeFile('dist/index.html', html);
for (const d of demos)
  for (let i = 0; i < 2; i++)
    await writeFile('dist/examples/' + d.code + (i ? '-B' : '-A') + '.dxf', d.files[i]);
console.log('Built offline app (' + Buffer.byteLength(html) + ' bytes) and six sample files.');
