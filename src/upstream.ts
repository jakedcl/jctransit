type Entry = { at: number; value: unknown };
const saved = new Map<string, Entry>();
const pending = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 300;

/** Keeps a result in memory for `ttl` ms and shares one request between riders who ask at once. */
export async function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = saved.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as T;
  const running = pending.get(key);
  if (running) return running as Promise<T>;
  const job = load()
    .then((value) => {
      saved.delete(key);
      saved.set(key, { at: Date.now(), value });
      if (saved.size > MAX_ENTRIES) saved.delete(saved.keys().next().value!);
      return value;
    })
    .finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

export async function get(url: string, edgeTtl: number): Promise<Response> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; JCTransit)" },
    signal: AbortSignal.timeout(8000),
    cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": edgeTtl, "300-599": 0 } },
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname} returned ${res.status}`);
  return res;
}
