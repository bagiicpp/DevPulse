import type { Request, Response } from "express"
import type { Auth } from "./auth.ts"
import { cached } from "./cache.ts"
import { GitHubStatusError, githubData, repositoryName, writeGitHubError } from "./github.ts"
import { sendError } from "./http.ts"

type GitHubRepository = { stargazers_count: number; forks_count: number; open_issues_count: number; pushed_at: string; default_branch: string }
type GitHubCommit = { sha: string; html_url: string; commit: { message: string; author: { name: string; date: string } | null }; author: { login: string } | null }
type GitHubRun = { id: number; name: string; status: string; conclusion: string | null; head_branch: string; created_at: string; html_url: string }

/** Empty and Actions-less repositories answer 409/404; treat them as no data. */
async function listOrEmpty<T>(load: Promise<T>, empty: T) {
  try {
    return await load
  } catch (error) {
    if (error instanceof GitHubStatusError && (error.status === 404 || error.status === 409)) return empty
    throw error
  }
}

async function loadActivity(repository: string, token: string) {
  const base = "/repos/" + repository
  const repo = await githubData<GitHubRepository>(base, token)
  const [commits, runs] = await Promise.all([
    listOrEmpty(githubData<GitHubCommit[]>(`${base}/commits?per_page=30`, token), []),
    listOrEmpty(githubData<{ workflow_runs: GitHubRun[] }>(`${base}/actions/runs?per_page=10`, token), { workflow_runs: [] }),
  ])
  return {
    repository,
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    openIssues: repo.open_issues_count,
    pushedAt: repo.pushed_at,
    defaultBranch: repo.default_branch,
    commits: commits.map((c) => ({
      sha: c.sha.slice(0, 7),
      message: c.commit.message.split("\n")[0],
      author: c.author?.login ?? c.commit.author?.name ?? "unknown",
      date: c.commit.author?.date ?? "",
      url: c.html_url,
    })),
    runs: runs.workflow_runs.map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      conclusion: r.conclusion,
      branch: r.head_branch,
      createdAt: r.created_at,
      url: r.html_url,
    })),
  }
}

export async function activityHandler(auth: Auth, req: Request, res: Response) {
  const repository = typeof req.query.repository === "string" ? req.query.repository.trim() : ""
  if (!repositoryName.test(repository)) return sendError(res, 400, "Use owner/repository")
  const session = auth.currentSession(req)
  // Key by user so one person's private repository data is never served to another.
  const key = `activity:${session?.user.login ?? "guest"}:${repository.toLowerCase()}`
  try {
    res.json(await cached(key, 10 * 60_000, () => loadActivity(repository, session?.token ?? "")))
  } catch (error) {
    writeGitHubError(res, error)
  }
}
