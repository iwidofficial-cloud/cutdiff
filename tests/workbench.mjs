import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
const app = process.env.CUTDIFF_APP || 'dist/index.html';
const b = await chromium.launch({
  headless: true,
  executablePath: process.env.CUTDIFF_CHROMIUM || undefined,
  args: ['--enable-unsafe-swiftshader'],
});
try {
  await mkdir('test-output', { recursive: true });
  const p = await b.newPage({
    locale: 'ko-KR',
    viewport: { width: 1440, height: 960 },
    offline: true,
    hasTouch: true,
  });
  const errors = [],
    network = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => {
    if (m.type() === 'error' || /INVALID_OPERATION|CONTEXT_LOST/.test(m.text()))
      errors.push(m.text().slice(0, 200));
  });
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) network.push(r.url());
  });
  p.setDefaultTimeout(23000);
  const q = (s) => p.locator(s),
    click = (s) => q(s).click(),
    select = (s, v) => q(s).selectOption(v),
    value = (s) => q(s).inputValue(),
    text = (s) => q(s).innerText();
  const shot = (name) => p.screenshot({ path: 'test-output/' + name + '.png' });
  async function download(node, filename) {
    const [d] = await Promise.all([p.waitForEvent('download'), node.click()]);
    assert.equal(d.suggestedFilename(), filename);
    const path = 'test-output/' + filename;
    await d.saveAs(path);
    return readFile(path);
  }
  await p.goto(pathToFileURL(app).href);
  await q('#viewport3 canvas').waitFor();
  await q('#draftContent svg').waitFor();
  assert.match(await text('#drawingName'), /PG-140-A/);
  assert.equal(await text('#drawingRevision'), 'A');
  await click('[data-revision="1"]');
  assert.match(await text('#drawingName'), /PG-140-B/);
  assert.equal(await text('#drawingRevision'), 'B');
  assert.equal(await text('#viewport3 .tile3 b'), 'B');
  assert.equal(await q('#draftContent [data-body]').count(), 44);
  await click('[data-revision="0"]');
  await select('#draftPlan', 'front');
  assert.match(await text('#draftContent'), /FRONT/);
  await select('#draftPlan', 'right');
  assert.match(await text('#draftContent'), /RIGHT/);
  await click('#ghostEdges');
  assert.ok(await q('#draftContent [stroke-dasharray="3 3"]').count());
  await click('#ghostEdges');
  await select('#draftPlan', 'top');
  await click('#planPlus');
  assert.equal(await text('#planHome'), '130%');
  await q('#draftSurface').press('Home');
  assert.equal(await text('#planHome'), '100%');
  const spot = await q('#draftContent').evaluate((el) => {
    for (const path of el.querySelectorAll('g[data-body] path')) {
      const pt = path
        .getPointAtLength(path.getTotalLength() * 0.43)
        .matrixTransform(path.getScreenCTM());
      const x = Math.floor(pt.x),
        y = Math.floor(pt.y),
        body = document.elementFromPoint(x, y)?.closest('[data-body]');
      if (body) return [x, y, body.dataset.body];
    }
  });
  assert.ok(spot, 'pickable visible edge');
  await p.mouse.click(spot[0], spot[1]);
  assert.equal(await value('#body3'), spot[2]);
  await select('#body3', '5');
  assert.ok(await q('#draftContent [data-body="5"] [stroke="#ed6521"]').count());
  await click('#solo3');
  assert.match(await text('#drawingName'), /Sun/);
  assert.equal(await q('#draftContent [data-body]').count(), 1);
  await click('#solo3');
  await select('#body3', '-1');
  await p.evaluate(() => window.scrollTo(0, 0));
  await click('#mechanism');
  assert.equal(await q('#mechanism').getAttribute('aria-pressed'), 'true');
  const image = () => q('#viewport3 canvas').evaluate((c) => c.toDataURL('image/jpeg', 0.5));
  const moving = await image();
  await p.waitForTimeout(420);
  assert.notEqual(moving === (await image()), true);
  await click('#mechanism');
  assert.equal(await q('#mechanism').getAttribute('aria-pressed'), 'false');
  await click('#extent3');
  assert.ok((await q('#viewport3 .extentGraphic text').count()) >= 2);
  await click('#extent3');
  await select('#section3', '2');
  assert.equal(await value('#draftPlan'), 'section');
  const cut = await text('#draftContent');
  assert.match(cut, /SECTION/);
  await q('#plane3').evaluate((e) => {
    e.value = '640';
    e.dispatchEvent(new Event('input'));
  });
  assert.notEqual(await text('#draftContent'), cut);
  assert.ok(await q('#draftContent [fill="url(#hatch)"]').count());
  await shot('section-drawing');
  await select('#section3', 'off');
  assert.equal(await value('#draftPlan'), 'top');
  await click('#skin3');
  assert.ok(await q('body.light3').count());
  await click('#skin3');
  await click('#wide3');
  await q('#frame3.wide').waitFor();
  await p.keyboard.press('Escape');
  await select('#spec3', '0');
  await p.evaluate(() => scrollTo(0, 0));
  await p.waitForTimeout(300);
  await shot('flange-drawing');
  const svg = (await download(q('#vectorSave'), 'CutDiff-A-sheet.svg')).toString();
  for (const marker of ['TOP', 'FRONT', 'RIGHT', '110 × 110 × 29', 'FH-110-A'])
    assert.ok(svg.includes(marker), marker);
  assert.equal(
    await p.evaluate(
      (s) =>
        new DOMParser()
          .parseFromString(s, 'image/svg+xml')
          .querySelectorAll('parsererror,script,foreignObject').length,
      svg,
    ),
    0,
  );
  await click('#extent3');
  await click('#export');
  const dl = (key, name) => download(q('#body .dl').filter({ hasText: key }).first(), name);
  const png = await dl('도면 + 3D', 'CutDiff-A-review.png');
  assert.ok(png.length > 30000);
  assert.equal(png.readUInt32BE(16), 2400);
  assert.equal(png.readUInt32BE(20), 1230);
  await p.keyboard.press('Escape');
  await click('#extent3');
  await click('[data-layout=wipe]');
  assert.equal(await q('#draftBoard').isVisible(), false);
  await q('.curtain3:visible').press('ArrowRight');
  const split = q('#viewport3 .curtain3');
  assert.equal(await split.getAttribute('aria-valuenow'), '52');
  const area = await q('#viewport3').boundingBox();
  await p.mouse.move(area.x + area.width * 0.52, area.y + area.height * 0.5);
  await p.mouse.down();
  await p.mouse.move(area.x + area.width * 0.66, area.y + area.height * 0.5, { steps: 3 });
  await p.mouse.up();
  assert.equal(await split.getAttribute('aria-valuenow'), '66');
  await shot('wipe');
  await click('#compute3');
  await q('#bandBars .bandBar').first().waitFor({ timeout: 60000 });
  assert.equal(await q('#bandBars .bandBar').count(), 2);
  assert.match(await text('#bandBars'), /P95/);
  const bars = await text('#bandBars');
  await q('#band3').fill('200');
  await q('#band3').press('Tab');
  assert.notEqual(await text('#bandBars'), bars);
  assert.match(await text('#bandBars'), /100%/);
  await click('#export');
  const stats = JSON.parse(await dl('JSON', 'CutDiff-3D.json'));
  assert.equal(stats.version, '1.2.0');
  assert.equal(stats.deviation[0].distribution.exceeded, 0);
  assert.equal(stats.deviation[0].distribution.thresholdMm, 200);
  await p.keyboard.press('Escape');
  await click('#tryRestore');
  await q('#commitRestore:enabled').waitFor();
  await click('#boreTools summary');
  const field = (key, v) => q('#bore' + key).fill(String(v));
  await field('X', 30);
  await field('Y', 30);
  await field('Diameter', 4);
  await click('#boreSet');
  assert.match(await text('#restoreError'), /적용하지/);
  assert.match(await text('#cutCount'), /7 \/ 7/);
  await field('X', 37);
  await field('Y', 14);
  await click('#boreSet');
  assert.equal(await text('#restoreError'), '');
  assert.match(await text('#cutCount'), /8 \/ 8/);
  await click('#boreUndo');
  assert.match(await text('#cutCount'), /7 \/ 7/);
  await select('#boreIndex', '0');
  assert.equal(await value('#boreDiameter'), '36');
  await field('Diameter', 34);
  await click('#boreSet');
  assert.equal(await text('#restoreError'), '');
  await click('#pocketTools summary');
  await q('#pocketDepth').fill('3');
  await click('#usePocket');
  await click('#commitRestore');
  await q('#export:enabled').waitFor();
  await select('#draftPlan', 'source');
  await q('#draftContent canvas').waitFor();
  assert.ok(await q('#draftContent canvas').evaluate((el) => el.width > 300 && el.height > 300));
  await shot('source-review');
  await select('#draftPlan', 'top');
  assert.match(await text('#draftContent'), /H7/);
  const plate = await download(q('#vectorSave'), 'CutDiff-A-sheet.svg');
  assert.match(plate.toString(), /Ø34/);
  await click('#export');
  const csv = await dl('구멍 좌표 CSV', 'CutDiff-A-openings.csv');
  assert.match(csv.toString(), /H1,60,36,34,34,34,3,POCKET/);
  const model = JSON.parse(await dl('JSON', 'CutDiff-3D.json')).models[0];
  assert.equal(model.reconstruction.correctedCircles, 1);
  assert.equal(model.openingsFromLowerLeftMm.length, 7);
  await p.keyboard.press('Escape');
  await select('#spec3', '3');
  for (const width of [1440, 1200, 1024, 768, 390, 320]) {
    await p.setViewportSize({ width, height: width <= 390 ? 920 : 960 });
    for (const lang of ['ko', 'en']) {
      if ((await q('html').getAttribute('lang')) !== lang) await q('#lang').tap();
      await p.evaluate(() => window.scrollTo(0, 0));
      const size = await p.evaluate(() => {
        const box = (id) => document.getElementById(id).getBoundingClientRect();
        const a = box('draftBoard'),
          b = box('viewport3'),
          c = box('viewShell');
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          stacked: a.bottom <= b.top + 1,
          apart: a.right <= b.left + 1,
          inside:
            a.right <= c.right + 1 &&
            b.right <= c.right + 1 &&
            a.width >= 260 &&
            a.height >= 200 &&
            b.height >= 200,
        };
      });
      assert.ok(
        size.overflow <= 1 && size.inside && (size.stacked || size.apart),
        JSON.stringify({ width, lang, size }),
      );
      if (width === 390 && lang === 'ko') {
        assert.ok(size.stacked);
        await shot('draft-phone');
      }
      if (width === 1440) assert.ok(size.apart);
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(network, []);
  console.log(
    'Offline drawing and 3D review passed · linked A/B and picking, gears, isolation, dimensions, section, wipe, threshold, PDF source, circle corrections, SVG/PNG/CSV/JSON and 6 widths in KO/EN.',
  );
} finally {
  await b.close();
}
