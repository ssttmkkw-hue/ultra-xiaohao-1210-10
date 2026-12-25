#!/usr/bin/env node
/**
 * End-to-end check of the whole loop in a real browser, against the production server.
 *   npm run build && npm test            (starts its own server on a free port)
 *   node tools/e2e.mjs [--mobile] [--landscape] [--part 1|2|3|4|5|6] [--shots dir]
 * Travel → arrive → talk → change the world → collect → photograph → journal → reload and resume.
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const part = opt('part', 'all');
const mobile = flag('mobile'), landscape = flag('landscape');
const seedAt = async (dest) => { await page.evaluate((d) => { const a = window.__wr.game.actions; a.chooseCompanion('zhouyu'); a.depart(d, 'flight'); a.arrive(d); a.addMemory('在布里恩茨湖畔等到了日落', 'place'); window.__wr.game.store.saveNow(); }, dest); await open(); };
const tag = mobile ? (landscape ? 'ml' : 'mp') : 'd';
const dir = opt('shots', '');
if (dir) mkdirSync(dir, { recursive: true });

const port = 9100 + Math.floor(Math.random() * 800);
const server = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: String(port), ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '', ANTHROPIC_MODEL: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => server.stdout.once('data', r));
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext(mobile ? { ...devices['iPhone 13'], deviceScaleFactor: 1, ...(landscape ? { viewport: { width: 844, height: 390 } } : {}) } : { viewport: { width: 960, height: 540 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(e.message));

let passed = 0;
const failed = [];
const began = Date.now();
const check = (name, ok, extra = '') => { ok ? passed++ : failed.push(name); console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)}s ${ok ? '  ok ' : ' FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); };
const wait = (ms) => page.waitForTimeout(ms);
const shot = async (n) => dir && page.screenshot({ path: `${dir}/${tag}-${n}.png` });
const state = (fn) => page.evaluate(`(${fn})(window.__wr.game.store.state, window.__wr.game)`);
const mode = (m, t = 60000) => page.waitForFunction((x) => window.__wr.game.mode === x && !window.__wr.game.busy, m, { timeout: t });
const click = async (sel) => { const el = page.locator(sel).first(); await el.waitFor({ state: 'visible', timeout: 20000 }); await (mobile ? el.tap({ force: true }) : el.click({ force: true })); };
const say = async (t) => { await page.evaluate((x) => window.__wr.game.dialogue.say(x), t); await wait(400); };
const open = async () => { await page.goto(`http://localhost:${port}/?q=low&px=${opt('px', '0.3')}`, { waitUntil: 'load' }); await page.waitForFunction(() => window.__wr?.ready, null, { timeout: 60000 }); };
/** skip every journey between here and the next place */
const ride = async () => {
  const seen = [];
  for (let i = 0; i < 90; i++) {
    const m = await page.evaluate(() => [window.__wr.game.mode, window.__wr.game.busy, window.__wr.app.scenes.currentId, !!window.__wr.game.timeline]);
    if (m[0] === 'place' && !m[1]) break;
    if (m[0] === 'transit' && m[3] && !seen.includes(m[2])) { seen.push(m[2]); await wait(1500); await shot(`ride-${m[2]}`); await page.evaluate(() => window.__wr.game.skipTransit()); }
    await wait(500);
  }
  return seen;
};

try {
  if (part === 'all' || part === '1') {
  const t0 = Date.now();
  await open();
  check('title screen loads', true, `${Date.now() - t0} ms in a software renderer`);
  await wait(1200); await shot('title');
  await click('.title .cta'); await mode('globe'); await wait(1500);
  await page.evaluate(() => window.__wr.game.selectDestination('switzerland')); await wait(1800); await shot('globe');
  await click('.gp-actions .cta');
  await page.waitForSelector('.cmp.is-on', { timeout: 10000 }); await wait(900); await shot('companion');
  await click('.cmp-item');
  const rides = await ride();
  check('flight then mountain train bring you to Switzerland', rides.join() === 'flight,train', rides.join(' → '));
  check('stamp, visit and journey are recorded', await state((s) => s.stamps.length === 1 && s.legs.length === 1 && !!s.visited.switzerland));
  await wait(6500); await shot('place');

  await page.evaluate(() => window.__wr.game.dialogue.talkTo('ch-boatman')); await wait(2500);
  check('a resident answers when approached', await state((_, g) => g.dialogue.target?.id === 'ch-boatman' && g.dialogue.history.length > 0));
  await shot('talk');
  await say('讲讲你的故事'); await wait(4200);
  await say('你能带我去月球上的赌场吗'); await wait(2600);
  check('nothing outside the world was invented', await state((s) => s.location.node === 'ch-lake'));
  await page.evaluate(() => window.__wr.game.dialogue.leave()); await wait(500);
  const met = await state((s) => ({ met: !!s.people['ch-boatman'], told: s.people['ch-boatman']?.told.length }));
  check('the resident is remembered', met.met && met.told >= 1, JSON.stringify(met));

  await say('在这里待到日落'); await wait(4200);
  const tod = await state((s) => s.clock.tod);
  check('"stay until sunset" moves the sun', tod > 16.5 && tod < 19, `${tod.toFixed(2)} h`);
  await wait(1500); await shot('sunset');
  await say('下点雨吧'); await wait(4000);
  check('"let it rain" changes the weather', (await state((s) => s.weather)) === 'rain');
  await say('找点热的吃'); await wait(4200);
  check('"something hot to eat" becomes a real, collected dish', (await state((s) => s.foods.length)) >= 1);
  await wait(1200); await shot('activity'); await page.keyboard.press('Escape'); await wait(500);
  const noAct = await page.evaluate(() => { const g = window.__wr.game, d = g.dialogue, n = d.rejected.length; void d.play({ lines: [{ speaker: 'narrator', text: '测试' }], actions: [{ type: 'do_activity', activity: 'not-real' }, { type: 'set_weather', weather: 'lava' }, { type: 'goto_node', node: 'moon' }] }, 'model'); return n; });
  await wait(1800);
  check('invalid model actions are refused', (await page.evaluate(() => window.__wr.game.dialogue.rejected.length)) >= noAct + 3);

  }
  if (part === '2') { await open(); await seedAt('switzerland'); await click('.title .cta'); await mode('place'); await wait(2500); await page.evaluate(() => { const a = window.__wr.game.actions; a.doActivity('ch-fondue'); a.meet('ch-boatman'); }); await wait(1500); await page.keyboard.press('Escape'); }
  if (part === 'all' || part === '2') {
  await page.evaluate(() => window.__wr.ui.takePhoto()); await wait(900); await shot('camera');
  await click('.cam-shutter'); await page.waitForSelector('.cam.proofing', { timeout: 20000 }); await wait(400);
  await page.fill('.cam-side input', '雨把湖声调小了'); await wait(2500); await shot('postcard');
  await click('.cam-side .cta'); await page.waitForFunction(() => window.__wr.game.store.state.photos.length === 1, null, { timeout: 15000 });
  check('photo saved with its caption', await state((s) => s.photos.length === 1 && s.photos[0].caption === '雨把湖声调小了'));

  await page.evaluate(() => window.__wr.ui.openJournal('diary')); await page.waitForSelector('.jr.is-on'); await wait(1200); await shot('journal-diary');
  for (const [i, n] of [[2, 'passport'], [3, 'photos'], [4, 'keepsakes']]) { await click(`.jr-tabs button:nth-child(${i})`); await wait(900); await shot(`journal-${n}`); }
  check('journal shows people and food', (await page.locator('.jr-person').count()) >= 1 && (await page.locator('.jr-item').count()) >= 1);
  await click('.jr-close'); await wait(800);
  await page.evaluate(() => window.__wr.ui.openSettings()); await page.waitForSelector('.set.is-on'); await wait(800); await shot('settings');
  await page.evaluate(() => { const r = document.querySelector('.set-range'); r.value = '30'; r.dispatchEvent(new Event('input')); });
  check('volume setting applies', (await state((s) => s.settings.volume.master)) === 0.3);
  await page.keyboard.press('Escape'); await wait(700);

  }
  if (part === '3') { await open(); await seedAt('switzerland'); await click('.title .cta'); await mode('place'); await wait(2500); await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 60; c.height = 40; c.getContext('2d').fillRect(0, 0, 60, 40); await window.__wr.game.savePhoto(c, '测试'); }); }
  if (part === 'all' || part === '3') {
  await say('我想去看极光'); await wait(3000);
  check('a wish becomes the travel plan', (await state((s) => s.plan.next)) === 'iceland');
  await say('出发'); await mode('globe', 40000); check('"let\'s go" opens the globe', true);

  const before = await state((s) => ({ j: s.journal.length, m: s.companion.memories.length, p: s.photos.length }));
  await page.evaluate(() => window.__wr.game.store.saveNow());
  await open(); await wait(1500);
  const after = await state((s) => ({ j: s.journal.length, m: s.companion.memories.length, p: s.photos.length }));
  check('reload keeps the journey', JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after));
  check('the photo itself survives a reload', await page.evaluate(async () => { const g = window.__wr.game; return !!(await g.store.getPhoto(g.store.state.photos[0].id)); }));
  await shot('resume');
  await click('.title .cta'); await mode('place', 40000);
  check('"continue" returns to the lake', await state((s) => s.location.node === 'ch-lake'));

  await page.evaluate(() => { void window.__wr.game.travelTo('iceland', 'flight'); }); await ride();
  check('second country reached', await state((s) => s.location.dest === 'iceland' && s.stamps.length === 2));
  await wait(5000); await shot('iceland');
  }
  if (part === '4') { await open(); await seedAt('iceland'); await click('.title .cta'); await mode('place'); await wait(1000); }
  if (part === 'all' || part === '4') {
  await page.evaluate(() => { void window.__wr.game.travelTo('kyoto', 'flight'); }); await ride();
  check('third country reached', await state((s) => s.location.dest === 'kyoto' && s.stamps.length >= 2));
  await wait(5000); await shot('kyoto');
  const mem = await page.evaluate(() => window.__wr.app.renderer.info.memory);
  check('scenes release their GPU memory', mem.geometries < 260 && mem.textures < 90, JSON.stringify(mem));
  }
  // the two European cities: arrive, talk, eat, find the secret, wait for the lights
  for (const [p, dest, from, npc, food, rest, secret, dusk] of [['5', 'paris', 'venice', 'par-bouquiniste', 'par-cafe', 'par-tower-lights', 'cat', 21], ['6', 'venice', 'paris', 'ven-remer', 'ven-cicchetti', 'ven-lamps', 'chalk', 18.4]]) {
    if (part !== 'all' && part !== p) continue;
    await open(); await seedAt(from); await click('.title .cta'); await mode('place'); await wait(1000);
    await page.evaluate((d) => { void window.__wr.game.travelTo(d, 'flight'); }, dest); await ride();
    check(`${dest}: the flight arrives`, await page.evaluate((d) => { const s = window.__wr.game.store.state; return s.location.dest === d && !!s.visited[d] && window.__wr.app.scenes.currentId.startsWith('place-'); }, dest));
    await wait(5000); await shot(dest);
    await page.evaluate((n) => window.__wr.game.dialogue.talkTo(n), npc); await wait(2500);
    check(`${dest}: a resident answers`, await page.evaluate((n) => { const g = window.__wr.game; return g.dialogue.target?.id === n && g.dialogue.history.length > 0; }, npc));
    await say('讲讲你的故事'); await wait(3600); await shot(`${dest}-talk`);
    await page.evaluate(() => window.__wr.game.dialogue.leave()); await wait(500);
    const spots = await page.evaluate(() => (window.__wr.app.scenes.current ?? window.__wr.app.scenes.active)?.hotspots?.().map((h) => h.id) ?? []);
    check(`${dest}: every place in the world data exists in the scene`, spots.length === 8 && spots.includes(secret), spots.join(' '));
    await page.evaluate((a) => window.__wr.game.dialogue.play({ lines: [], actions: [{ type: 'do_activity', activity: a }] }, 'model'), food).catch(() => {}); await wait(3000);
    check(`${dest}: the local dish is collected`, await state((s) => s.foods.length >= 1));
    await shot(`${dest}-food`); await page.keyboard.press('Escape'); await wait(500);
    await page.evaluate((a) => window.__wr.game.dialogue.play({ lines: [], actions: [{ type: 'do_activity', activity: a }] }, 'model'), rest).catch(() => {}); await wait(3600);
    const at = await state((s) => s.clock.tod);
    check(`${dest}: waiting brings the evening`, Math.abs(at - dusk) < 0.6, `${at.toFixed(2)} h`);
    await page.keyboard.press('Escape'); await wait(2500); await shot(`${dest}-evening`);
  }
  const over = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  check('page never scrolls sideways', !over);
} catch (e) {
  failed.push('run'); console.error(e.message.split('\n')[0]); await Promise.resolve(shot('crash')).catch(() => {});
}
check('no console errors', errors.length === 0, errors.slice(0, 4).join(' | '));
console.log(`\n${passed} passed, ${failed.length} failed`);
await browser.close();
server.kill();
process.exit(failed.length ? 1 : 0);
