import { load } from "cheerio"
import type { Request, Response } from "express"
import { cached } from "./cache.ts"
import { readLimited, sendError } from "./http.ts"

const tagName = /^[a-z0-9+#.-]{1,35}$/

/** Parses a Stack Overflow Atom (XML) feed into question records (XML processing, merges n1). */
export function parseFeed(xml: string) {
  const $ = load(xml, { xml: true })
  if (!$("feed").length) throw new Error("Response is not an Atom feed")
  return $("entry")
    .toArray()
    .map((entry) => {
      const e = $(entry)
      return {
        id: e.children("id").text().trim(),
        title: e.children("title").text().trim(),
        link: e.children("link").attr("href") ?? "",
        author: e.find("author > name").text().trim(),
        tags: e.children("category").toArray().map((c) => $(c).attr("term") ?? "").filter(Boolean),
        score: Number(e.children("re\\:rank").text()) || 0,
        published: e.children("published").text().trim(),
        updated: e.children("updated").text().trim(),
      }
    })
}

async function loadQuestions(tag: string) {
  const response = await fetch("https://stackoverflow.com/feeds/tag/" + encodeURIComponent(tag), { signal: AbortSignal.timeout(15_000) })
  // Stack Overflow answers 404 for tags that do not exist; show that as an empty list.
  if (response.status === 404) {
    await response.body?.cancel()
    return { tag, questions: [] }
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Stack Overflow returned status ${response.status}`)
  }
  const limit = 4 << 20
  const body = await readLimited(response, limit)
  if (body.length > limit) throw new Error("Stack Overflow feed exceeds 4 MiB")
  return { tag, questions: parseFeed(body.toString("utf8")) }
}

export async function questionsHandler(req: Request, res: Response) {
  const tag = typeof req.query.tag === "string" ? req.query.tag.trim().toLowerCase() : ""
  if (!tagName.test(tag)) return sendError(res, 400, "Use a valid Stack Overflow tag")
  try {
    res.json(await cached("questions:" + tag, 60 * 60_000, () => loadQuestions(tag)))
  } catch (error) {
    console.log(`Stack Overflow retrieval failed: ${error}`)
    sendError(res, 502, "Could not retrieve questions from Stack Overflow. Please try again later.")
  }
}
