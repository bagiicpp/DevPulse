type Entry = { expires: number; value: Promise<unknown> }

const entries = new Map<string, Entry>()

/** Returns the cached value for key, or loads it again once ttl ms have passed. */
export function cached<T extends object>(key: string, ttl: number, load: () => Promise<T>): Promise<T & { fetchedAt: string }> {
  const now = Date.now()
  const hit = entries.get(key)
  if (hit && hit.expires > now) return hit.value as Promise<T & { fetchedAt: string }>
  // Storing the promise lets concurrent requests share one upstream call.
  const value = load().then((data) => ({ ...data, fetchedAt: new Date().toISOString() }))
  value.catch(() => entries.get(key)?.value === value && entries.delete(key))
  entries.delete(key)
  // shortcut: drop the oldest key past 500 entries, use an LRU library if traffic grows.
  if (entries.size >= 500) entries.delete(entries.keys().next().value!)
  entries.set(key, { expires: now + ttl, value })
  return value
}
