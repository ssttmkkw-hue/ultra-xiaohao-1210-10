#!/usr/bin/env node
/** Server checks with a stand-in for the model API: no key, no network, no cost.  node tools/server-test.mjs */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { request as rawRequest } from 'node:http';

const KEY = 'test-key-not-real';
let reply = () => ({}), seen = null;
const upstream = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c)).on('end', () => {
    seen = { headers: req.headers, body: JSON.parse(b) };
    const [status, body] = reply();
    res.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' }).end(JSON.stringify(body));
  });
});
await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
const port = 9900 + Math.floor(Math.random() * 90);
const env = { ...process.env, NO_PROXY: '*', no_proxy: '*', HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '', PORT: String(port), ANTHROPIC_API_KEY: KEY, ANTHROPIC_MODEL: 'test-model', ANTHROPIC_BASE_URL: `http://127.0.0.1:${upstream.address().port}`, AI_PER_MINUTE: '6' };
const server = spawn(process.execPath, ['server/index.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
server.stdout.on('data', (d) => (log += d));
server.stderr.on('data', (d) => (log += d));
while (!log.includes('http://')) await new Promise((r) => setTimeout(r, 50));

const call = (path, { method = 'GET', body, headers = {} } = {}) =>
  new Promise((res, rej) => {
    const r = rawRequest({ host: '127.0.0.1', port, path, method, headers: { 'content-type': 'application/json', ...headers } }, (m) => { let t = ''; m.on('data', (d) => (t += d)).on('end', () => res({ status: m.statusCode, text: t, headers: m.headers })); });
    r.on('error', rej);
    r.end(body);
  });
const message = (text, stop = 'end_turn') => [200, { id: 'msg_1', type: 'message', role: 'assistant', model: 'test-model', content: text === null ? [] : [{ type: 'text', text }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }];
const turn = JSON.stringify({ v: 1, mode: 'place', input: { kind: 'say', text: '你好' }, place: { dest: 'switzerland', destName: '瑞士', country: '瑞士', node: 'ch-lake', nodeName: '湖畔', blurb: '', indoor: false, tod: 9, day: 1, weather: 'clear', weathers: ['clear', 'rain'] }, nodes: [], hotspots: [], activities: [], npcs: [], destinations: [], events: [], target: null, companion: null, history: [], plan: { next: null, note: '' }, player: { name: '' } });
const post = (o = {}) => call('/api/ai/turn', { method: 'POST', body: turn, ...o });

let bad = 0;
const check = (n, ok, x = '') => { if (!ok) bad++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${n}${ok ? '' : `  ${x}`}`); };
try {
  const st = await call('/api/ai/status');
  check('status reports a live director', JSON.parse(st.text).live === true, st.text);
  reply = () => message(JSON.stringify({ lines: [{ speaker: 'narrator', text: '湖面很静。', factual: false }], actions: [{ type: 'set_weather', weather: 'rain' }, { type: 'delete_save' }], options: [] }));
  let r = await post();
  const t = r.status === 200 ? JSON.parse(r.text).turn : null;
  check('a turn comes back', t?.lines[0]?.text === '湖面很静。', `${r.status} ${r.text}`);
  check('known actions pass, unknown ones are dropped', t?.actions.length === 1 && t.actions[0].type === 'set_weather', r.text);
  check('the key goes upstream in a header only', (seen.headers['x-api-key'] === KEY || seen.headers.authorization === `Bearer ${KEY}`) && !JSON.stringify(seen.body).includes(KEY), Object.keys(seen.headers).join());
  check('structured output is requested', seen.body.output_config?.format?.type === 'json_schema');
  reply = () => message(null, 'refusal');
  check('a refusal becomes 502 (client falls back)', (await post()).status === 502);
  reply = () => message('抱歉，我不能输出 JSON');
  check('prose instead of JSON becomes 502', (await post()).status === 502);
  reply = () => [401, { type: 'error', error: { type: 'authentication_error', message: `invalid ${KEY}` } }];
  r = await post();
  check('upstream errors never reach the browser', r.status === 502 && !r.text.includes(KEY));
  check('foreign origins are refused', (await post({ headers: { origin: 'https://evil.example' } })).status === 403);
  check('malformed requests are refused', (await post({ body: '{"v":9}' })).status === 400);
  check('oversized bodies are refused', await post({ body: 'x'.repeat(200000) }).then((x) => x.status === 413 || x.status === 400, () => true));
  let last = 0;
  for (let i = 0; i < 7; i++) last = (await post({ body: '{}' })).status;
  check('rate limit holds', last === 429, String(last));
  check('server log never prints the key', !log.includes(KEY), log);
  const home = await call('/');
  check('the page and its assets contain no key', home.status === 200 && !home.text.includes(KEY), String(home.status));
} finally {
  server.kill();
  upstream.close();
}
console.log(bad ? `\n${bad} failed` : '\nall passed');
process.exit(bad ? 1 : 0);
