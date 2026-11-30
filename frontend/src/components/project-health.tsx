import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ActivityPanel } from "@/components/activity-panel"
import { DownloadsCard } from "@/components/downloads-card"
import { IctCard } from "@/components/ict-card"
import { QuestionsList } from "@/components/questions-list"
import { WatchlistDialog } from "@/components/watchlist-dialog"
import { readWatchlist, saveWatchlist, type WatchEntry } from "@/lib/watchlist"

/** Watchlist (add/edit/remove, saved in this browser) and live health data for the selected repository. */
export function ProjectHealth() {
  const [list, setList] = useState(readWatchlist)
  const [selected, setSelected] = useState(() => list[0]?.repository ?? "")
  const [dialog, setDialog] = useState<{ mode: "add" | "edit"; key: number }>()
  const entry = list.find((e) => e.repository === selected)

  function update(next: WatchEntry[], message: string, select = selected) {
    try {
      saveWatchlist(next)
    } catch {
      return toast.error("Could not save the watchlist. Browser storage may be unavailable.")
    }
    setList(next)
    setSelected(next.some((e) => e.repository === select) ? select : next[0]?.repository ?? "")
    setDialog(undefined)
    toast.success(message)
  }

  const items = list.map((e) => ({ value: e.repository, label: e.repository }))
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-normal tracking-tight">Project health</h2>
        <div className="flex flex-wrap items-center gap-2">
          {list.length > 0 && (
            <Select items={items} value={entry ? selected : null} onValueChange={(v) => { if (v !== null) setSelected(v) }}>
              <SelectTrigger aria-label="Watched repository" className="w-56 min-w-0"><SelectValue className="min-w-0 truncate" /></SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {items.map((i) => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
          {entry && (
            <>
              <Button variant="outline" onClick={() => setDialog({ mode: "edit", key: Date.now() })}>Edit</Button>
              <Button
                variant="outline"
                onClick={() => update(list.filter((e) => e !== entry), `Stopped watching ${entry.repository}.`)}
              >
                Remove
              </Button>
            </>
          )}
          <Button onClick={() => setDialog({ mode: "add", key: Date.now() })}>Watch repository</Button>
        </div>
      </div>

      {dialog && (
        <WatchlistDialog
          key={dialog.key}
          open
          onOpenChange={(open) => { if (!open) setDialog(undefined) }}
          entry={dialog.mode === "edit" ? entry : undefined}
          taken={list.filter((e) => dialog.mode === "add" || e !== entry).map((e) => e.repository)}
          onSave={(value) =>
            dialog.mode === "add"
              ? update([...list, value], `Watching ${value.repository}.`, value.repository)
              : update(list.map((e) => (e === entry ? value : e)), "Watchlist updated.", value.repository)
          }
        />
      )}

      <div className="grid items-start gap-4 md:grid-cols-2">
        {entry ? (
          <>
            <ActivityPanel repository={entry.repository} />
            <DownloadsCard pypiPackage={entry.pypiPackage} />
            <QuestionsList tag={entry.soTag} />
          </>
        ) : (
          <Card className="bg-transparent ring-0 outline-1 -outline-offset-1 outline-border outline-dashed md:col-span-2">
            <CardContent className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 md:px-8">
              <p className="max-w-xl text-sm leading-6 text-muted-foreground">
                Watch a repository to see its GitHub activity and CI runs, PyPI downloads, and Stack Overflow questions.
              </p>
              <Button variant="outline" onClick={() => setDialog({ mode: "add", key: Date.now() })}>Watch your first repository</Button>
            </CardContent>
          </Card>
        )}
        <IctCard />
      </div>
    </section>
  )
}
