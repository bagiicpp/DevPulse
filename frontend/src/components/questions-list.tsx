import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { SourceCard } from "@/components/source-card"
import { useSource } from "@/hooks/use-source"

type Questions = {
  tag: string
  questions: { id: string; title: string; link: string; author: string; tags: string[]; score: number; updated: string }[]
}

export function QuestionsList({ tag }: { tag: string }) {
  const source = useSource<Questions>(tag ? `/api/questions?tag=${encodeURIComponent(tag)}` : null)
  const [search, setSearch] = useState("")
  return (
    <SourceCard title="Community questions" origin="Stack Overflow Atom feed (XML)" source={source}>
      {(data) => {
        const query = search.trim().toLowerCase()
        const questions = data.questions.filter((q) => !query || q.title.toLowerCase().includes(query) || q.tags.some((t) => t.includes(query)))
        return (
          <div className="space-y-3">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search questions or tags" aria-label="Search questions" />
            {questions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {data.questions.length ? "No questions match your search." : `No questions found for the tag “${data.tag}”.`}
              </p>
            ) : (
              <ul className="max-h-96 divide-y overflow-y-auto border-y text-sm">
                {questions.map((q) => (
                  <li key={q.id} className="space-y-1.5 py-3">
                    <a href={q.link} target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline">{q.title}</a>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {q.tags.map((t) => <Badge key={t} variant="outline">{t}</Badge>)}
                      <span>· {q.author} · active {new Date(q.updated).toLocaleDateString()}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">{questions.length} of {data.questions.length} recently active questions</p>
          </div>
        )
      }}
    </SourceCard>
  )
}
