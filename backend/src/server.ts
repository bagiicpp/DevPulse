import "./env.ts"
import express, { type ErrorRequestHandler, type Request, type Response } from "express"
import { activityHandler } from "./activity.ts"
import { Auth } from "./auth.ts"
import { newAIClient } from "./ai.ts"
import { downloadsHandler } from "./downloads.ts"
import { broadcast, consumeEvents, eventsHandler } from "./events.ts"
import { fetchRepository, repositories, repositoryName, writeGitHubError } from "./github.ts"
import { requestSignal, sendError } from "./http.ts"
import { ictHandler } from "./ict.ts"
import { qualityHandler } from "./quality.ts"
import { questionsHandler } from "./questions.ts"

const auth = new Auth(process.env.APP_URL, process.env.GITHUB_CLIENT_ID, process.env.GITHUB_CLIENT_SECRET)
const analyze = newAIClient()

async function chatHandler(req: Request, res: Response) {
  const repository = typeof req.body?.repository === "string" ? req.body.repository.trim() : ""
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : ""
  if (!repositoryName.test(repository) || !question) return sendError(res, 400, "Use owner/repository and provide a question")
  const session = auth.currentSession(req)
  const origin = req.headers.origin
  if (session?.token && origin && origin !== auth.origin) return sendError(res, 403, "Invalid request origin")
  const signal = requestSignal(res)
  let context
  try {
    context = await fetchRepository(repository, session?.token ?? "", signal)
  } catch (error) {
    return writeGitHubError(res, error)
  }
  try {
    res.json(await analyze(context, question, signal))
  } catch (error) {
    console.log(`LLM error: ${(error as Error).message}`)
    sendError(res, 502, "AI service could not generate a response. Please try again.")
  }
}

/** JSON body for any content type, with this route's own error messages. */
function jsonBody(limit: number, tooLarge: string, invalid: string) {
  const onError: ErrorRequestHandler = (error, _req, res, next) => {
    if (error.type === "entity.too.large") return sendError(res, 413, tooLarge)
    if (error.type === "entity.parse.failed") return sendError(res, 400, invalid)
    if (error.status >= 400 && error.status < 500) return sendError(res, 400, "Could not read request")
    next(error)
  }
  return [express.json({ limit, type: () => true }), onError]
}

const methodNotAllowed = (_req: Request, res: Response) => {
  res.set("Allow", "POST")
  sendError(res, 405, "Method not allowed")
}

const app = express()
app.disable("x-powered-by")
app.use("/api", (_req, res, next) => {
  res.set("Cache-Control", "no-store")
  next()
})
auth.register(app)
app.get("/api/repositories", (req, res) => repositories(auth, req, res))
app.get("/api/activity", (req, res) => activityHandler(auth, req, res))
app.get("/api/ict", ictHandler)
app.get("/api/downloads", downloadsHandler)
app.get("/api/questions", questionsHandler)
app.get("/api/events", eventsHandler(auth))
app.post("/api/chat", jsonBody(16 << 10, "Request must be at most 16 KiB", "Invalid JSON"), chatHandler)
app.all("/api/chat", methodNotAllowed)
app.post("/api/analysis", jsonBody(4096, "Request must be at most 4 KiB", "Use owner/repository"), (req: Request, res: Response) => qualityHandler(auth, req, res))
app.all("/api/analysis", methodNotAllowed)

consumeEvents(broadcast)

const port = process.env.PORT || "8080"
app.listen(Number(port), (error) => {
  if (error) throw error
  console.log(`DevPulse backend running on http://localhost:${port}`)
})
