import assert from "node:assert/strict"
import { test } from "node:test"
import { canSee, parseEvent } from "./events.ts"

const event = { type: "analysis.finished", repository: "octo/repo", user: "octo", at: "2026-12-01T10:00:00.000Z", files: 3, findings: 1 } as const

test("parseEvent accepts a valid event and rejects malformed ones", () => {
  assert.deepEqual(parseEvent(JSON.stringify(event)), event)
  assert.equal(parseEvent("not json"), undefined)
  assert.equal(parseEvent("null"), undefined)
  assert.equal(parseEvent(JSON.stringify({ ...event, type: "other" })), undefined)
  assert.equal(parseEvent(JSON.stringify({ ...event, repository: "../etc" })), undefined)
  assert.equal(parseEvent(JSON.stringify({ ...event, user: "bad user" })), undefined)
  assert.equal(parseEvent(JSON.stringify({ ...event, files: "3" })), undefined)
})

test("canSee keeps signed-in scans private and shares guest scans", () => {
  assert.equal(canSee("octo", event), true)
  assert.equal(canSee("someone", event), false)
  assert.equal(canSee("", event), false)
  assert.equal(canSee("someone", { ...event, user: "" }), true)
})
