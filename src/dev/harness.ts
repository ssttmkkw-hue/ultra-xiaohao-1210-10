import type { App } from '@/core/app';

/**
 * Dev harness — open any registered scene directly:
 *   /?scene=<id>&p=<json params>&t=<timeline seconds>&pause=1&q=low|medium|high&lock=1&audio=1
 * Exposes window.__wr = { app, ready, seek(t), debug(cmd, v) } for screenshot tooling.
 */
export async function runDevHarness(app: App, id: string, q: URLSearchParams) {
  let params: Record<string, unknown> = {};
  const p = q.get('p');
  if (p) {
    try {
      params = JSON.parse(p);
    } catch {
      console.warn('[dev] bad p= json');
    }
  }
  if (q.get('lock')) app.quality.locked = true;
  if (q.get('audio')) {
    await app.initAudio();
    const unlock = () => app.audio.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
  }
  const wr = (window as any).__wr;
  app.scenes.on('error', (e) => (wr.error = String((e.error as any)?.stack ?? e.error)));
  const ok = await app.scenes.go(id, params, { in: 0.01, out: 0.01 });
  const scene = app.scenes.current;
  wr.seek = (t: number) => {
    if (scene?.timeline) scene.timeline.position = t;
  };
  wr.debug = (cmd: string, v?: unknown) => scene?.debug?.(cmd, v);
  const t = q.get('t');
  if (t && scene?.timeline) scene.timeline.position = parseFloat(t);
  if (q.get('pause') && scene?.timeline) scene.timeline.paused = true;
  wr.ready = ok;
}
