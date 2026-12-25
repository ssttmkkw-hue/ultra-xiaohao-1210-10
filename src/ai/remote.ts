import type { TurnRequest } from './protocol';

/** Talks to our own server, which holds the key. The browser never sees a credential. */
export class RemoteAdapter {
  constructor(private base = '') {}

  async status(): Promise<{ live: boolean; provider: string }> {
    try {
      const r = await fetch(`${this.base}/api/ai/status`, { signal: AbortSignal.timeout(4000), cache: 'no-store' });
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return { live: false, provider: 'none' };
      const j = await r.json();
      return { live: j?.live === true, provider: typeof j?.provider === 'string' ? j.provider.slice(0, 40) : 'none' };
    } catch {
      return { live: false, provider: 'none' };
    }
  }

  /** Returns the untrusted turn; throws on any transport or upstream failure. */
  async turn(req: TurnRequest): Promise<unknown> {
    const r = await fetch(`${this.base}/api/ai/turn`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req), signal: AbortSignal.timeout(22000) });
    if (!r.ok) throw new Error(`ai ${r.status}`);
    return (await r.json())?.turn;
  }
}
