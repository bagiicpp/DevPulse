import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { callPipe, PipeUnavailableError, servePipe } from "./pipe.ts"

const dir = await mkdtemp(join(tmpdir(), "devpulse-pipe-test-"))
after(() => rm(dir, { recursive: true, force: true }))
const pipe = (name: string) => (process.platform === "win32" ? `\\\\.\\pipe\\devpulse-test-${name}-${process.pid}` : join(dir, name))
const signal = () => new AbortController().signal

test("round trip returns the handler reply, including multi-byte text", async () => {
  const server = servePipe(pipe("echo"), async (request) => ({ status: 200, report: request }))
  try {
    const request = { repository: "owner/repo", token: "", note: "čšž ✓".repeat(2000) }
    assert.deepEqual(await callPipe(pipe("echo"), request, signal()), { status: 200, report: request })
  } finally {
    server.close()
  }
})

test("oversized requests get a 400 reply", async () => {
  const server = servePipe(pipe("big"), async () => ({ status: 200 }))
  try {
    assert.equal((await callPipe(pipe("big"), { note: "x".repeat(20 << 10) }, signal())).status, 400)
  } finally {
    server.close()
  }
})

test("retries until a late server starts", async () => {
  let server: ReturnType<typeof servePipe> | undefined
  setTimeout(() => (server = servePipe(pipe("late"), async () => ({ status: 200, report: "ok" }))), 500)
  assert.equal((await callPipe(pipe("late"), {}, signal())).report, "ok")
  server?.close()
})

test("reports an unavailable server after the retry window", async () => {
  await assert.rejects(callPipe(pipe("missing"), {}, signal(), 600), PipeUnavailableError)
})

test("aborting the client cancels the server handler", async () => {
  let cancelled!: () => void
  const handlerCancelled = new Promise<void>((resolve) => (cancelled = resolve))
  const server = servePipe(pipe("abort"), (_request, handlerSignal) => {
    handlerSignal.addEventListener("abort", () => cancelled())
    return new Promise(() => {})
  })
  const controller = new AbortController()
  const call = callPipe(pipe("abort"), {}, controller.signal)
  setTimeout(() => controller.abort(), 200)
  await assert.rejects(call)
  await handlerCancelled
  server.close()
})
