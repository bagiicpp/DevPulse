import { isRepositoryName, readDefaultRepository } from "./preferences"

export type WatchEntry = { repository: string; pypiPackage: string; soTag: string }

const key = "devpulse.watchlist"
export const isPackageName = (value: string) => /^[A-Za-z0-9]([A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/.test(value)
export const isTagName = (value: string) => /^[a-z0-9+#.-]{1,35}$/.test(value)

/** Suggests the package and tag from the repository name; both can be edited. */
export function defaultEntry(repository: string): WatchEntry {
  const name = repository.split("/")[1] ?? ""
  return { repository, pypiPackage: name, soTag: name.toLowerCase() }
}

export function readWatchlist(): WatchEntry[] {
  try {
    const stored = localStorage.getItem(key)
    if (stored === null) {
      const repository = readDefaultRepository()
      return repository ? [defaultEntry(repository)] : []
    }
    const list: unknown = JSON.parse(stored)
    return Array.isArray(list)
      ? list.filter((e): e is WatchEntry => isRepositoryName(e?.repository) && typeof e.pypiPackage === "string" && typeof e.soTag === "string")
      : []
  } catch {
    return []
  }
}

export function saveWatchlist(list: WatchEntry[]) {
  localStorage.setItem(key, JSON.stringify(list))
}
