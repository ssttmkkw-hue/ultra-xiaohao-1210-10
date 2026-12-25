#!/usr/bin/env node
/**
 * UI flow driver for visual verification of the whole game UI.
 *   node tools/ui-flow.mjs <scenario> [--mobile] [--landscape] [--w 1280 --h 720] [--port 5184] [--out shots/ui] [--night]
 * Scenarios are small scripts below; each saves screenshots named <out>-<device>-<step>.png
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const scenario = args[0] ?? 'flow';
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const flag = (n) => args.includes(`--${n}`);
const port = opt('port', '5184');
const W = +opt('w', 1280), H = +opt('h', 720);
const device = flag('mobile') ? (flag('landscape') ? 'ml' : 'm') : W >= 1900 ? 'xl' : 'd';
const outBase = opt('out', 'shots/ui');
mkdirSync(dirname(outBase), { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext(
  flag('mobile')
    ? { ...devices['iPhone 13'], ...(flag('landscape') ? { viewport: { width: 844, height: 390 } } : {}), acceptDownloads: true }
    : { viewport: { width: W, height: H }, deviceScaleFactor: 1, acceptDownloads: true },
);
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

const shot = async (name) => { const f = `${outBase}-${device}-${name}.png`; await page.screenshot({ path: f }); console.log('saved', f); };
const wait = (ms) => page.waitForTimeout(ms);
const ev = (fn, arg) => page.evaluate(fn, arg);
const load = async (query = '') => {
  await page.goto(`http://localhost:${port}/?${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__wr && window.__wr.ready, null, { timeout: 120000 });
};
const waitMode = (mode, timeout = 120000) => page.waitForFunction((m) => window.__wr.game.mode === m, mode, { timeout });
const tap = async (sel) => { const el = page.locator(sel).first(); await el.waitFor({ state: 'visible', timeout: 20000 }); if (flag('mobile')) await el.tap({ force: true }); else await el.click({ force: true }); };
/** DOM click (for things that ride moving 3D markers) */
const clickDom = (sel) => ev((s) => document.querySelector(s)?.click(), sel);
const look = (lon, lat, dist) => ev((v) => window.__wr.app.scenes.current.debug?.('look', v), { lon, lat, dist });

/** put the traveller somewhere with a rich save (no transit needed) */
const seed = async (dest = 'kyoto', node = null, tod = null) => {
  await ev(({ dest, node, tod }) => {
    const g = window.__wr.game, a = g.actions, s = g.store;
    a.chooseCompanion(null);
    a.depart(dest, 'flight'); a.arrive(dest);
    if (node) a.gotoNode(node);
    if (tod !== null) a.setTime(tod);
    s.resumed = true;
  }, { dest, node, tod });
};

const scenarios = {
  async title() {
    await load(); await wait(4500); await shot('title');
  },
  async globe() {
    await load(); await wait(800);
    await tap('.title .cta'); await waitMode('globe'); await wait(2500); await shot('globe');
    await look(60, 40); await wait(1500); await shot('globe-eurasia');
    await look(10, 48, 2.2); await wait(1500); await shot('globe-europe');
    await ev(() => window.__wr.game.selectDestination('kyoto')); await wait(3200); await shot('globe-kyoto');
    await ev(() => window.__wr.game.selectDestination('paris')); await wait(3200); await shot('globe-paris');
    await ev(() => window.__wr.game.selectDestination('switzerland')); await wait(3200); await shot('globe-swiss');
  },
  async flow() {
    await load(); await wait(600);
    await tap('.title .cta'); await waitMode('globe'); await wait(1200);
    await ev(() => window.__wr.game.selectDestination('kyoto')); await wait(2600); await shot('flow-1-panel');
    await tap('.gp-actions .cta'); await wait(900);
    if (await page.locator('.cmp').count()) { await wait(900); await shot('flow-2-companion'); await tap('.cmp-foot .link'); }
    await waitMode('transit'); await wait(4200); await shot('flow-3-transit');
    await page.mouse.move(300, 300); await wait(700); await shot('flow-3b-transit-controls');
    await page.waitForSelector('.tcard.is-on', { timeout: 120000 }); await wait(1900); await shot('flow-4-titlecard');
    await waitMode('place'); await wait(1200); await shot('flow-5-place');
    await wait(2600); await shot('flow-6-stamp');
    await wait(4500); await shot('flow-7-place-quiet');
  },
  async place() {
    await load(); await wait(500);
    await seed(opt('dest', 'kyoto'), null, flag('night') ? 22 : flag('noon') ? 12 : null);
    await tap('.title .cta'); await waitMode('place'); await wait(7500); await shot('place');
  },
};

try {
  if (!scenarios[scenario]) throw new Error('unknown scenario ' + scenario);
  await scenarios[scenario]();
} catch (e) {
  console.log('FAILED:', e.message);
  await shot('failed').catch(() => {});
}
const shown = errors.filter((e) => !/GPU stall due to ReadPixels/.test(e));
if (shown.length) console.log('console:\n' + [...new Set(shown)].slice(0, 20).join('\n'));
await browser.close();
