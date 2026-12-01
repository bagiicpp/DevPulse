import { execFile } from "node:child_process"
import { access, constants, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, dirname, join, posix } from "node:path"
import { isUtf8 } from "node:buffer"
import { gunzipSync } from "node:zlib"
import { promisify } from "node:util"
import { Parser } from "tar"
import type { Request, Response } from "express"
import type { Auth } from "./auth.ts"
import { readLimited, requestSignal, sendError } from "./http.ts"
import { GitHubStatusError, githubData, githubError, repositoryName, type Repository } from "./github.ts"
import { callPipe, PipeUnavailableError, qualityPipe, servePipe, type PipeReply } from "./pipe.ts"
import { githubLogin } from "./auth.ts"
import { publishEvent } from "./events.ts"

const qltyVersion = "0.668.0"
const maxArchive = 32 << 20
const maxExpanded = 128 << 20
const maxFile = 512 << 10
const maxSource = 24 << 20
const maxFiles = 2000
const timedOut = "The quality scan timed out. Try a smaller repository."

// shortcut: one scan at a time for this local trial, add a job queue if concurrent use is needed.
let scanning = false

type FileMetric = { path: string; language: string; lines: number; codeLines: number; functions: number; complexity: number; cyclomatic: number }
type QualityLocation = { path: string; startLine: number; endLine: number }
type QualityFinding = { rule: string; level: string; message: string; locations: QualityLocation[] }
type SarifLocation = { physicalLocation?: { artifactLocation?: { uri?: string }; region?: { startLine?: number; endLine?: number; endColumn?: number } } }
type Source = { files: Map<string, number>; skipped: number; limited: boolean }

/** path.Clean semantics: normalized, without a trailing slash. */
function clean(name: string) {
  const normalized = posix.normalize(name)
  return normalized.length > 1 && normalized.endsWith("/") ? normalized.slice(0, -1) : normalized
}

function qualityPath(name: string) {
  if (!name || Buffer.byteLength(name) > 512 || clean(name) !== name || name.startsWith("/") || /[\\\0\r\n]/.test(name)) return false
  const lower = name.toLowerCase()
  const excluded = [".git", ".qlty", "node_modules", "vendor", "dist", "build", "target", "coverage", ".next", "venv", ".venv", "__pycache__", "generated"]
  if (lower.split("/").some((part) => part === ".." || part.startsWith(".env") || excluded.includes(part))) return false
  const base = posix.basename(lower)
  if (["credentials.", "secrets.", "service-account.", "id_rsa", "id_ed25519"].some((prefix) => base.startsWith(prefix))) return false
  if (base.endsWith(".min.js") || base.endsWith(".min.css")) return false
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".")) : ""
  return [".go", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".py", ".rb", ".java", ".kt", ".kts", ".c", ".h", ".cpp", ".cc", ".hpp", ".cs", ".rs", ".php", ".swift", ".scala", ".ex", ".exs", ".erl", ".hrl", ".lua", ".vue", ".svelte"].includes(ext)
}

async function downloadSource(repository: string, commit: string, token: string, dir: string, signal: AbortSignal): Promise<Source> {
  const options = { redirect: "manual" as const, signal: AbortSignal.any([AbortSignal.timeout(30_000), signal]) }
  const url = `https://api.github.com/repos/${repository}/tarball/${commit}`
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10" }
  if (token) headers.Authorization = "Bearer " + token
  const failed = "Could not download the GitHub snapshot. Retry the scan."
  let response = await fetch(url, { ...options, headers }).catch(() => {
    throw new Error(failed)
  })
  if (response.status === 302 || response.status === 307) {
    let location: URL | undefined
    try {
      location = new URL(response.headers.get("location") ?? "", url)
    } catch {}
    await response.body?.cancel()
    if (!location || location.protocol !== "https:" || location.host !== "codeload.github.com" || location.username || location.password) {
      throw new Error("GitHub returned an unexpected archive download location.")
    }
    // Private archive redirects are signed; never forward the OAuth header.
    response = await fetch(location, options).catch(() => {
      throw new Error(failed)
    })
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new GitHubStatusError(response.status)
  }
  const tooLarge = "The snapshot could not be downloaded within the 32 MiB archive limit. Try a smaller repository."
  const body = await readLimited(response, maxArchive).catch(() => {
    throw new Error(tooLarge)
  })
  if (body.length > maxArchive) throw new Error(tooLarge)
  return extractSource(body, dir)
}

async function extractSource(archive: Buffer, dir: string): Promise<Source> {
  const result: Source = { files: new Map(), skipped: 0, limited: false }
  let data: Buffer
  try {
    data = gunzipSync(archive, { maxOutputLength: maxExpanded })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw new Error("The expanded snapshot exceeds the 128 MiB limit.")
    throw new Error("GitHub returned an invalid source archive.")
  }
  const parser = new Parser({ strict: true })
  parser.push(data)
  parser.end()
  const pending: [string, Buffer][] = []
  let root = ""
  let total = 0
  let entries = 0
  let current: { name: string; size: number; chunks: Buffer[] } | undefined
  for (;;) {
    let event
    try {
      event = parser.next()
    } catch {
      throw new Error("The source archive is incomplete or exceeds the expanded-size limit.")
    }
    if (!event || event.type === "end") break
    if (event.type === "body") {
      current?.chunks.push(Buffer.from(event.data))
      continue
    }
    if (event.type === "entryEnd") {
      if (!current) continue
      const body = Buffer.concat(current.chunks)
      const { name, size } = current
      current = undefined
      if (body.length !== size) throw new Error("The source archive contains an incomplete file.")
      if (body.length === 0 || !isUtf8(body) || body.includes(0)) {
        result.skipped++
        continue
      }
      let lines = 0
      for (const byte of body) if (byte === 10) lines++
      if (body[body.length - 1] !== 10) lines++
      pending.push([name, body])
      result.files.set(name, lines)
      total += body.length
      continue
    }
    const entry = event.entry
    current = undefined
    if (++entries > 20000 || entry.size > maxExpanded) throw new Error("The snapshot is too large for this trial. Try a smaller repository.")
    // GitHub tarballs include a global PAX header containing the commit ID.
    if (entry.type === "Directory" || entry.type === "GlobalExtendedHeader") continue
    const slash = entry.path.indexOf("/")
    const prefix = entry.path.slice(0, slash)
    const name = entry.path.slice(slash + 1)
    if (slash < 0 || !prefix || prefix === ".." || prefix === "." || (root && root !== prefix) || clean(name) !== name || name.startsWith("../") || name.startsWith("/") || /[\\\0]/.test(name)) {
      throw new Error("The source archive contains an invalid path.")
    }
    root = prefix
    if ((entry.type !== "File" && entry.type !== "OldFile") || !qualityPath(name) || entry.size > maxFile) {
      result.skipped++
      continue
    }
    if (result.files.size >= maxFiles || total + entry.size > maxSource) {
      result.skipped++
      result.limited = true
      continue
    }
    current = { name, size: entry.size, chunks: [] }
  }
  for (const [name, body] of pending) {
    const target = join(dir, name)
    try {
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      await writeFile(target, body, { flag: "wx", mode: 0o600 })
    } catch {
      throw new Error("Could not prepare source files (duplicate archive paths are not allowed).")
    }
  }
  return result
}

const run = promisify(execFile)

async function qualityCommand(signal: AbortSignal, dir: string, executable: string, ...args: string[]) {
  try {
    const { stdout } = await run(executable, args, {
      cwd: dir,
      // Preserve the existing home location; never pass backend credentials to children.
      env: { PATH: process.env.PATH, HOME: process.env.HOME, QLTY_TELEMETRY: "off", QLTY_LOG: "off", NO_COLOR: "1", RAYON_NUM_THREADS: "2", TMPDIR: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" },
      maxBuffer: 4 << 20,
      signal,
      killSignal: "SIGKILL",
      encoding: "utf8",
    })
    return stdout
  } catch {
    if (signal.aborted) throw new Error(timedOut)
    throw new Error("Qlty could not complete the scan. Check the pinned CLI installation or try a smaller repository.")
  }
}

async function scanQuality(signal: AbortSignal, bin: string, dir: string, files: Map<string, number>) {
  signal = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
  const fields = (await qualityCommand(signal, dir, bin, "--version")).trim().split(/\s+/)
  if (fields[0] !== "qlty" || fields[1] !== qltyVersion) throw new Error(`This trial requires Qlty CLI ${qltyVersion}. Rebuild the backend image.`)
  await qualityCommand(signal, dir, "git", "-c", "init.defaultBranch=main", "init", "--template=", "--quiet", ".")
  try {
    await mkdir(join(dir, ".qlty"), { mode: 0o700 })
    await writeFile(join(dir, ".qlty", "qlty.toml"), 'config_version = "0"\n', { mode: 0o600 })
  } catch {
    throw new Error("Could not prepare the scanner configuration.")
  }
  const metrics = await qualityCommand(signal, dir, bin, "metrics", "--all", "--json", "--quiet", "--no-upgrade-check")
  const smells = await qualityCommand(signal, dir, bin, "smells", "--all", "--include-tests", "--sarif", "--no-snippets", "--quiet", "--no-upgrade-check")
  return decodeQuality(metrics, smells, files)
}

function parseJSON(text: string) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const int = (value: unknown) => (value === undefined || value === null ? 0 : Number.isInteger(value) ? (value as number) : NaN)

function decodeQuality(metricsText: string, smellsText: string, files: Map<string, number>) {
  const report = { engineVersion: qltyVersion, codeLines: 0, functions: 0, complexity: 0, cyclomatic: 0, files: [] as FileMetric[], findings: [] as QualityFinding[], totalFindings: 0 }
  const lineCount = (path: string) => files.get(path) ?? 0
  const metrics = parseJSON(metricsText)
  if (!Array.isArray(metrics?.stats)) throw new Error("Qlty returned invalid file metrics. Retry the scan.")
  const seen = new Set<string>()
  for (const stat of metrics.stats) {
    // Qlty also emits directory rollups; summing those would count files twice.
    if (stat?.kind === "COMPONENT_TYPE_DIRECTORY") continue
    const metric: FileMetric = {
      path: typeof stat?.path === "string" ? stat.path : "",
      language: typeof stat?.language === "string" ? stat.language : "",
      lines: int(stat?.lines),
      codeLines: int(stat?.codeLines),
      functions: int(stat?.functions),
      complexity: int(stat?.complexity),
      cyclomatic: int(stat?.cyclomatic),
    }
    const counts = [metric.lines, metric.codeLines, metric.functions, metric.complexity, metric.cyclomatic]
    if (stat?.kind !== "COMPONENT_TYPE_FILE" || lineCount(metric.path) === 0 || seen.has(metric.path) || counts.some((n) => !(n >= 0)) || metric.codeLines > lineCount(metric.path)) {
      throw new Error("Qlty returned unsupported file metrics. Retry the scan.")
    }
    seen.add(metric.path)
    report.files.push(metric)
    report.codeLines += metric.codeLines
    report.functions += metric.functions
    report.complexity += metric.complexity
    report.cyclomatic += metric.cyclomatic
  }
  if (report.files.length === 0) throw new Error("Qlty could not analyze any of the supplied files. The repository may use unsupported languages.")

  const sarif = parseJSON(smellsText)
  if (sarif?.version !== "2.1.0" || !Array.isArray(sarif.runs) || sarif.runs.length !== 1) throw new Error("Qlty returned invalid findings. Retry the scan.")
  const run = sarif.runs[0]
  if (run?.invocations?.[0]?.executionSuccessful !== true) throw new Error("Qlty did not complete its code-smell analysis. Retry the scan.")
  for (const item of run.results ?? []) {
    const rule = typeof item?.ruleId === "string" ? item.ruleId : ""
    const message = typeof item?.message?.text === "string" ? item.message.text : ""
    const locations: SarifLocation[] = Array.isArray(item?.locations) ? item.locations : []
    if (!rule.trim() || !message.trim() || locations.length === 0) throw new Error("Qlty returned an incomplete finding. Retry the scan.")
    const finding: QualityFinding = { rule, level: typeof item.level === "string" ? item.level : "", message, locations: [] }
    for (const location of [...locations, ...(Array.isArray(item.relatedLocations) ? item.relatedLocations : [])] as SarifLocation[]) {
      let path = location.physicalLocation?.artifactLocation?.uri ?? ""
      let valid = true
      if (lineCount(path) === 0) {
        try {
          path = decodeURIComponent(path)
        } catch {
          valid = false
        }
      }
      const region = location.physicalLocation?.region ?? {}
      const start = int(region.startLine)
      const endColumn = int(region.endColumn)
      let end = int(region.endLine)
      if (end === 0) end = start
      // SARIF end positions are exclusive; column 1 is on the following line.
      else if (endColumn === 1 && end > start) end--
      // Qlty duplication ranges can include the terminal empty line at EOF.
      if ((rule === "qlty:identical-code" || rule === "qlty:similar-code") && end === lineCount(path) + 1 && endColumn === 0) end--
      if (!valid || lineCount(path) === 0 || !(start >= 1) || !(end >= start) || end > lineCount(path)) {
        throw new Error(`Qlty returned an unsupported source reference at ${JSON.stringify(path)}:${start}-${end} (file has ${lineCount(path)} lines).`)
      }
      finding.locations.push({ path, startLine: start, endLine: end })
    }
    report.totalFindings++
    if (report.findings.length < 200) report.findings.push(finding)
  }
  report.files.sort((a, b) => b.complexity - a.complexity || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return report
}

async function onPath(bin: string) {
  const candidates = bin.includes("/") ? [bin] : (process.env.PATH ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, bin))
  for (const candidate of candidates) {
    if (await access(candidate, constants.X_OK).then(() => true, () => false)) return true
  }
  return false
}

export async function qualityHandler(auth: Auth, req: Request, res: Response) {
  const repository = typeof req.body?.repository === "string" ? req.body.repository.trim() : ""
  if (!repositoryName.test(repository)) return sendError(res, 400, "Use owner/repository")
  const origin = req.headers.origin
  if (origin && origin !== auth.origin) return sendError(res, 403, "Invalid request origin")
  const session = auth.currentSession(req)
  const signal = requestSignal(res)
  let reply: PipeReply
  try {
    reply = await callPipe(qualityPipe(), { repository, token: session?.token ?? "", user: session?.user.login ?? "" }, signal)
  } catch (error) {
    if (signal.aborted) return
    if (error instanceof PipeUnavailableError) return sendError(res, 503, "Quality worker is not running. Start it with npm run quality and retry.")
    console.log(`Quality worker error: ${(error as Error).message}`)
    return sendError(res, 502, "Quality worker stopped before finishing the scan. Please retry.")
  }
  if (reply.status === 200 && reply.report) return res.json(reply.report)
  sendError(res, reply.status >= 400 && reply.status < 600 ? reply.status : 502, reply.message || "The scan failed. Please retry.")
}

/** Runs in the quality worker: answers one pipe request with a QualityReport or an HTTP-style error. */
async function scanRepository(name0: string, token: string, cancelled: AbortSignal): Promise<PipeReply> {
  if (scanning) return { status: 429, message: "Another quality scan is running. Retry when it finishes." }
  scanning = true
  let dir = ""
  try {
    const bin = process.env.QLTY_BIN?.trim() || "qlty"
    if (!(await onPath(bin))) return { status: 503, message: "Qlty CLI is unavailable. Rebuild the backend image or set QLTY_BIN for local development." }
    const signal = AbortSignal.any([cancelled, AbortSignal.timeout(120_000)])
    let name = name0
    let repository: Repository
    let commit: { sha?: unknown }
    try {
      repository = await githubData<Repository>("/repos/" + name, token, signal)
      if (repository.full_name && repositoryName.test(repository.full_name)) name = repository.full_name
      if (!repository.default_branch) return { status: 422, message: "The repository has no default branch to scan." }
      commit = await githubData(`/repos/${name}/commits/${encodeURIComponent(repository.default_branch)}`, token, signal)
    } catch (error) {
      return githubError(error)
    }
    if (typeof commit.sha !== "string" || !/^[0-9a-f]{40}$/.test(commit.sha)) return { status: 502, message: "GitHub returned an invalid commit reference." }
    try {
      dir = await mkdtemp(join(tmpdir(), "devpulse-quality-"))
    } catch {
      return { status: 500, message: "Could not prepare a scan workspace." }
    }
    const started = Date.now()
    let snapshot: Source
    try {
      snapshot = await downloadSource(name, commit.sha, token, dir, signal)
    } catch (error) {
      if (error instanceof GitHubStatusError) return githubError(error)
      return { status: 502, message: (error as Error).message }
    }
    if (snapshot.files.size === 0) return { status: 422, message: "No supported source files were found within the scan limits. Choose another repository." }
    let scan: ReturnType<typeof decodeQuality>
    try {
      scan = await scanQuality(signal, bin, dir, snapshot.files)
    } catch (error) {
      if (cancelled.aborted) return { status: 499, message: "Request cancelled" }
      const message = (error as Error).message
      return { status: message === timedOut ? 504 : 502, message }
    }
    const inputFiles = snapshot.files.size
    const limitations = [
      "Experimental Qlty trial: built-in metrics and structural/duplication rules only. No linter plugins, AI, build scripts, dependency installation, or tests were run.",
      "Source files are scanned from a single GitHub commit. Repository Qlty configuration and ignore files are not used; DevPulse supplies a controlled configuration.",
      "Generated/dependency directories, secret-like paths, links, unsupported formats, and files over 512 KiB are excluded. Limits: 2,000 source files and 24 MiB of source text.",
      "Code-smell checks vary by language. No findings means no reported findings under this policy, not verified correctness or a passing quality gate. Test coverage is not measured.",
    ]
    if (snapshot.limited) limitations.push("The source-size or file-count limit was reached. This is a partial scan of the repository.")
    if (scan.files.length < inputFiles) {
      limitations.push(`Qlty produced file metrics for ${scan.files.length} of ${inputFiles} supplied files; unsupported, ignored, or unparseable files are not included in metric totals.`)
    }
    if (scan.findings.length < scan.totalFindings) limitations.push("Only the first 200 findings are displayed. Total findings includes all validated findings returned by the scanner.")
    return {
      status: 200,
      report: {
        repository: name,
        branch: repository.default_branch,
        commit: commit.sha,
        completedAt: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
        engineVersion: scan.engineVersion,
        durationSeconds: (Date.now() - started) / 1000,
        inputFiles,
        skippedFiles: snapshot.skipped,
        limited: snapshot.limited,
        codeLines: scan.codeLines,
        functions: scan.functions,
        complexity: scan.complexity,
        cyclomatic: scan.cyclomatic,
        files: scan.files,
        findings: scan.findings,
        totalFindings: scan.totalFindings,
        limitations,
      },
    }
  } finally {
    scanning = false
    if (dir) await rm(dir, { recursive: true, force: true })
  }
}

export function serveQuality() {
  const path = qualityPipe()
  servePipe(path, async (request, signal) => {
    const { repository, token, user } = (request ?? {}) as { repository?: unknown; token?: unknown; user?: unknown }
    if (typeof repository !== "string" || !repositoryName.test(repository) || typeof token !== "string") return { status: 400, message: "Use owner/repository" }
    if (typeof user !== "string" || (user !== "" && !githubLogin.test(user))) return { status: 400, message: "Invalid user" }
    const reply = await scanRepository(repository, token, signal)
    const at = new Date().toISOString()
    if (reply.status === 200) {
      const report = reply.report as { repository: string; commit: string; inputFiles: number; totalFindings: number }
      void publishEvent({ type: "analysis.finished", repository: report.repository, user, at, commit: report.commit, files: report.inputFiles, findings: report.totalFindings })
    } else if (reply.status !== 499) {
      void publishEvent({ type: "analysis.failed", repository, user, at, message: reply.message })
    }
    return reply
  }).on("listening", () => console.log(`DevPulse quality worker listening on ${path}`))
}
