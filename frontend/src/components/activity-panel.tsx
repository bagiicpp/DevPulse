import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { SourceCard } from "@/components/source-card"
import { useSource } from "@/hooks/use-source"
import { CountUp } from "@/components/motion"

type Activity = {
  stars: number
  forks: number
  openIssues: number
  pushedAt: string
  commits: { sha: string; message: string; author: string; date: string; url: string }[]
  runs: { id: number; name: string; status: string; conclusion: string | null; branch: string; createdAt: string; url: string }[]
}

const runFilters = [
  { value: "all", label: "All runs" },
  { value: "success", label: "Succeeded" },
  { value: "failure", label: "Failed" },
  { value: "running", label: "In progress" },
]

const runState = (run: Activity["runs"][number]) => (run.status !== "completed" ? "running" : run.conclusion ?? "unknown")
const date = (value: string) => (value ? new Date(value).toLocaleDateString() : "–")

export function ActivityPanel({ repository }: { repository: string }) {
  const source = useSource<Activity>(`/api/activity?repository=${encodeURIComponent(repository)}`)
  const [author, setAuthor] = useState("")
  const [runFilter, setRunFilter] = useState("all")
  return (
    <SourceCard title="Development activity" origin="GitHub REST API" source={source} className="md:col-span-2">
      {(data) => {
        const commits = data.commits.filter((c) => c.author.toLowerCase().includes(author.trim().toLowerCase()))
        const runs = data.runs.filter((r) => runFilter === "all" || runState(r) === runFilter)
        const failed = data.runs.filter((r) => runState(r) === "failure").length
        return (
          <div className="space-y-8">
            <dl className="grid grid-cols-2 gap-4 text-sm md:grid-cols-4">
              {[
                ["Stars", <CountUp value={data.stars} />],
                ["Forks", <CountUp value={data.forks} />],
                ["Open issues & PRs", <CountUp value={data.openIssues} />],
                ["Last push", date(data.pushedAt)],
              ].map(([label, value]) => (
                <div key={label as string}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="mt-1 text-2xl tracking-tight">{value}</dd>
                </div>
              ))}
            </dl>

            <section aria-labelledby="ci-heading" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 id="ci-heading" className="text-sm font-medium">
                  CI runs <span className="font-normal text-muted-foreground">· {failed} of {data.runs.length} recent runs failed</span>
                </h3>
                <Select items={runFilters} value={runFilter} onValueChange={(value) => { if (value !== null) setRunFilter(value) }}>
                  <SelectTrigger aria-label="Filter CI runs" className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {runFilters.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              {runs.length === 0 ? (
                <p className="text-sm text-muted-foreground">{data.runs.length ? "No runs match this filter." : "No GitHub Actions runs found."}</p>
              ) : (
                <ul className="divide-y border-y text-sm">
                  {runs.map((run) => (
                    <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <a href={run.url} target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline">{run.name} <span className="text-muted-foreground">on {run.branch}</span></a>
                      <span className="flex items-center gap-3 text-muted-foreground">
                        {date(run.createdAt)}
                        <Badge variant={runState(run) === "failure" ? "destructive" : runState(run) === "success" ? "secondary" : "outline"}>{runState(run)}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="commits-heading" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 id="commits-heading" className="text-sm font-medium">Recent commits</h3>
                <Input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Filter by author" aria-label="Filter commits by author" className="w-48" />
              </div>
              {commits.length === 0 ? (
                <p className="text-sm text-muted-foreground">{data.commits.length ? "No commits by this author." : "This repository has no commits."}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Commit</TableHead>
                      <TableHead>Message</TableHead>
                      <TableHead>Author</TableHead>
                      <TableHead className="text-right">Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {commits.map((c) => (
                      <TableRow key={c.sha}>
                        <TableCell><a href={c.url} target="_blank" rel="noreferrer" className="font-mono underline-offset-4 hover:underline">{c.sha}</a></TableCell>
                        <TableCell className="max-w-80 truncate" title={c.message}>{c.message}</TableCell>
                        <TableCell>{c.author}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{date(c.date)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </section>
          </div>
        )
      }}
    </SourceCard>
  )
}
