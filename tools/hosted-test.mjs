#!/usr/bin/env node
/** The optional host-page adapter (src/core/host.ts) with a stand-in host.  node tools/hosted-test.mjs [url] */
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const url = process.argv[2] ?? 'http://localhost:5173/';
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let bad = 0;
const check = (n, ok, x = '') => { if (!ok) bad++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${n}${ok ? '' : `  ${JSON.stringify(x)}`}`); };
try {
  const page = await b.newPage({ viewport: { width: 640, height: 360 } });
  await page.addInitScript(() => {
    window.__calls = [];
    const api = {
      sample: { json: async (prompt) => { window.__calls.push(prompt); if (window.__deny) throw { code: 'not_granted', message: 'no' }; return { lines: [{ speaker: 'narrator', text: '雨从山那边走过来。' }], actions: [{ type: 'set_weather', weather: 'rain' }, { type: 'goto_node', node: 'atlantis' }], options: [] }; } },
      downloads: { save: async (o) => { window.__saved = o.filename; } },
    };
    window.claude = { use: async (n) => api[n] ?? null };
  });
  await page.goto(`${url}?q=low&px=0.2`);
  await page.waitForFunction(() => window.__wr?.game?.dialogue?.status.mode === 'live', null, { timeout: 30000 });
  check('the host model is offered as live', true);
  const r = await page.evaluate(async () => {
    const g = window.__wr.game;
    g.actions.depart('switzerland', 'flight'); g.actions.arrive('switzerland');
    const d = g.dialogue;
    await d.say('看看天气');
    return { calls: window.__calls.length, prompt: window.__calls[0] ?? '', weather: g.store.state.weather, rejected: d.rejected.map((x) => x.action?.type ?? x), last: d.history.at(-1)?.text };
  });
  check('it receives the rules, the schema and the world', r.calls === 1 && r.prompt.includes('JSON Schema') && r.prompt.includes('看看天气'), r.calls);
  check('its line is shown', r.last === '雨从山那边走过来。', r.last);
  check('a place that does not exist is refused', r.rejected.length > 0, r);
  const denied = await page.evaluate(async () => {
    window.__deny = true;
    const d = window.__wr.game.dialogue;
    await d.say('你好'); await d.say('再聊聊');
    return { mode: d.status.mode, last: d.history.at(-1)?.text };
  });
  check('a viewer who declines still gets an answer, labelled simulated', denied.mode === 'mock' && !!denied.last, denied);
} catch (e) { check('run', false, e.message.split('\n')[0]); } finally { await b.close(); }
process.exit(bad ? 1 : 0);
