import { App } from '@/core/app';
import { hostUse } from '@/core/host';
import { SCENES } from '@/scenes/registry';

async function boot() {
  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const bootEl = document.getElementById('boot')!;
  let app: App;
  try {
    app = new App(canvas);
  } catch (err) {
    console.error(err);
    bootEl.innerHTML =
      '<div style="letter-spacing:.2em;line-height:2;text-align:center">此设备或浏览器暂不支持 WebGL2<br/>请使用较新的 Chrome / Safari / 微信 打开</div>';
    return;
  }
  for (const [id, factory] of Object.entries(SCENES)) app.scenes.register(id, factory);

  const q = new URLSearchParams(location.search);
  const qm = q.get('q');
  if (qm === 'low' || qm === 'medium' || qm === 'high') app.quality.setMode(qm);
  // testing only: fixed render resolution, e.g. ?px=0.3
  const px = Number(q.get('px'));
  if (px > 0.1 && px <= 1) { app.quality.scale = px; app.quality.locked = true; app.quality.onChange?.(); }

  (window as any).__wr = { app, ready: false };
  app.start();

  const devScene = q.get('scene');
  if (devScene) {
    // Dev harness: open a single scene directly, without the game flow or UI.
    const { runDevHarness } = await import('@/dev/harness');
    await runDevHarness(app, devScene, q);
    bootEl.classList.add('done');
    return;
  }

  void hostUse('downloads');
  const { startGame } = await import('@/game/flow');
  await startGame(app);
  bootEl.classList.add('done');
}

boot();
