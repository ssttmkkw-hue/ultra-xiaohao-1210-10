/**
 * Quality management.
 *  - `tier` is a coarse capability class chosen once (0 = phone / weak GPU, 1 = mid, 2 = desktop GPU).
 *    Scenes use it to pick step counts, instance counts, shadow features, etc.
 *  - `scale` is a continuously adapted render-resolution factor that keeps frame time in budget.
 */
export type Tier = 0 | 1 | 2;

export class Quality {
  tier: Tier = 2;
  /** User override: 'auto' adapts. */
  mode: 'auto' | 'low' | 'medium' | 'high' = 'auto';
  /** Effective device pixel ratio cap. */
  maxDpr = 2;
  /** Dynamic resolution factor multiplied on top of dpr (0.5..1). */
  scale = 1;
  isMobile = false;
  isSoftware = false;
  /** Listeners notified when the effective resolution or tier changes. */
  onChange: (() => void) | null = null;

  private acc = 0;
  private frames = 0;
  private cool = 0;
  /** dev/testing: freeze adaptation */
  locked = false;

  detect(gl: WebGLRenderingContext | WebGL2RenderingContext) {
    const ua = navigator.userAgent;
    this.isMobile = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|MicroMessenger/i.test(ua) || (navigator.maxTouchPoints > 1 && /Mac/.test(ua));
    let renderer = '';
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
    } catch {
      /* ignore */
    }
    this.isSoftware = /SwiftShader|llvmpipe|Software/i.test(renderer);
    const mem = (navigator as any).deviceMemory as number | undefined;
    const cores = navigator.hardwareConcurrency || 4;

    let tier: Tier = 2;
    if (this.isMobile) {
      tier = 1;
      if ((mem && mem <= 4) || cores <= 4 || /Mali-(4|T|G5|G7[12])|Adreno \(TM\) [3-5]\d\d|PowerVR/i.test(renderer)) tier = 0;
      if (/Apple (A1[5-9]|M\d)|Adreno \(TM\) 7[3-9]\d|Mali-G7[1-9]\d|Immortalis/i.test(renderer)) tier = 1;
    } else if (/Intel.*(HD|UHD) Graphics [2-6]\d\d\b/i.test(renderer)) {
      tier = 1;
    }
    if (this.isSoftware) tier = 0;
    this.applyMode(tier);
  }

  private autoTier: Tier = 2;
  private applyMode(autoTier?: Tier) {
    if (autoTier !== undefined) this.autoTier = autoTier;
    if (this.mode === 'auto') this.tier = this.autoTier;
    else this.tier = this.mode === 'low' ? 0 : this.mode === 'medium' ? 1 : 2;
    this.maxDpr = this.tier === 0 ? 1.5 : 2;
    this.scale = this.tier === 0 ? 0.85 : 1;
  }

  setMode(mode: Quality['mode']) {
    if (this.locked) return;
    this.mode = mode;
    this.applyMode();
    this.onChange?.();
  }

  get pixelRatio() {
    return Math.min(window.devicePixelRatio || 1, this.maxDpr) * this.scale;
  }

  /** Call once per frame with the real frame delta (seconds). */
  tick(dt: number) {
    if (this.locked || this.mode === 'high') return;
    if (dt > 0.25) return; // tab switch / hitch
    this.acc += dt;
    this.frames++;
    if (this.cool > 0) {
      this.cool -= dt;
      this.acc = 0;
      this.frames = 0;
      return;
    }
    if (this.acc < 1.2) return;
    const avg = this.acc / this.frames;
    this.acc = 0;
    this.frames = 0;
    const min = this.tier === 0 ? 0.5 : 0.6;
    let next = this.scale;
    if (avg > 1 / 40) next = Math.max(min, this.scale - (avg > 1 / 24 ? 0.15 : 0.08));
    else if (avg < 1 / 57 && this.scale < 1) next = Math.min(1, this.scale + 0.05);
    if (Math.abs(next - this.scale) > 0.001) {
      this.scale = next;
      this.cool = 1.5;
      this.onChange?.();
    }
  }
}
