import type { Request, Response } from "express"
import { readLimited, sendError } from "./http.ts"
import type { Auth } from "./auth.ts"

export const repositoryName = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/

export type Repository = {
  full_name: string
  description: string
  private: boolean
  default_branch: string
}

export type RepositoryContext = {
  repository: string
  ref: string
  files: string[]
  filesTruncated: boolean
  readme: string
  readmeTruncated: boolean
}

export class GitHubStatusError extends Error {
  status: number
  constructor(status: number) {
    super(`GitHub returned status ${status}`)
    this.status = status
  }
}

function withTimeout(ms: number, signal?: AbortSignal) {
  return signal ? AbortSignal.any([AbortSignal.timeout(ms), signal]) : AbortSignal.timeout(ms)
}

// Only fixed GitHub API paths are accepted; never follow repository-provided URLs.
export async function githubGet(path: string, token: string, accept: string, limit: number, signal?: AbortSignal) {
  const headers: Record<string, string> = { Accept: accept, "X-GitHub-Api-Version": "2026-03-10" }
  if (token) headers.Authorization = "Bearer " + token
  const response = await fetch("https://api.github.com" + path, { headers, redirect: "manual", signal: withTimeout(10_000, signal) })
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new GitHubStatusError(response.status)
  }
  return readLimited(response, limit)
}

export async function githubData<T>(path: string, token: string, signal?: AbortSignal): Promise<T> {
  const limit = 8 << 20
  const body = await githubGet(path, token, "application/vnd.github+json", limit, signal)
  if (body.length > limit) throw new Error("GitHub response exceeds 8 MiB")
  return JSON.parse(body.toString("utf8"))
}

export function githubError(error: unknown) {
  console.log(`Repository retrieval failed: ${error}`)
  const status = error instanceof GitHubStatusError ? error.status : 0
  if (status === 401) return { status: 401, message: "GitHub access expired. Sign out and sign in again." }
  if (status === 404) return { status: 404, message: "Repository not found or not accessible. For private repositories, sign in again and grant repository access." }
  if (status === 403 || status === 429) return { status: 503, message: "GitHub denied access or its rate limit was reached. Check repository permissions or try again later." }
  return { status: 502, message: "Could not retrieve repository data from GitHub. Please try again." }
}

export function writeGitHubError(res: Response, error: unknown) {
  const { status, message } = githubError(error)
  sendError(res, status, message)
}

export async function repositories(auth: Auth, req: Request, res: Response) {
  const session = auth.currentSession(req)
  if (!session?.token) return sendError(res, 401, "Sign in with GitHub to select your repositories.")
  let page = 1
  const value = req.query.page
  if (value !== undefined) {
    page = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN
    if (!(page >= 1 && page <= 10000)) return sendError(res, 400, "Invalid page")
  }
  try {
    const list = await githubData<Repository[]>(`/user/repos?sort=updated&per_page=100&page=${page}`, session.token)
    res.json(list.map((r) => ({ full_name: r.full_name ?? "", description: r.description ?? "", private: !!r.private, default_branch: r.default_branch ?? "" })))
  } catch (error) {
    writeGitHubError(res, error)
  }
}

export async function fetchRepository(name: string, token: string, signal?: AbortSignal): Promise<RepositoryContext> {
  const result: RepositoryContext = { repository: name, ref: "", files: [], filesTruncated: false, readme: "", readmeTruncated: false }
  const base = "/repos/" + name
  const repository = await githubData<Repository>(base, token, signal)
  if (!repository.default_branch) throw new Error("GitHub returned no default branch")
  type Tree = { sha?: string; truncated?: boolean; tree?: { path: string; type: string }[] }
  let tree: Tree
  try {
    tree = await githubData<Tree>(`${base}/git/trees/${encodeURIComponent(repository.default_branch)}?recursive=1`, token, signal)
  } catch (error) {
    if (error instanceof GitHubStatusError && error.status === 409) return result // GitHub reports an empty repository as 409.
    throw error
  }
  if (!tree.sha) throw new Error("GitHub returned no tree reference")
  result.ref = repository.default_branch
  result.filesTruncated = !!tree.truncated
  let pathBytes = 0
  // shortcut: cap prompt context for coursework, add chunked analysis if larger repositories need complete coverage.
  for (const entry of tree.tree ?? []) {
    if (entry.type !== "blob") continue
    const size = Buffer.byteLength(entry.path)
    if (result.files.length >= 1000 || pathBytes + size > 64 << 10) {
      result.filesTruncated = true
      break
    }
    result.files.push(entry.path)
    pathBytes += size
  }
  const readmeLimit = 64 << 10
  let body: Buffer
  try {
    body = await githubGet(`${base}/readme?ref=${encodeURIComponent(result.ref)}`, token, "application/vnd.github.raw+json", readmeLimit, signal)
  } catch (error) {
    if (error instanceof GitHubStatusError && error.status === 404) return result
    throw error
  }
  result.readmeTruncated = body.length > readmeLimit
  // Drop invalid UTF-8 (including a character cut at the limit) instead of passing replacement characters on.
  result.readme = new TextDecoder().decode(body.subarray(0, readmeLimit)).replaceAll("�", "")
  return result
}
