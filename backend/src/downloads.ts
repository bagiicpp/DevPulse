import { load } from "cheerio"
import type { Request, Response } from "express"
import { cached } from "./cache.ts"
import { readLimited, sendError } from "./http.ts"

const packageName = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/ // PEP 508 project name

class NotFoundError extends Error {}

/** Scrapes the "Downloads last day/week/month" lines from a pypistats.org package page (web scraping, merges n2). */
export function parseDownloads(html: string) {
  const text = load(html)("body").text()
  const count = (period: string) => {
    const match = text.match(new RegExp(`Downloads last ${period}:\\s*([\\d,]+)`))
    if (!match) throw new Error(`pypistats page has no "last ${period}" count`)
    return Number(match[1].replaceAll(",", ""))
  }
  return { lastDay: count("day"), lastWeek: count("week"), lastMonth: count("month") }
}

async function loadDownloads(name: string) {
  const url = "https://pypistats.org/packages/" + name
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) })
  // pypistats redirects unknown packages to its home page instead of answering 404.
  if (response.status === 404 || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel()
    throw new NotFoundError()
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`pypistats returned status ${response.status}`)
  }
  const limit = 2 << 20
  const body = await readLimited(response, limit)
  if (body.length > limit) throw new Error("pypistats page exceeds 2 MiB")
  return { package: name, url, ...parseDownloads(body.toString("utf8")) }
}

export async function downloadsHandler(req: Request, res: Response) {
  const raw = typeof req.query.package === "string" ? req.query.package.trim() : ""
  if (!packageName.test(raw)) return sendError(res, 400, "Use a valid PyPI package name")
  const name = raw.toLowerCase().replace(/[-_.]+/g, "-") // PEP 503 normalized name, as pypistats URLs use
  try {
    res.json(await cached("downloads:" + name, 6 * 60 * 60_000, () => loadDownloads(name)))
  } catch (error) {
    if (error instanceof NotFoundError) return sendError(res, 404, `"${name}" was not found on PyPI.`)
    console.log(`pypistats retrieval failed: ${error}`)
    sendError(res, 502, "Could not retrieve download statistics from pypistats.org. Please try again later.")
  }
}
