import net from "node:net"
import { unlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

export type PipeReply = { status: number; report?: unknown; message?: string }

const maxRequest = 16 << 10
const maxReply = 2 << 20
const retryCodes = ["ENOENT", "ECONNREFUSED", "EAGAIN"]

export class PipeUnavailableError extends Error {}

/** Windows named pipe or Unix-domain socket path; Node's net module serves both. */
export function qualityPipe() {
  return process.env.QUALITY_PIPE?.trim() || (process.platform === "win32" ? "\\\\.\\pipe\\devpulse-quality" : join(tmpdir(), "devpulse-quality.sock"))
}

/** Reads one newline-terminated JSON message, rejecting oversized or malformed input. */
function readLine(socket: net.Socket, limit: number) {
  return new Promise<unknown>((resolve, reject) => {
    let buffered = ""
    socket.setEncoding("utf8") // decodes multi-byte characters split across chunks
    const onData = (chunk: string) => {
      buffered += chunk
      const end = buffered.indexOf("\n")
      if (end < 0 && buffered.length <= limit) return
      socket.off("data", onData).off("close", onClose)
      if (end < 0 || end > limit) return reject(new Error("Pipe message too large"))
      try {
        resolve(JSON.parse(buffered.slice(0, end)))
      } catch {
        reject(new Error("Pipe message is not valid JSON"))
      }
    }
    const onClose = () => reject(new Error("Pipe closed before a reply"))
    socket.on("data", onData).once("close", onClose)
  })
}

export function servePipe(path: string, handler: (request: unknown, signal: AbortSignal) => Promise<PipeReply>) {
  const server = net.createServer((socket) => {
    const cancelled = new AbortController()
    socket.on("error", () => {}).once("close", () => cancelled.abort())
    readLine(socket, maxRequest)
      .then((request) => handler(request, cancelled.signal), () => ({ status: 400, message: "Invalid pipe request" }))
      .then((reply) => socket.end(JSON.stringify(reply) + "\n"))
      .catch((error) => {
        console.log(`Pipe handler failed: ${error}`)
        socket.end(JSON.stringify({ status: 500, message: "Quality worker failed." }) + "\n")
      })
  })
  const listen = () => server.listen(path)
  const fail = (message: string) => {
    console.error(message)
    process.exit(1)
  }
  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EADDRINUSE" || process.platform === "win32") return fail(`Could not listen on ${path}: ${error.message}`)
    // A socket file outlives a crashed worker; remove it only if nobody answers.
    const probe = net.connect(path)
    probe.once("connect", () => fail(`Another worker is already listening on ${path}`))
    probe.once("error", () => unlink(path).then(listen, (unlinkError) => fail(`Could not remove stale ${path}: ${unlinkError.message}`)))
  })
  listen()
  return server
}

function connect(path: string, signal: AbortSignal) {
  return new Promise<net.Socket>((resolve, reject) => {
    const socket = net.connect(path)
    const onAbort = () => socket.destroy(new Error("Request cancelled"))
    signal.addEventListener("abort", onAbort, { once: true })
    socket.once("connect", () => resolve(socket))
    socket.once("error", (error) => {
      signal.removeEventListener("abort", onAbort)
      reject(error)
    })
  })
}

/** Sends one request; retries while the server is not running yet, then gives up with PipeUnavailableError. */
export async function callPipe(path: string, request: unknown, signal: AbortSignal, retryFor = 5000): Promise<PipeReply> {
  const deadline = Date.now() + retryFor
  let socket: net.Socket | undefined
  for (let delay = 250; !socket; delay *= 2) {
    try {
      socket = await connect(path, signal)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ""
      if (signal.aborted || !retryCodes.includes(code)) throw error
      if (Date.now() + delay > deadline) throw new PipeUnavailableError(`No server on ${path}`)
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
  try {
    const reply = readLine(socket, maxReply)
    socket.write(JSON.stringify(request) + "\n")
    const value = (await reply) as PipeReply
    if (typeof value?.status !== "number") throw new Error("Invalid pipe reply")
    return value
  } finally {
    socket.destroy()
  }
}
