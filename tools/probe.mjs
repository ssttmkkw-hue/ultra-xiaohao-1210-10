#!/usr/bin/env node
// Evaluate JS in a dev-harness page and print the JSON result.
//   node tools/probe.mjs "<query>" "<js expression>" [--port 5173] [--wait 1500]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[error]', m.text()); });
await page.goto(`http://localhost:${opt('port', '5173')}/?${args[0]}&lock=1`);
await page.waitForFunction(() => window.__wr && (window.__wr.ready || window.__wr.error), null, { timeout: 90000 });
await page.waitForTimeout(+opt('wait', 500));
console.log(JSON.stringify(await page.evaluate(args[1]), null, 1));
await browser.close();
