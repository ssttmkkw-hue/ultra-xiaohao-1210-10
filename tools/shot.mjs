#!/usr/bin/env node
/**
 * Screenshot helper for visual verification.
 *   node tools/shot.mjs "<query string>" out.png [--w 1280] [--h 720] [--wait 1500] [--mobile] [--port 5173]
 *                       [--seek 12.5] [--eval "js"] [--shots 3 --every 1000] [--full-ui]
 * Example:
 *   node tools/shot.mjs "scene=place-ch-lake&p={\"tod\":18.5}" shots/sky.png
 * The page must expose window.__wr.ready (dev harness or game flow).
 */
import { createRequire } from 'node:module';
// playwright is provided globally in the dev container (NODE_PATH); fall back to a local install.
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const args = process.argv.slice(2);
const query = args[0] ?? '';
const out = args[1] ?? 'shots/shot.png';
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);
const W = +opt('w', 1280), H = +opt('h', 720);
const wait = +opt('wait', 1500);
const port = opt('port', '5173');
const shots = +opt('shots', 1), every = +opt('every', 1000);
const seek = opt('seek', null);
const evalJs = opt('eval', null);

mkdirSync(dirname(out), { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext(
  flag('mobile')
    ? { ...devices['iPhone 13'], ...(flag('landscape') ? { viewport: { width: 844, height: 390 } } : {}) }
    : { viewport: { width: W, height: H }, deviceScaleFactor: +opt('dpr', 1) },
);
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
const url = `http://localhost:${port}/?${query}${query.includes('lock=') ? '' : '&lock=1'}`;
page.on('response', (r) => { if (r.status() >= 500) { console.error('[shot] server error', r.url()); process.exit(1); } });
await page.goto(url, { waitUntil: 'load' });
try {
  await page.waitForFunction(() => window.__wr && (window.__wr.ready || window.__wr.error), null, { timeout: 40000 });
} catch {
  errors.push('[shot] timed out waiting for __wr.ready');
}
const err = await page.evaluate(() => window.__wr?.error);
if (err) errors.push(`[scene error] ${err}`);
if (seek !== null) await page.evaluate((t) => window.__wr.seek?.(t), parseFloat(seek));
if (evalJs) await page.evaluate(evalJs);
await page.waitForTimeout(wait);
for (let i = 0; i < shots; i++) {
  const file = shots > 1 ? out.replace(/\.png$/, `-${i}.png`) : out;
  await page.screenshot({ path: file });
  console.log('saved', file);
  if (i < shots - 1) await page.waitForTimeout(every);
}
const fps = await page.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 > 1000) res(n); else requestAnimationFrame(f); }; requestAnimationFrame(f); }));
console.log(`fps(software)≈${fps}`);
const shown = errors.filter((e) => !/GPU stall due to ReadPixels/.test(e));
if (shown.length) console.log('console:\n' + [...new Set(shown)].slice(0, 20).join('\n'));
await browser.close();
