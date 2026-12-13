import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { measure, readDXF } from '../src/index.ts';
const app = process.env.CUTDIFF_APP || 'dist/index.html';
const example = (name) => join(dirname(app), 'examples', name);
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CUTDIFF_CHROMIUM || undefined,
  args: ['--enable-unsafe-swiftshader'],
});
try {
  await mkdir('test-output', { recursive: true });
  const p = await browser.newPage({
    offline: true,
    locale: 'ko-KR',
    viewport: { width: 1440, height: 960 },
    hasTouch: true,
  });
  const errors = [],
    network = [];
  p.setDefaultTimeout(16000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => {
    if (m.type() === 'error' || /CONTEXT_LOST|INVALID_OPERATION/.test(m.text()))
      errors.push(m.text().slice(0, 200));
  });
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) network.push(r.url());
  });
  await p.goto(pathToFileURL(app).href);
  const q = (s) => p.locator(s),
    click = (s) => q(s).click(),
    label = (s) => q(s).textContent(),
    fill = (s, v) => q(s).fill(String(v));
  const shot = (name) => p.screenshot({ path: 'test-output/' + name + '.png' });
  const ready = async () => {
    try {
      await q('#commitRestore:enabled').waitFor();
    } catch (e) {
      throw Error((await label('#restoreError')) + ' · ' + e.message.slice(0, 100));
    }
    assert.equal(await label('#restoreError'), '');
    assert.equal(await q('#mini3 canvas').isVisible(), true);
  };
  const load = async (name, input = '#inputA') => {
    await q(input).setInputFiles(example(name));
    await ready();
  };
  const close = async () => {
    await click('#cancelRestore');
    await q('#export:enabled').waitFor();
  };
  const download = async (button) => {
    const [d] = await Promise.all([p.waitForEvent('download'), button.click()]);
    const path = join('test-output', d.suggestedFilename());
    await d.saveAs(path);
    return readFile(path);
  };
  const pick = async (u, v) =>
    q('#tracePaper').evaluate(
      (canvas, [u, v]) => {
        const b = canvas.getBoundingClientRect(),
          s = Math.min(b.width / canvas.width, b.height / canvas.height);
        canvas.dispatchEvent(
          new MouseEvent('click', {
            clientX: b.left + b.width / 2 + (u - 0.5) * canvas.width * s,
            clientY: b.top + b.height / 2 + (v - 0.5) * canvas.height * s,
            bubbles: true,
          }),
        );
      },
      [u, v],
    );
  await q('#viewport3 canvas').waitFor();
  await shot('start-ko');
  const initial = await label('#a3');
  await click('#tryRestore');
  await ready();
  assert.equal(await label('#solidSize'), '120 × 72 × 8 mm');
  assert.match(await label('#cutCount'), /7 \/ 7/);
  assert.equal(await q('#pathMode').inputValue(), 'vector');
  await shot('restore-ko');
  const dxf = await download(q('#profileSave'));
  const plate = measure(readDXF(dxf.toString()));
  assert.equal(plate.contours.length, 8);
  assert.ok(Math.abs(plate.area - 6789.43375) < 2);
  await q('#cutChoices button').first().click();
  assert.match(await label('#cutCount'), /6 \/ 7/);
  await click('#toggleCuts');
  await click('#toggleCuts');
  await click('#pocketTools summary');
  await fill('#pocketDepth', 2.5);
  await click('#usePocket');
  assert.match(await label('#cutCount'), /막힌 홈 1/);
  assert.ok(await q('#profileSave').isDisabled());
  assert.match(await label('#solidStats'), /59,920/);
  await click('#through');
  await fill('#sheetNo', 2);
  await q('#sheetNo').press('Enter');
  await ready();
  assert.equal(await q('#shapeKind').inputValue(), 'turn');
  assert.equal(await label('#solidSize'), '120 × 48 × 48 mm');
  await shot('turn-ko');
  await close();
  assert.equal(await label('#a3'), initial);
  await click('#lang');
  await load('CD-120.pdf', '#restoreInput');
  await shot('restore-en');
  await click('#commitRestore');
  await q('#export:enabled').waitFor();
  assert.match(await label('#origin3'), /estimate/);
  await load('CD-120.dwg', '#inputB');
  assert.match(await label('#nativeNote'), /AC1032/);
  await fill('#sheetDepth', 8);
  await ready();
  assert.equal(await label('#solidSize'), '120 × 72 × 8 mm');
  await shot('dwg-en');
  await click('#commitRestore');
  await click('#export');
  const dl = (key) => download(q('#body .dl').filter({ hasText: key }).first());
  const report = JSON.parse((await dl('JSON')).toString());
  assert.equal(report.models[0].reconstruction.source, 'pdf-vector');
  assert.equal(report.models[0].reconstruction.depth, 'text');
  assert.equal(report.models[1].reconstruction.source, 'dwg');
  assert.equal(report.models[1].reconstruction.depth, 'manual');
  for (const m of report.models) {
    assert.equal(m.reconstruction.throughCuts, 7);
    assert.equal(m.badEdges, 0);
    assert.equal(m.invalid, 0);
    assert.ok(Math.abs(m.volume - 6789.43375 * 8) < 40);
  }
  assert.equal((await dl('A · GLB')).toString('ascii', 0, 4), 'glTF');
  assert.equal((await dl('A · STL')).length, 84 + 50 * report.models[0].count);
  await click('#close');
  await click('#lang');
  await load('CD-090.dwg');
  assert.equal(await label('#solidSize'), '90 × 54 × 32 mm');
  assert.match(await label('#solidStats'), /106,920/);
  await close();
  await load('CD-120-scan.pdf');
  assert.equal(await q('#pathMode').inputValue(), 'pixels');
  assert.match(await label('#cutCount'), /7 \/ 7/);
  await close();
  await load('CD-120.jpg');
  assert.match(await label('#widthBasis'), /실측/);
  await fill('#sheetWidth', 120);
  assert.ok(Math.abs(+(await q('#sheetDepth').inputValue()) - 8) < 0.08);
  await click('#calibrate');
  await pick(0.1625, 0.5);
  await pick(0.8375, 0.5);
  await fill('#refValue', 120);
  await click('#refUse');
  await ready();
  assert.ok(Math.abs(+(await q('#sheetWidth').inputValue()) - 120) < 1);
  await click('#cropPaper');
  await pick(0.12, 0.17);
  await pick(0.88, 0.78);
  await ready();
  assert.match(await label('#cutCount'), /7 \/ 7/);
  await click('#resetPaper');
  await click('#warpPaper');
  for (const [x, y] of [
    [0.02, 0.02],
    [0.98, 0.02],
    [0.98, 0.98],
    [0.02, 0.98],
  ])
    await pick(x, y);
  await fill('#refValue', 640 / 472);
  await click('#refUse');
  await ready();
  assert.match(await label('#cutCount'), /7 \/ 7/);
  await close();
  for (const ext of ['png', 'webp']) {
    const data = await p.evaluate((ext) => {
      const c = document.createElement('canvas');
      c.width = 950;
      c.height = 660;
      const ctx = c.getContext('2d'),
        g = ctx.createLinearGradient(0, 0, 950, 660);
      g.addColorStop(0, '#93928c');
      g.addColorStop(1, '#fff');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 950, 660);
      ctx.translate(475, 330);
      ctx.rotate(0.04);
      ctx.strokeStyle = '#12181c';
      ctx.lineWidth = 4;
      ctx.strokeRect(-302, -170, 604, 340);
      for (const x of [-180, 0, 180]) {
        ctx.beginPath();
        ctx.arc(x, 0, 50, 0, Math.PI * 2);
        ctx.stroke();
      }
      return c.toDataURL('image/' + ext, 0.88).split(',')[1];
    }, ext);
    await q('#inputA').setInputFiles({
      name: 'light.' + ext,
      mimeType: 'image/' + ext,
      buffer: Buffer.from(data, 'base64'),
    });
    await ready();
    assert.match(await label('#cutCount'), /3 \/ 3/);
    await close();
  }
  for (const ext of ['dwg', 'pdf', 'jpg']) {
    await q('#inputA').setInputFiles({
      name: 'broken.' + ext,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('invalid file'),
    });
    await p.waitForFunction(() =>
      document.getElementById('restoreError').textContent.includes('열 수 없습니다'),
    );
    assert.ok(await q('#commitRestore').isDisabled());
    await close();
    assert.equal(await label('#a3'), 'CD-120.pdf');
  }
  for (const locale of ['ko', 'en']) {
    if ((await q('html').getAttribute('lang')) !== locale) await click('#lang');
    await click('#tryRestore');
    await ready();
    for (const width of [1440, 1024, 768, 390, 320]) {
      await p.setViewportSize({ width, height: 900 });
      assert.ok(
        await q('#recover').evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
        'overflow ' + locale + width,
      );
      if (width === 390 && locale === 'ko') await shot('restore-phone');
    }
    await close();
  }
  await p.setViewportSize({ width: 1440, height: 960 });
  await click('#go2');
  for (const i of [0, 1]) await q('#file' + i).setInputFiles(example('CD-120.dwg'));
  await q('#bridge3:enabled').waitFor();
  await p.waitForFunction(() => document.getElementById('count').textContent === '0');
  for (const i of [0, 1]) assert.equal(await label('#name' + i), 'CD-120.dwg');
  assert.deepEqual(network, []);
  assert.deepEqual(errors, []);
  console.log(
    'Offline reconstruction passed · PDF paths, scanned PDF, JPG/PNG/WebP, calibration, crop, perspective, pockets, shaft, native DWG plate & faces, costs, mesh exports, malformed inputs, two languages and five widths.',
  );
} finally {
  await browser.close();
}
