import { SourceCard } from "@/components/source-card"
import { useSource } from "@/hooks/use-source"

type Downloads = { package: string; url: string; lastDay: number; lastWeek: number; lastMonth: number }

export function DownloadsCard({ pypiPackage }: { pypiPackage: string }) {
  const source = useSource<Downloads>(pypiPackage ? `/api/downloads?package=${encodeURIComponent(pypiPackage)}` : null)
  return (
    <SourceCard title="Package downloads" origin="Scraped from pypistats.org" source={source}>
      {(data) => (
        <div className="space-y-4">
          <dl className="grid grid-cols-3 gap-4 text-sm">
            {[
              ["Last day", data.lastDay],
              ["Last week", data.lastWeek],
              ["Last month", data.lastMonth],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-xl tracking-tight">{value.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <a href={data.url} target="_blank" rel="noreferrer" className="text-sm underline underline-offset-4">{data.package} on pypistats.org</a>
        </div>
      )}
    </SourceCard>
  )
}
