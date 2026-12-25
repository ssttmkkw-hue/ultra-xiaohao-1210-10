/**
 * Optional services of the page that hosts the game (a claude.ai artifact preview offers some).
 * On an ordinary web server none of this exists: every lookup resolves null and nothing changes.
 */
interface HostPage { use(name: string): Promise<unknown> }

export interface HostDownloads { save(o: { filename: string; data: Blob }): Promise<unknown> }
export interface HostSample { json(input: string, opts?: { signal?: AbortSignal; cache?: boolean; modelTier?: 'quick' | 'default' | 'complex' }): Promise<unknown> }

const page = () => (window as unknown as { claude?: HostPage }).claude;
const cache = new Map<string, Promise<unknown>>();

export const hosted = () => typeof page()?.use === 'function';

export function hostUse<T>(name: string): Promise<T | null> {
  if (!hosted()) return Promise.resolve(null);
  let p = cache.get(name);
  if (!p) cache.set(name, (p = Promise.resolve(page()!.use(name)).catch(() => null)));
  return p as Promise<T | null>;
}
