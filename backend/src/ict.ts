import type { Request, Response } from "express"
import { cached } from "./cache.ts"
import { readLimited, sendError } from "./http.ts"

// SURS table 2971015S: enterprises employing and training ICT specialists (same table as n3/data/ict.px).
const sursURL = "https://pxweb.stat.si/SiStatData/api/v1/sl/Data/2971015S.px"

const quoted = (text: string) => [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1])

/** Parses a PC-Axis file (ported from n3/app.js). Data order is STUB then HEADING dimensions, last varying fastest. */
export function parsePx(text: string) {
  const keyword = (name: string) => text.match(new RegExp(`^${name}=([\\s\\S]*?);\\s*$`, "m"))?.[1]
  const stub = keyword("STUB")
  const heading = keyword("HEADING")
  if (!stub && !heading) throw new Error("PX file has no STUB or HEADING")
  const dimensions = [...quoted(stub ?? ""), ...quoted(heading ?? "")]
  const values: Record<string, string[]> = {}
  for (const match of text.matchAll(/^VALUES\("([^"]+)"\)=([\s\S]*?);\s*$/gm)) values[match[1]] = quoted(match[2])
  for (const dimension of dimensions) if (!values[dimension]) throw new Error(`Missing dimension: ${dimension}`)
  const raw = text.match(/^DATA=([\s\S]*?);/m)?.[1]
  if (raw === undefined) throw new Error("PX file has no DATA")
  const data = raw.trim().split(/\s+/).map((value) => {
    if ([":", ".", "..", "...", "-", '"."', '".."', '"..."', '"-"'].includes(value)) return null
    const number = Number(value.replace(",", "."))
    return Number.isFinite(number) ? number : null
  })
  const expected = dimensions.reduce((count, d) => count * values[d].length, 1)
  if (data.length !== expected) throw new Error(`Expected ${expected} values, got ${data.length}`)
  return { title: quoted(keyword("CONTENTS") ?? "")[0] ?? "", units: quoted(keyword("UNITS") ?? "")[0] ?? "", dimensions, values, data }
}

async function loadIct() {
  const response = await fetch(sursURL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: [], response: { format: "px" } }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`SURS returned status ${response.status}`)
  }
  const limit = 1 << 20
  const body = await readLimited(response, limit)
  if (body.length > limit) throw new Error("SURS response exceeds 1 MiB")
  return parsePx(new TextDecoder("windows-1250").decode(body))
}

export async function ictHandler(_req: Request, res: Response) {
  try {
    res.json(await cached("ict", 24 * 60 * 60_000, loadIct))
  } catch (error) {
    console.log(`SURS retrieval failed: ${error}`)
    sendError(res, 502, "Could not retrieve statistics from SURS. Please try again later.")
  }
}
