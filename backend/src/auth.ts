import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import type { Express, Request, Response } from "express"
import { readLimited, sendError } from "./http.ts"

const sessionCookie = "devpulse_session"
const stateCookie = "devpulse_oauth_state"
export const githubLogin = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/

export type GitHubUser = { id: number; login: string; name: string }
type Session = { user: GitHubUser; token: string; expires: number }

const randomText = (bytes: number) => randomBytes(bytes).toString("base64url")

function readCookie(req: Request, name: string) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const index = part.indexOf("=")
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim()
  }
  return undefined
}

async function githubJSON<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(10_000) })
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new Error(`GitHub returned status ${response.status}`)
  }
  const body = await readLimited(response, 1 << 20)
  if (body.length > 1 << 20) throw new Error("GitHub response exceeds 1 MiB")
  return JSON.parse(body.toString("utf8"))
}

export class Auth {
  origin: string
  clientID: string
  clientSecret: string
  // shortcut: sessions live in one server's memory, use shared storage before running multiple instances.
  attempts = new Map<string, { verifier: string; expires: number }>()
  sessions = new Map<string, Session>()

  constructor(origin: string | undefined, clientID = "", clientSecret = "") {
    origin ||= "http://localhost:5173"
    let url: URL
    try {
      url = new URL(origin)
    } catch {
      throw new Error("APP_URL must be an origin such as http://localhost:5173")
    }
    if (!url.host || url.username || url.password || url.search || url.hash || url.pathname !== "/" || /[?#]$/.test(origin)) {
      throw new Error("APP_URL must be an origin such as http://localhost:5173")
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
      throw new Error("APP_URL requires HTTPS except on localhost")
    }
    this.origin = origin.replace(/\/+$/, "")
    this.clientID = clientID
    this.clientSecret = clientSecret
  }

  register(app: Express) {
    app.get("/api/auth/session", (req, res) => this.session(req, res))
    app.get("/api/auth/github", (req, res) => this.start(req, res))
    app.get("/api/auth/github/callback", (req, res) => this.callback(req, res))
    app.post("/api/auth/logout", (req, res) => this.logout(req, res))
  }

  configured() {
    return this.clientID !== "" && this.clientSecret !== ""
  }

  currentSession(req: Request): Session | undefined {
    const id = readCookie(req, sessionCookie)
    if (id === undefined) return undefined
    const session = this.sessions.get(id)
    if (!session || Date.now() >= session.expires) {
      this.sessions.delete(id)
      return undefined
    }
    return session
  }

  cookie(res: Response, name: string, value: string, ageSeconds: number) {
    const options = {
      path: name === stateCookie ? "/api/auth/github" : "/",
      httpOnly: true,
      secure: this.origin.startsWith("https://"),
      sameSite: "lax" as const,
    }
    if (ageSeconds < 0) res.clearCookie(name, options)
    else res.cookie(name, value, { ...options, maxAge: ageSeconds * 1000 })
  }

  session(req: Request, res: Response) {
    let user: GitHubUser | null = null
    if (readCookie(req, sessionCookie) !== undefined) {
      const session = this.currentSession(req)
      if (session) user = session.user
      else this.cookie(res, sessionCookie, "", -1)
    }
    res.json({ user, githubConfigured: this.configured() })
  }

  start(_req: Request, res: Response) {
    if (!this.configured()) return res.redirect(302, this.origin + "/login?error=not_configured")
    const state = randomText(16)
    const verifier = randomText(32)
    const now = Date.now()
    for (const [key, attempt] of this.attempts) if (now >= attempt.expires) this.attempts.delete(key)
    for (const [key, session] of this.sessions) if (now >= session.expires) this.sessions.delete(key)
    this.attempts.set(state, { verifier, expires: now + 10 * 60_000 })
    this.cookie(res, stateCookie, state, 600)
    const query = new URLSearchParams({
      client_id: this.clientID,
      redirect_uri: this.origin + "/api/auth/github/callback",
      state,
      scope: "repo",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    })
    res.redirect(302, "https://github.com/login/oauth/authorize?" + query)
  }

  async callback(req: Request, res: Response) {
    res.set("Referrer-Policy", "no-referrer")
    const fail = (reason: string) => res.redirect(302, this.origin + "/login?error=" + reason)
    const cookie = readCookie(req, stateCookie)
    this.cookie(res, stateCookie, "", -1)
    const param = (key: string) => (typeof req.query[key] === "string" ? req.query[key] : "")
    const state = param("state")
    if (cookie === undefined || state === "" || cookie.length !== state.length || !timingSafeEqual(Buffer.from(cookie), Buffer.from(state))) {
      return fail("invalid_state")
    }
    const attempt = this.attempts.get(state)
    this.attempts.delete(state)
    if (!attempt || Date.now() >= attempt.expires) return fail("invalid_state")
    if (param("error")) return fail("denied")
    const code = param("code")
    if (!code || !this.configured()) return fail("failed")

    let token: { access_token?: string; expires_in?: number }
    try {
      token = await githubJSON("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          client_id: this.clientID,
          client_secret: this.clientSecret,
          code,
          redirect_uri: this.origin + "/api/auth/github/callback",
          code_verifier: attempt.verifier,
        }),
      })
    } catch {
      token = {}
    }
    if (!token.access_token) {
      console.log("GitHub token exchange failed")
      return fail("failed")
    }
    let user: Partial<GitHubUser> = {}
    try {
      user = await githubJSON("https://api.github.com/user", {
        headers: { Authorization: "Bearer " + token.access_token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10" },
      })
    } catch {
      // Handled by the identity check below.
    }
    if (!Number.isInteger(user.id) || user.id! <= 0 || typeof user.login !== "string" || !githubLogin.test(user.login)) {
      console.log("GitHub identity verification failed")
      return fail("failed")
    }
    const id = randomText(32)
    let lifetime = 8 * 60 * 60
    if (token.expires_in && token.expires_in > 0 && token.expires_in < lifetime) lifetime = token.expires_in
    const old = readCookie(req, sessionCookie)
    if (old !== undefined) this.sessions.delete(old)
    this.sessions.set(id, {
      user: { id: user.id!, login: user.login, name: typeof user.name === "string" ? user.name : "" },
      token: token.access_token,
      expires: Date.now() + lifetime * 1000,
    })
    this.cookie(res, sessionCookie, id, lifetime)
    res.redirect(302, this.origin + "/dashboard")
  }

  logout(req: Request, res: Response) {
    if (req.headers.origin !== this.origin) return sendError(res, 403, "Invalid request origin")
    const id = readCookie(req, sessionCookie)
    if (id !== undefined) this.sessions.delete(id)
    this.cookie(res, sessionCookie, "", -1)
    res.status(204).end()
  }
}
