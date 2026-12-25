/**
 * WORLD ROAMER server: serves the built game and proxies the AI director.
 * The API key lives only in this process. Without a key the game still runs in full
 * on its built-in simulated director, and says so in the interface.
 */
import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';
import Anthropic from '@anthropic-ai/sdk';
import { LIMITS, sanitizeRequest, sanitizeTurnShape, TURN_SCHEMA } from './shared/protocol.mjs';
import { SYSTEM, userMessage } from './prompt.mjs';

const here = dirname(fileURLToPath(import.meta.url));
loadEnv(join(here, '..', '.env'));
const env = process.env;
const PORT = Number(env.PORT) || 8787;
const HOST = env.HOST || '0.0.0.0';
const DIST = join(here, '..', 'dist');
const MODEL = env.ANTHROPIC_MODEL || '';
const EFFORT = env.ANTHROPIC_EFFORT ?? 'low';
const PER_MINUTE = Number(env.AI_PER_MINUTE) || 20;
const PER_DAY = Number(env.AI_PER_DAY) || 3000;
const TRUST_PROXY = env.TRUST_PROXY === '1';

const live = Boolean((env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) && MODEL);
const client = live ? new Anthropic({ timeout: 18_000, maxRetries: 1 }) : null;

/** minimal .env reader; real environment variables win */
function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

/* ───────── limits ───────── */
const hits = new Map();
let day = { key: '', n: 0 };
function allowed(ip) {
  const now = Date.now(), key = new Date().toISOString().slice(0, 10);
  if (day.key !== key) day = { key, n: 0 };
  if (day.n >= PER_DAY) return false;
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (list.length >= PER_MINUTE) return false;
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] > 60_000) hits.delete(k);
  day.n++;
  return true;
}

/* ───────── AI ───────── */
async function runTurn(request) {
  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 4000,
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
    output_config: { ...(EFFORT ? { effort: EFFORT } : {}), format: { type: 'json_schema', schema: TURN_SCHEMA } },
    messages: [{ role: 'user', content: userMessage(request) }],
  });
  // refusals, truncation and schema failures all fall back to the simulated director in the client
  if (res.stop_reason !== 'end_turn') throw Object.assign(new Error(`stopped: ${res.stop_reason}`), { status: 502 });
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const { turn, ok } = sanitizeTurnShape(text);
  if (!ok || !turn.lines.length) throw Object.assign(new Error('unusable turn'), { status: 502 });
  return turn;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > LIMITS.maxBody) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
};

async function api(req, res, path) {
  if (path === '/api/ai/status' && req.method === 'GET') return json(res, 200, { live, provider: live ? 'Claude' : 'none' });
  if (path !== '/api/ai/turn') return json(res, 404, { error: 'not found' });
  if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
  if (!live) return json(res, 503, { error: 'no model configured' });
  // browsers send Origin on cross-site posts: only our own page may spend the quota
  const origin = req.headers.origin;
  if (origin && hostOf(origin) !== (req.headers['x-forwarded-host'] && TRUST_PROXY ? req.headers['x-forwarded-host'] : req.headers.host)) return json(res, 403, { error: 'origin' });
  const ip = (TRUST_PROXY && String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()) || req.socket.remoteAddress || '?';
  if (!allowed(ip)) return json(res, 429, { error: 'slow down' });
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (e) {
    return json(res, e.status ?? 400, { error: 'bad request' });
  }
  const r = sanitizeRequest(body);
  if (!r.ok) return json(res, 400, { error: r.error });
  try {
    return json(res, 200, { turn: await runTurn(r.request) });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) console.error('[ai] the API key was rejected');
    else if (e instanceof Anthropic.RateLimitError) console.warn('[ai] upstream rate limit');
    else if (e instanceof Anthropic.APIConnectionError) console.warn('[ai] cannot reach the API');
    else if (e instanceof Anthropic.APIError) console.error(`[ai] API error ${e.status}: ${e.message}`);
    else console.warn('[ai]', e.message);
    return json(res, 502, { error: 'the director is unavailable' });
  }
}
const hostOf = (o) => { try { return new URL(o).host; } catch { return ''; } };

/* ───────── static files ───────── */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };
function serve(req, res, path) {
  let rel;
  try { rel = normalize(decodeURIComponent(path)); } catch { res.writeHead(400).end(); return; }
  let file = join(DIST, rel);
  if (file !== DIST && !file.startsWith(DIST + sep)) { res.writeHead(403).end(); return; }
  if (!existsSync(file) || statSync(file).isDirectory()) {
    if (extname(rel)) { res.writeHead(404).end('not found'); return; }
    file = join(DIST, 'index.html');
  }
  if (!existsSync(file)) { res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }).end('请先运行 npm run build'); return; }
  const ext = extname(file), hashed = /[\\/]assets[\\/].+-[\w-]{8}\.\w+$/.test(file);
  const head = { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'cache-control': hashed ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=86400' };
  const gz = /\.(html|js|css|json|svg)$/.test(file) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
  if (gz) Object.assign(head, { 'content-encoding': 'gzip', vary: 'accept-encoding' });
  else head['content-length'] = statSync(file).size;
  res.writeHead(200, head);
  if (req.method === 'HEAD') return res.end();
  const s = createReadStream(file);
  gz ? s.pipe(createGzip()).pipe(res) : s.pipe(res);
}

createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path.startsWith('/api/')) return void api(req, res, path).catch(() => { if (!res.headersSent) json(res, 500, { error: 'server error' }); });
  if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
  serve(req, res, path);
}).listen(PORT, HOST, () => {
  console.log(`WORLD ROAMER → http://localhost:${PORT}`);
  console.log(live ? 'AI 导演：已连接' : 'AI 导演：模拟模式（未设置 ANTHROPIC_API_KEY 与 ANTHROPIC_MODEL）');
});
