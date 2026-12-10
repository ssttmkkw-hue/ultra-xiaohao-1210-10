import type { GameController } from '@/game/controller';

/** Mounts the DOM interface. Replaced by the UI module. */
export function mountUI(game: GameController) {
  const root = document.getElementById('ui')!;
  const btn = document.createElement('button');
  btn.textContent = '开始旅程';
  btn.style.cssText = 'position:absolute;left:50%;bottom:18%;transform:translateX(-50%);pointer-events:auto;padding:12px 28px;background:none;border:1px solid #fff8;color:#fff;letter-spacing:.4em';
  btn.onclick = () => {
    btn.remove();
    void game.begin();
  };
  root.appendChild(btn);
}
