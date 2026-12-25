import { hostUse, type HostSample } from '@/core/host';
import { TURN_SCHEMA, type TurnRequest } from './protocol';

/**
 * Live director for the hosted preview: the hosting page asks Claude on the viewer's own account,
 * after they agree. There is no key anywhere in the game. The answer is as untrusted as any other.
 */
export class HostedAdapter {
  private sample: HostSample | null = null;
  private refused = false;
  private asked = false;

  async status(): Promise<{ live: boolean; provider: string }> {
    if (!this.refused) this.sample ??= await hostUse<HostSample>('sample');
    return this.sample && !this.refused ? { live: true, provider: 'Claude，使用你自己的账号额度' } : { live: false, provider: 'none' };
  }

  async turn(req: TurnRequest): Promise<unknown> {
    if (!this.sample) throw new Error('no host model');
    const { SYSTEM, userMessage } = await import('../../server/prompt.mjs');
    const prompt = `${SYSTEM}\n\nJSON 结构（JSON Schema）：\n${JSON.stringify(TURN_SCHEMA)}\n\n${userMessage(req)}`;
    // the first call waits for the viewer to answer a consent dialog
    const signal = AbortSignal.timeout(this.asked ? 30000 : 90000);
    try {
      const turn = await this.sample.json(prompt, { signal, cache: false, modelTier: 'default' });
      this.asked = true;
      return turn;
    } catch (e) {
      if ((e as { code?: string })?.code === 'not_granted') this.refused = true;
      throw e;
    }
  }
}
