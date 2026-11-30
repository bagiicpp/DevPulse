import type { Response } from "express"

export function sendError(res: Response, status: number, message: string) {
  res.status(status).set("X-Content-Type-Options", "nosniff").type("text/plain; charset=utf-8").send(message + "\n")
}

/** Aborts when the client disconnects before the response is sent. */
export function requestSignal(res: Response) {
  const controller = new AbortController()
  res.on("close", () => {
    if (!res.writableFinished) controller.abort()
  })
  return controller.signal
}

/** Reads at most limit+1 bytes, so callers can detect an oversized body. */
export async function readLimited(response: globalThis.Response, limit: number) {
  const chunks: Uint8Array[] = []
  let size = 0
  if (response.body) {
    for await (const chunk of response.body) {
      chunks.push(chunk)
      size += chunk.length
      if (size > limit) break // leaving the loop cancels the stream
    }
  }
  return Buffer.concat(chunks).subarray(0, limit + 1)
}
