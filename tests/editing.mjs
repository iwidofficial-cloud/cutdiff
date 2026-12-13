import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const app = process.env.CUTDIFF_APP || 'dist/index.html';
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CUTDIFF_CHROMIUM || undefined,
  args: ['--enable-unsafe-swiftshader'],
});
try {
  await mkdir('test-output', { recursive: true });
  const p = await browser.newPage({
    locale: 'ko-KR',
    offline: true,
    hasTouch: true,
    viewport: { width: 1440, height: 960 },
  });
  const faults = [];
  p.on('pageerror', (e) => faults.push(e.message));
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) faults.push(r.url());
  });
  p.on('console', (m) => {
    if (m.type() === 'error' || /CONTEXT_LOST|INVALID_OPERATION/.test(m.text()))
      faults.push(m.text().slice(0, 160));
  });
  p.setDefaultTimeout(25000);
  const q = (s) => p.locator(s),
    text = (s) => q(s).innerText(),
    click = (s) => q(s).click(),
    value = (s) => q(s).inputValue(),
    select = (s, v) => q(s).selectOption(v);
  const shot = (n) => p.screenshot({ path: 'test-output/' + n + '.png' });
  const expect = async (s, v) =>
    p.waitForFunction(([s, v]) => document.querySelector(s)?.textContent.includes(v), [s, v]);
  const key = (k) => p.keyboard.press(k);
  const dim = (i) => '#draftContent [data-dimension="' + i + '"] text';
  const scene = () => q('#viewport3 canvas').evaluate((c) => c.toDataURL('image/jpeg', 0.45));
  async function edit(s, n, check) {
    await q(s).fill(String(n));
    await expect('#viewport3 .tile3', check);
    await key('Enter');
  }
  async function load(name) {
    await q('#inputA').setInputFiles(join(dirname(app), 'examples', name));
    await q('#commitRestore:enabled').waitFor();
  }
  const commit = async () => {
    await click('#commitRestore');
    await q('#export:enabled').waitFor();
  };
  await p.goto(pathToFileURL(app).href);
  await q('#viewport3 canvas').waitFor();
  await select('#spec3', '0');
  const original = await scene();
  await click(dim('horizontal'));
  assert.equal(await p.evaluate(() => document.activeElement.id), 'dimX');
  await p.keyboard.type('145');
  await expect('#viewport3 .tile3', '145 × 110 × 29');
  assert.ok(original !== (await scene()), '3D changes before blur');
  assert.ok(await text('#numbers3').then((t) => t.includes('145')));
  await key('Escape');
  await expect('#viewport3 .tile3', '110 × 110 × 29');
  await select('#draftPlan', 'right');
  await click(dim('vertical'));
  assert.equal(await p.evaluate(() => document.activeElement.id), 'dimZ');
  await edit('#dimZ', 35, '110 × 110 × 35');
  await click('[data-revision="1"]');
  assert.equal(await value('#dimZ'), '29');
  await click('#linkDims');
  await edit('#dimY', 165, '165 × 165 × 43.5');
  await click('#linkDims');
  await click('#undoDim');
  assert.equal(await value('#dimY'), '110');
  await click('[data-revision="0"]');
  assert.equal(await value('#dimZ'), '35');
  await click('#undoDim');
  assert.equal(await value('#dimZ'), '29');
  await click('#redoDim');
  assert.equal(await value('#dimZ'), '35');
  await select('#draftPlan', 'top');
  await load('CD-144.pdf');
  assert.equal(await value('#pathMode'), 'vector');
  assert.equal(await text('#solidSize'), '144 × 84 × 6.5 mm');
  assert.match(await text('#cutCount'), /7 \/ 7/);
  await q('#sheetNo').fill('2');
  await key('Enter');
  await q('#commitRestore:enabled').waitFor();
  await expect('#traceResult', '8°');
  assert.equal(await text('#solidSize'), '144 × 84 × 6.5 mm');
  await q('#sheetNo').fill('1');
  await key('Enter');
  await q('#commitRestore:enabled').waitFor();
  await commit();
  await click(dim('horizontal'));
  await edit('#dimX', 166, '166 × 84 × 6.5');
  await click('#draftContent [data-opening="0"] text');
  assert.equal(await value('#activeCut'), '0');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'dimD');
  assert.ok(Math.abs(+(await value('#dimX')) - 72) < 0.03);
  await q('#dimD').fill('47');
  await expect('#liveResult', '3D 반영');
  await key('Enter');
  await q('#dimT').fill('4');
  await expect('#liveResult', '3D 반영');
  await key('Enter');
  await click('#draftContent [data-opening="0"] text');
  await shot('live-ko');
  await key('Enter');
  await q('#dimT').fill('10');
  await q('#dimT[aria-invalid=true]').waitFor();
  await key('Enter');
  assert.equal(await value('#dimT'), '4');
  await q('#dimX').fill('15');
  await q('#dimX[aria-invalid=true]').waitFor();
  await key('Escape');
  assert.ok(Math.abs(+(await value('#dimX')) - 72) < 0.03);
  await click('#undoDim');
  assert.equal(await value('#dimT'), '0');
  await click('#redoDim');
  assert.equal(await value('#dimT'), '4');
  await click('#export');
  const download = async (key) => {
    const [d] = await Promise.all([
      p.waitForEvent('download'),
      q('#body .dl').filter({ hasText: key }).first().click(),
    ]);
    return readFile(await d.path());
  };
  const report = JSON.parse(await download('JSON'));
  const model = report.models[0];
  assert.deepEqual(model.currentPlate, { thicknessMm: 6.5, throughCuts: 6, pockets: 1 });
  assert.equal(model.openingsFromLowerLeftMm[0].diameter, 47);
  assert.equal(model.openingsFromLowerLeftMm[0].depth, 4);
  assert.equal(model.sourceDimensionsMm[0], 144);
  assert.match((await download('좌표 CSV')).toString(), /,47,47,47,4,POCKET/);
  assert.match((await download('도면 SVG')).toString(), /Ø47/);
  assert.equal((await download('A · STL')).length, 84 + 50 * model.count);
  await key('Escape');
  await click('#reset3');
  assert.equal(await value('#dimT'), '0');
  await p.evaluate(() => scrollTo(0, 0));
  await select('#activeCut', '-1');
  assert.equal(await value('#dimX'), '144');
  await load('CD-144-tilt.jpg');
  await expect('#traceResult', '8°');
  await q('#sheetWidth').fill('144');
  await q('#sheetDepth').fill('6.5');
  assert.equal(await text('#solidSize'), '144 × 84 × 6.5 mm');
  await shot('tilt-ko');
  await q('#preciseScan').uncheck();
  assert.equal(await value('#sheetWidth'), '144');
  assert.equal(await value('#sheetDepth'), '6.5');
  assert.ok(parseFloat((await text('#solidSize')).split('×')[1]) > 95);
  await q('#preciseScan').check();
  await q('#sheetWidth').fill('144');
  await q('#sheetDepth').fill('6.5');
  await commit();
  await select('#draftPlan', 'source');
  await q('#draftContent canvas').waitFor();
  await select('#draftPlan', 'top');
  for (const width of [1440, 1200, 1024, 768, 390, 320]) {
    await p.setViewportSize({ width, height: width > 700 ? 960 : 900 });
    for (const lang of ['ko', 'en']) {
      if ((await q('html').getAttribute('lang')) !== lang) await click('#lang');
      await p.evaluate(() => scrollTo(0, 0));
      await select('#activeCut', '0');
      assert.ok(
        await p.evaluate(() => {
          const box = document.querySelector('#draftBoard').getBoundingClientRect();
          return (
            document.documentElement.scrollWidth <= innerWidth + 1 &&
            [...document.querySelectorAll('#liveDims input')]
              .filter((f) => f.offsetWidth)
              .every((f) => f.getBoundingClientRect().right <= box.right + 1)
          );
        }),
        lang + '/' + width,
      );
      await select('#activeCut', '-1');
      await q(dim('horizontal')).tap();
      assert.ok(await q('#dimX.onPaper').count());
      await key('Escape');
    }
  }
  assert.deepEqual(faults, []);
  console.log(
    'Live dimensions passed · pre-blur rendering, revisions, linked scaling, undo, plate rebuilds, validation, PDF segments, rotated JPG, source, exports and 6 widths in KO/EN.',
  );
} finally {
  await browser.close();
}
