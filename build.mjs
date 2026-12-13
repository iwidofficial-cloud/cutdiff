import { build } from 'esbuild';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { demos } from './web/examples.ts';
const read = (file) => readFile(file, 'utf8');
const job = await build({
  entryPoints: ['web/job.ts'],
  platform: 'browser',
  bundle: true,
  format: 'iife',
  target: 'es2022',
  minify: true,
  write: false,
  legalComments: 'inline',
});
const dwg = await build({
  entryPoints: ['web/dwg-worker.ts'],
  platform: 'browser',
  format: 'iife',
  bundle: true,
  target: 'es2022',
  minify: true,
  keepNames: true,
  write: false,
  legalComments: 'inline',
});
const pdf = await build({
  entryPoints: ['node_modules/pdfjs-dist/build/pdf.worker.mjs'],
  platform: 'browser',
  format: 'iife',
  bundle: true,
  target: 'es2022',
  minify: true,
  write: false,
  legalComments: 'inline',
  define: { 'import.meta.url': 'self.location.href' },
});
const result = await build({
  define: {
    JOB_CODE: JSON.stringify(job.outputFiles[0].text),
    DWG_CODE: JSON.stringify(dwg.outputFiles[0].text),
    PDF_CODE: JSON.stringify(pdf.outputFiles[0].text),
    SAMPLE_SHEET: JSON.stringify((await readFile('examples/CD-120.pdf')).toString('base64')),
    'import.meta.url': 'location.href',
  },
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
  ['three-mesh-bvh', 'node_modules/three-mesh-bvh/LICENSE'],
  ['@flatten-js/core', 'node_modules/@flatten-js/core/LICENSE'],
  ['@flatten-js/interval-tree', 'node_modules/@flatten-js/interval-tree/LICENSE'],
  ['tslib', 'node_modules/tslib/LICENSE.txt'],
  ['@node-projects/acad-ts', 'node_modules/@node-projects/acad-ts/LICENSE'],
  ['PDF.js / Copyright Mozilla Foundation', 'node_modules/pdfjs-dist/LICENSE'],
])
  notices.push(name + '\n\n' + (await read(path)).trim());
const reader = 'node_modules/occt-import-js/dist/';
const loader = (await read(reader + 'occt-import-js.js')).replaceAll('\r\n', '\n');
const wasm = (await readFile(reader + 'occt-import-js.wasm')).toString('base64');
const readerNotice = await read('CAD-READER.md');
const lgpl = (await read(reader + 'license.occt-import-js.txt')).replaceAll('\r\n', '\n');
notices.push(readerNotice, lgpl);
const license = notices.join('\n\n— — —\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const css =
  (await read('web/style.css')) +
  '\n' +
  (await read('web/studio.css')) +
  '\n' +
  (await read('web/recover.css')) +
  '\n' +
  (await read('web/workbench.css')) +
  '\n' +
  (await read('web/edit.css'));
const studio = (await read('web/studio.html')) + (await read('web/recover.html'));
const html = (await read('web/index.html'))
  .replace('<!--STUDIO-->', () => studio)
  .replace('/*CSS*/', () => css)
  .replace('<!--NOTICES-->', () => license)
  .replace('/*APP*/', () => result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
await mkdir('dist/examples', { recursive: true });
// Keep the LGPL reader independently replaceable. Only CAD jobs run its code.
const worker = loader + '\nconst wasm64="' + wasm + '";\n' + job.outputFiles[0].text;
const bridge = (await read('web/reader.html')).replace('/*WORKER*/', () =>
  JSON.stringify(worker).replace(/<\/script/gi, '<\\/script'),
);
await writeFile('dist/cad-reader.html', bridge);
await writeFile('dist/LGPL-2.1.txt', lgpl);
await writeFile('dist/index.html', html);
for (const d of demos)
  for (let i = 0; i < 2; i++)
    await writeFile('dist/examples/' + d.code + (i ? '-B' : '-A') + '.dxf', d.files[i]);
for (const file of [
  'CD-120.pdf',
  'CD-120-scan.pdf',
  'CD-120.jpg',
  'CD-120.dwg',
  'CD-090.dwg',
  'CD-144.pdf',
  'CD-144-tilt.jpg',
])
  await copyFile('examples/' + file, 'dist/examples/' + file);
console.log('Built offline app (' + Buffer.byteLength(html) + ' bytes) and drawing examples.');
