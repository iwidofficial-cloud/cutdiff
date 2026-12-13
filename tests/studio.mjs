import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { readDXF } from '../src/index.ts';
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CUTDIFF_CHROMIUM || undefined,
  args: ['--enable-unsafe-swiftshader'],
});
const errors = [],
  network = [];
try {
  await mkdir('test-output', { recursive: true });
  const p = await browser.newPage({
    offline: true,
    locale: 'ko-KR',
    viewport: { width: 1440, height: 960 },
    hasTouch: true,
  });
  p.setDefaultTimeout(12000);
  const q = (s) => p.locator(s),
    click = (s) => q(s).click(),
    select = (s, v) => q(s).selectOption(v),
    shot = (s) => p.screenshot({ path: 'test-output/' + s + '.png' });
  const load = async (s, f) => {
    await q(s).setInputFiles(f);
    await q('#export:enabled').waitFor();
    assert.equal(await q('#alert3').textContent(), '');
  };
  p.on('pageerror', (err) => errors.push(err.message));
  p.on('console', (msg) => {
    if (msg.type() === 'error' || /CONTEXT_LOST|INVALID_OPERATION/.test(msg.text()))
      errors.push(msg.text().slice(0, 200));
  });
  p.on('request', (req) => {
    if (/^https?:/.test(req.url())) network.push(req.url());
  });
  await p.goto(pathToFileURL(process.env.CUTDIFF_APP || 'dist/index.html').href);
  const canvas = q('#viewport3 canvas');
  await canvas.waitFor();
  const nonempty = async () =>
    assert.ok(
      await canvas.evaluate((c) => {
        const tmp = document.createElement('canvas');
        tmp.width = c.width;
        tmp.height = c.height;
        const ctx = tmp.getContext('2d');
        ctx.drawImage(c, 0, 0);
        const pixels = ctx.getImageData(0, 0, tmp.width, tmp.height).data;
        let n = 0;
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) n++;
        return n > pixels.length * 0.004;
      }),
      'Blank 3D canvas',
    );
  await nonempty();
  await shot('studio-ko');
  await click('#lang');
  await shot('studio-en');
  await click('#lang');
  await select('#spec3', '0');
  await click('[data-layout=pair]');
  assert.match(await q('#numbers3').innerText(), /1,009.248/);
  const area = await canvas.boundingBox(),
    stage = q('#viewport3');
  const start = await canvas.screenshot();
  await p.mouse.move(area.x + area.width * 0.25, area.y + area.height * 0.5);
  await p.mouse.down();
  await p.mouse.move(area.x + area.width * 0.4, area.y + area.height * 0.64, { steps: 3 });
  await p.mouse.up();
  assert.notDeepEqual(start, await canvas.screenshot());
  await stage.press('Shift+ArrowLeft');
  await click('#fit3');
  await q('#spread3').fill('88');
  await nonempty();
  await shot('assembly');
  await select('#section3', '0');
  assert.equal(await q('#spread3').inputValue(), '0');
  assert.equal(await q('#spread3').isDisabled(), true);
  await q('#plane3').fill('480');
  await shot('section');
  const dl = async (text) => {
    const f = p.waitForEvent('download');
    await q('#body .dl').filter({ hasText: text }).first().click();
    const file = await f;
    const path = 'test-output/' + file.suggestedFilename();
    await file.saveAs(path);
    return { path, data: await readFile(path) };
  };
  await click('#export');
  const glb = await dl('A · GLB'),
    stl = await dl('A · STL');
  assert.equal(glb.data.toString('ascii', 0, 4), 'glTF');
  assert.equal(stl.data.length, 84 + 16144 * 50);
  const dxf = await dl('3면도 DXF'),
    sec = await dl('단면 DXF');
  assert.equal(readDXF(dxf.data.toString()).layers.size, 3);
  assert.ok(readDXF(sec.data.toString()).layers.has('SECTION'));
  assert.ok((await dl('PNG')).data.length > 10000);
  assert.match((await dl('CSV')).data.toString(), /Mass_g/);
  const meta = JSON.parse((await dl('JSON')).data.toString());
  assert.equal(meta.version, '1.1.3');
  assert.deepEqual(meta.models[0].dims, [110, 110, 29]);
  assert.equal(meta.section.axis, 'X');
  await click('#close');
  await select('#section3', 'off');
  await click('#compute3');
  await q('#heat3').waitFor({ timeout: 30000 });
  await nonempty();
  assert.match(await q('#deviation3').innerText(), /MAX 7 mm/);
  await shot('deviation');
  await click('#compute3');
  await click('[data-style=line]');
  await click('[data-style=xray]');
  await click('[data-style=metal]');
  await select('#body3', '2');
  await click('#solo3');
  assert.equal(await q('.tile3').count(), 1);
  assert.match(await q('#part3').innerText(), /46 × 46/);
  await click('#solo3');
  await click('[data-view=top]');
  await click('#measure3');
  const box = await canvas.boundingBox();
  for (const f of [0.175, 0.34])
    await stage.click({ position: { x: box.width * f, y: box.height / 2 } });
  assert.match(await q('#distance3').innerText(), /ΔXYZ/);
  assert.equal(await q('.dot3').count(), 2);
  await click('#measure3');
  await click('#wide3');
  await stage.press('Escape');
  assert.equal(await q('#frame3.wide').count(), 0);
  await q('#x3').fill('220');
  await click('#dimensions3 button');
  assert.match(await q('#part3').innerText(), /220 × 220 × 58/);
  assert.equal(await q('#deviation3').innerText(), '');
  await click('#reset3');
  assert.match(await q('#part3').innerText(), /110 × 110 × 29/);
  await load('#inputA', [glb.path, stl.path]);
  await click('[data-layout=pair]');
  const data = await q('#numbers3').innerText();
  assert.match(data, /110\s+110/);
  assert.match(data, /29\s+29/);
  assert.match(data, /1,009.248\s+1,009.248/);
  await click('#swap3');
  assert.match(await q('#a3').innerText(), /stl/);
  const root = 'node_modules/occt-import-js/test/testfiles/';
  for (const [name, match] of [
    ['simple-basic-cube/cube.stp', /27,000/],
    ['cube-10x10mm/Cube 10x10.igs', /7.93/],
    ['cax-if-brep/as1_pe_203.brep', /8,328/],
  ]) {
    await load('#inputA', root + name);
    assert.match(await q('#numbers3').innerText(), match);
  }
  await select('#spec3', '1');
  const open = {
    name: 'open.obj',
    mimeType: 'text/plain',
    buffer: Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'),
  };
  await load('#inputA', open);
  assert.equal(await q('.tile3').count(), 1);
  assert.match(await q('#warning3').innerText(), /3개/);
  await q('#inputA').setInputFiles({ ...open, name: 'bad.glb' });
  await q('#export:enabled').waitFor();
  assert.equal(await q('#a3').innerText(), 'open.obj');
  assert.ok(await q('#alert3').innerText());
  await click('#go2');
  await q('input[name=thickness]').fill('8');
  await click('#bridge3');
  assert.match(await q('#part3').innerText(), /168 × 96 × 8/);
  await select('#spec3', '0');
  await click('#fit3');
  await p.pdf({
    path: 'test-output/inspection.pdf',
    preferCSSPageSize: true,
    printBackground: true,
  });
  assert.ok((await readFile('test-output/inspection.pdf')).length > 20000);
  for (const width of [1440, 1024, 851, 768, 390, 320]) {
    await p.setViewportSize({ width, height: 900 });
    for (const lang of ['ko', 'en']) {
      if ((await q('html').getAttribute('lang')) !== lang) await q('#lang').tap();
      for (const m of ['b', 'pair']) {
        await q('[data-layout=' + m + ']').tap();
        await nonempty();
        assert.ok(
          await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'Overflow ' + width + ' ' + lang,
        );
      }
      if (width === 390 && lang === 'ko') {
        await p.evaluate(() => scrollTo(0, 0));
        await shot('studio-phone');
      }
    }
  }
  assert.deepEqual(network, []);
  assert.deepEqual(errors, []);
  console.log(
    'Offline 3D passed: rendered pixels, camera, section DXF, views DXF, heat map, picking, measurement, assembly, scaling, GLB/STL round trip, OBJ, STEP, IGES, BREP, DXF bridge, reports and 6 widths in KO/EN.',
  );
} finally {
  await browser.close();
}
