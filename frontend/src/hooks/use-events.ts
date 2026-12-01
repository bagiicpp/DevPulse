import { useEffect, useState } from "react"
import { toast } from "sonner"

/** Mirrors AnalysisEvent in backend/src/events.ts. */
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

/** Listens to RabbitMQ events relayed by the backend over Server-Sent Events; keeps the latest 10. */
export function useEvents(login: string | undefined) {
  const [events, setEvents] = useState<AnalysisEvent[]>([])
  useEffect(() => {
    // Reconnects when the signed-in user changes, so the backend filters for the right account.
    const source = new EventSource("/api/events")
    source.onmessage = (message) => {
      let event: AnalysisEvent
      try {
        event = JSON.parse(message.data)
      } catch {
        return
      }
      setEvents((previous) => [event, ...previous].slice(0, 10))
      if (event.type === "analysis.finished") {
        toast.success(`Analysis finished: ${event.repository}`, {
          description: `${event.files ?? 0} files scanned, ${event.findings ?? 0} findings.`,
        })
      } else {
        toast.error(`Analysis failed: ${event.repository}`, { description: event.message })
      }
    }
    return () => source.close()
  }, [login])
  return events
}
