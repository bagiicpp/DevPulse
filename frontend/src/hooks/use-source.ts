import axios from "axios"
import { useEffect, useState } from "react"
import { requestError } from "@/lib/analysis"

export type Source<T> = { url: string | null; data?: T & { fetchedAt: string }; error?: string; reload: () => void }

/** Loads url from the backend; the server caches each external source for its own interval. */
export function useSource<T>(url: string | null): Source<T> {
  const [result, setResult] = useState<{ url: string; data?: T & { fetchedAt: string }; error?: string }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    axios.get<T & { fetchedAt: string }>(url, { signal: controller.signal, timeout: 30_000 }).then(
      ({ data }) => setResult({ url, data }),
      (error) => { if (!controller.signal.aborted) setResult({ url, error: requestError(error) }) },
    )
    return () => controller.abort()
  }, [url, attempt])
  // Results for a previous url (or a reload in progress) count as loading.
  const current = result?.url === url ? result : undefined
  return {
    url,
    data: current?.data,
    error: current?.error,
    reload: () => {
      setResult(undefined)
      setAttempt((n) => n + 1)
    },
  }
}
