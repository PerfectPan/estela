/** Full events kept by the inspector: a full output can be megabytes. */
const EVENT_CACHE_SIZE = 20

/**
 * `load` behind a small LRU of `size` promises. A hit moves the entry to the newest end; a
 * failed load is forgotten so the next call retries.
 */
export function createEventCache<T, K = string>(
  load: (item: K) => Promise<T>,
  size = EVENT_CACHE_SIZE,
  keyOf: (item: K) => string = item => String(item),
): (item: K) => Promise<T> {
  const entries = new Map<string, Promise<T>>()
  return item => {
    const key = keyOf(item)
    const found = entries.get(key)
    if (found) {
      entries.delete(key)
      entries.set(key, found)
      return found
    }
    const next = load(item)
    entries.set(key, next)
    next.catch(() => {
      if (entries.get(key) === next) {
        entries.delete(key)
      }
    })
    while (entries.size > size) {
      entries.delete(entries.keys().next().value!)
    }
    return next
  }
}

/**
 * What the Raw tab asks `get-event` for: the selected ids, only while Raw is the open tab.
 * `undefined` makes the resource keep its last result without fetching.
 */
export function rawFetchKey(tab: string, ids: readonly string[]): string | undefined {
  return tab === 'raw' && ids.length > 0 ? ids.join('\0') : undefined
}
