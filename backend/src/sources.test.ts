import assert from "node:assert/strict"
import { test } from "node:test"
import { cached } from "./cache.ts"
import { parsePx } from "./ict.ts"

const px = `CHARSET="ANSI";
CONTENTS="Enterprises";
UNITS="number";
STUB="YEAR";
HEADING="REGION";
VALUES("YEAR")="2022",
"2024";
VALUES("REGION")="SI","East","West";
VALUES[en]("YEAR")="ignored";
DATA=
10 4 6
12 ".." -;
`

test("parsePx reads dimensions in STUB+HEADING order and maps missing values to null", () => {
  const result = parsePx(px)
  assert.deepEqual(result.dimensions, ["YEAR", "REGION"])
  assert.deepEqual(result.values, { YEAR: ["2022", "2024"], REGION: ["SI", "East", "West"] })
  assert.deepEqual(result.data, [10, 4, 6, 12, null, null])
  assert.equal(result.title, "Enterprises")
})

test("parsePx rejects a value count that does not match the dimensions", () => {
  assert.throws(() => parsePx(px.replace("12 \"..\" -", "12")), /Expected 6 values, got 4/)
})

test("cached reuses a value within its ttl and forgets failures", async () => {
  let calls = 0
  const load = async () => ({ n: ++calls })
  const first = await cached("t", 60_000, load)
  assert.equal((await cached("t", 60_000, load)).fetchedAt, first.fetchedAt)
  assert.equal(calls, 1)
  await assert.rejects(cached("f", 60_000, () => Promise.reject(new Error("down"))))
  assert.equal((await cached("f", 60_000, load)).n, 2)
})

test("parseDownloads reads the three counts from page text", async () => {
  const { parseDownloads } = await import("./downloads.ts")
  const html = "<html><body><br>Downloads last day:\n34,783,459\n<br>Downloads last week:\n329,655,064\n<br>Downloads last month:\n1,454,482,928\n<br></body></html>"
  assert.deepEqual(parseDownloads(html), { lastDay: 34783459, lastWeek: 329655064, lastMonth: 1454482928 })
  assert.throws(() => parseDownloads("<html><body>Rate limited</body></html>"), /last day/)
})

test("parseFeed maps Atom entries to questions and rejects non-feeds", async () => {
  const { parseFeed } = await import("./questions.ts")
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:re="http://purl.org/atompub/rank/1.0">
<entry><id>https://stackoverflow.com/q/1</id><re:rank scheme="x">3</re:rank><title type="text">Why &amp; how?</title>
<category term="python"/><category term="python-requests"/><author><name>ana</name></author>
<link rel="alternate" href="https://stackoverflow.com/questions/1"/><published>2026-11-01T10:00:00Z</published><updated>2026-11-02T10:00:00Z</updated>
<summary type="html">&lt;p&gt;body&lt;/p&gt;</summary></entry></feed>`
  assert.deepEqual(parseFeed(xml), [{
    id: "https://stackoverflow.com/q/1", title: "Why & how?", link: "https://stackoverflow.com/questions/1", author: "ana",
    tags: ["python", "python-requests"], score: 3, published: "2026-11-01T10:00:00Z", updated: "2026-11-02T10:00:00Z",
  }])
  assert.throws(() => parseFeed("<html><body>nope</body></html>"), /not an Atom feed/)
})
