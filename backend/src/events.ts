import amqp, { type Channel } from "amqplib"
import type { Request, Response } from "express"
import { githubLogin, type Auth } from "./auth.ts"
import { repositoryName } from "./github.ts"

export const eventsQueue = "devpulse.events"

/** user is the GitHub login that ran the scan, or "" for a guest (public repositories only). */
export type AnalysisEvent = {
  type: "analysis.finished" | "analysis.failed"
  repository: string
  user: string
  at: string
  commit?: string
  files?: number
  findings?: number
  message?: string
}

/** Opens a channel on the shared queue; onClose runs once if the connection drops later. */
async function openChannel(onClose: () => void) {
  const connection = await amqp.connect(process.env.RABBITMQ_URL?.trim() || "amqp://devpulse:devpulse@localhost")
  connection.on("error", () => {}) // an unhandled "error" event would crash the process; "close" follows it
  connection.on("close", onClose)
  try {
    const channel = await connection.createChannel()
    await channel.assertQueue(eventsQueue, { durable: true })
    return channel
  } catch (error) {
    connection.off("close", onClose)
    await connection.close().catch(() => {})
    throw error
  }
}

let publisher: Promise<Channel> | undefined

/** Publisher side (quality worker). Never throws: a missing broker only drops the notification, not the scan. */
export async function publishEvent(event: AnalysisEvent) {
  try {
    publisher ??= openChannel(() => (publisher = undefined))
    const channel = await publisher
    channel.sendToQueue(eventsQueue, Buffer.from(JSON.stringify(event)), { persistent: true, contentType: "application/json" })
  } catch (error) {
    publisher = undefined
    console.log(`Event bus unavailable, event dropped: ${(error as Error).message}`)
  }
}

export function parseEvent(text: string): AnalysisEvent | undefined {
  let value: Partial<Record<keyof AnalysisEvent, unknown>>
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  const optional = (key: keyof AnalysisEvent, type: string) => value[key] === undefined || typeof value[key] === type
  if (value?.type !== "analysis.finished" && value?.type !== "analysis.failed") return undefined
  if (typeof value.repository !== "string" || !repositoryName.test(value.repository)) return undefined
  if (typeof value.user !== "string" || (value.user !== "" && !githubLogin.test(value.user))) return undefined
  if (typeof value.at !== "string" || !optional("commit", "string") || !optional("files", "number") || !optional("findings", "number") || !optional("message", "string")) return undefined
  return value as AnalysisEvent
}

/** Consumer side (HTTP backend): one message at a time, acknowledged after delivery; reconnects every 5 s. */
export function consumeEvents(onEvent: (event: AnalysisEvent) => void) {
  let retrying = false
  const retry = () => {
    if (retrying) return
    retrying = true
    setTimeout(() => consumeEvents(onEvent), 5000)
  }
  openChannel(retry)
    .then(async (channel) => {
      await channel.prefetch(1)
      await channel.consume(eventsQueue, (message) => {
        if (!message) return retry() // the broker cancelled this consumer
        const event = parseEvent(message.content.toString("utf8"))
        if (!event) return channel.nack(message, false, false)
        onEvent(event)
        channel.ack(message)
      })
      console.log(`Consuming events from RabbitMQ queue ${eventsQueue}`)
    })
    .catch((error) => {
      console.log(`RabbitMQ unavailable (${(error as Error).message}), retrying in 5 s`)
      retry()
    })
}

type Listener = { res: Response; login: string }
const listeners = new Set<Listener>()

/** Signed-in users see only their own scans; guest scans cover public repositories and go to everyone. */
export const canSee = (login: string, event: AnalysisEvent) => event.user === "" || event.user === login

export function broadcast(event: AnalysisEvent) {
  for (const listener of listeners) {
    if (canSee(listener.login, event)) listener.res.write(`data: ${JSON.stringify(event)}\n\n`)
  }
}

/** GET /api/events: Server-Sent Events stream of analysis events for this browser's session. */
export function eventsHandler(auth: Auth) {
  return (req: Request, res: Response) => {
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" })
    res.flushHeaders()
    const listener = { res, login: auth.currentSession(req)?.user.login ?? "" }
    listeners.add(listener)
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000)
    res.on("close", () => {
      clearInterval(ping)
      listeners.delete(listener)
    })
  }
}
