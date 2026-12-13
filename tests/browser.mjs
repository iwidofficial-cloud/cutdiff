import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { circle, poly, file } from '../web/examples.ts';

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CUTDIFF_CHROMIUM || undefined,
  args: ['--enable-unsafe-swiftshader'],
});
const errors = [],
  requests = [];
await mkdir('test-output', { recursive: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 920 },
    locale: 'ko-KR',
    offline: true,
    hasTouch: true,
  });
  const $ = (selector) => page.locator(selector);
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url());
  });
  await page.goto(pathToFileURL('dist/index.html').href);
  await $('#viewport3 canvas').waitFor();
  await $('#go2').click();
  assert.equal(await $('#count').textContent(), '5');
  assert.match(await $('#summary').innerText(), /162,832/);
  await page.screenshot({ path: 'test-output/desktop.png' });
  await $('.row').nth(1).click();
  assert.match(await $('#impact').innerText(), /0원/);
  await $('#showall').click();
  await $('#swap').click();
  assert.match(await $('.total strong').innerText(), /−₩162,832/);
  await $('#swap').click();
  await $('#more').click();
  assert.match(await $('#scale').innerText(), /125%/);
  await $('#fit').click();
  await $('#demo').selectOption('1');
  assert.equal(await $('#count').innerText(), '2');
  await $('#demo').selectOption('2');
  await $('[data-mode=sheet]').click();
  assert.equal(await $('#stage use').count(), 202);
  // Verify the actual render of vertical strips as well as the planner.
  const fits = await $('#stage').evaluate((stage) =>
    [...stage.querySelectorAll('use')].every((node) => {
      const stock = node.parentElement.querySelector('rect').getBoundingClientRect();
      const b = node.getBoundingClientRect();
      return (
        b.left >= stock.left - 0.1 &&
        b.right <= stock.right + 0.1 &&
        b.top >= stock.top - 0.1 &&
        b.bottom <= stock.bottom + 0.1
      );
    }),
  );
  assert.ok(fits, 'Rendered part outside sheet');
  await $('#demo').selectOption('0');
  await $('#lang').click();
  assert.match(await $('#drawing2 h1').innerText(), /Revision review/);
  await $('#align').selectOption('center');
  await $('#tol').selectOption('0.05');
  await $('#align').selectOption('origin');
  await $('#tol').selectOption('0.01');
  for (const mode of ['split', 'solid', 'diff']) {
    await $('[data-mode=' + mode + ']').click();
    if (mode === 'solid') {
      const canvas = $('#stage canvas');
      await canvas.waitFor();
      const before = await canvas.screenshot();
      const box = await canvas.boundingBox();
      const x = box.x + box.width / 3,
        y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 70, y + 20, { steps: 6 });
      await page.mouse.up();
      assert.notDeepEqual(before, await canvas.screenshot());
      await $('#stage').press('ArrowLeft');
      await $('#fit').click();
    }
    await page.mouse.move(0, 0);
    await page.screenshot({ path: 'test-output/' + mode + '.png' });
  }
  await $('#lang').click();
  await $('input[name=quantity]').fill('0');
  assert.ok(await $('#export').isDisabled());
  assert.equal(await $('#paper').textContent(), '');
  await $('input[name=quantity]').fill('500');
  assert.match(await $('#summary').innerText(), /81,416/);
  await $('#basis').selectOption('net');
  assert.doesNotMatch(await $('#summary').innerText(), /81,416/);
  await $('#alloy').selectOption('2.7');
  assert.equal(await $('input[name=density]').inputValue(), '2.7');
  await $('#reset').click();
  assert.match(await $('#summary').innerText(), /162,832/);
  await $('#export').click();
  for (const type of ['JSON', 'CSV', 'PL-168-A.dxf']) {
    const event = page.waitForEvent('download');
    await $('#body .dl').filter({ hasText: type }).click();
    const data = await readFile(await (await event).path(), 'utf8');
    if (type === 'JSON') assert.equal(Math.round(JSON.parse(data).costDelta), 162832);
    else assert.ok(data.includes(type === 'CSV' ? 'Delta B-A' : 'ENTITIES'));
  }
  await $('#close').click();
  await page.pdf({
    path: 'test-output/report.pdf',
    preferCSSPageSize: true,
    printBackground: true,
  });
  const bytes = await readFile('test-output/report.pdf');
  assert.ok(bytes.length > 10000);
  assert.match(bytes.toString('latin1', 0, 8), /^%PDF/);
  const set = (i, raw, name = 'review.dxf') =>
    $('#file' + i).setInputFiles({ name, mimeType: 'image/vnd.dxf', buffer: Buffer.from(raw) });
  await set(0, file([0, 'LINE', 10, 0, 20, 0, 11, 1, 21, 1]));
  await $('#notice').filter({ hasText: '열린 윤곽선' }).waitFor();
  assert.ok(await $('#export').isDisabled());
  const e = poly([
    [0, 0],
    [60, 0],
    [60, 40],
    [0, 40],
  ]);
  const fixture = file(
    [...e, ...circle(30, 20, 6), 0, 'LINE', 8, 'CENTER', 10, 0, 20, 0, 11, 1, 21, 1],
    0,
  );
  await set(0, fixture, '=sample.dxf');
  await $('#body select').selectOption('mm');
  await $('#body input').first().check();
  await $('#body .cta').click();
  assert.ok(await $('#export').isDisabled(), 'Do not cost a sample against a local file');
  await set(1, file([...e, ...circle(30, 20, 7)]), 'plate.dxf');
  await $('#export:enabled').waitFor();
  assert.equal(await $('#count').textContent(), '1');
  assert.match(await $('.row').innerText(), /Ø12 → 14/);
  await $('select#demo').selectOption('0');
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const lang of ['ko', 'en']) {
      if ((await $('html').getAttribute('lang')) !== lang) await $('#lang').tap();
      for (const mode of ['sheet', 'split', 'diff']) {
        await $('[data-mode=' + mode + ']').tap();
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'Overflow ' + width,
        );
      }
    }
    if (width === 390 || width === 320) {
      await $('#lang').tap();
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: 'test-output/phone' + width + '.png' });
      await $('#more').tap();
      assert.match(await $('#scale').textContent(), /125%/);
      await $('#fit').tap();
    }
  }
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log(
    'Offline browser checks passed: imports, layers, 3D drag, alignment controls, sheet fit, report, exports, two languages and five widths.',
  );
} finally {
  await browser.close();
}
