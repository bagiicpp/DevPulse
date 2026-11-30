import { useState } from "react"
import { motion } from "motion/react"
import { ease } from "@/lib/motion"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SourceCard } from "@/components/source-card"
import { useSource } from "@/hooks/use-source"

type Px = { title: string; units: string; dimensions: string[]; values: Record<string, string[]>; data: (number | null)[] }

/** Value at one cell of the PX cube: row-major over dimensions, last varying fastest (as in n3). */
function cell(px: Px, selection: Record<string, string>) {
  let index = 0
  for (const d of px.dimensions) index = index * px.values[d].length + px.values[d].indexOf(selection[d])
  return px.data[index]
}

function Filter({ label, options, value, onChange }: { label: string; options: string[]; value: string; onChange: (value: string) => void }) {
  const items = options.map((o) => ({ value: o, label: o }))
  return (
    <Select items={items} value={value} onValueChange={(v) => { if (v !== null) onChange(v) }}>
      <SelectTrigger aria-label={label} className="w-full min-w-0"><SelectValue className="min-w-0 truncate" /></SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectGroup>
          {items.map((i) => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

export function IctCard() {
  const source = useSource<Px>("/api/ict")
  const [indicator, setIndicator] = useState<string>()
  const [region, setRegion] = useState<string>()
  return (
    <SourceCard title="ICT specialists in Slovenian enterprises" origin="SURS PX-Web (PC-Axis)" source={source} className="md:col-span-2">
      {(px) => {
        // Dimension order from SURS: year, indicator, region.
        const [yearDim, indicatorDim, regionDim] = px.dimensions
        const years = px.values[yearDim]
        const selected = { [indicatorDim]: indicator ?? px.values[indicatorDim][1] ?? px.values[indicatorDim][0], [regionDim]: region ?? px.values[regionDim][0] }
        const rows = years.map((year) => ({ year, value: cell(px, { ...selected, [yearDim]: year }) }))
        const max = Math.max(1, ...rows.map((r) => r.value ?? 0))
        const first = rows[0]?.value
        const last = rows.at(-1)?.value
        return (
          <div className="space-y-5">
            <p className="text-sm text-muted-foreground">{px.title} ({px.units}). Context for how hard it is to staff software projects.</p>
            <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
              <Filter label="Indicator" options={px.values[indicatorDim]} value={selected[indicatorDim]} onChange={setIndicator} />
              <Filter label="Region" options={px.values[regionDim]} value={selected[regionDim]} onChange={setRegion} />
            </div>
            <ul className="space-y-2 text-sm">
              {rows.map((r, i) => (
                <li key={r.year} className="grid grid-cols-[3rem_1fr_5rem] items-center gap-3">
                  <span className="text-muted-foreground">{r.year}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-muted">
                    {/* Grows in on load and glides to the new length when a filter changes. */}
                    <motion.span
                      className="block h-full rounded-full bg-foreground"
                      initial={{ width: 0 }}
                      animate={{ width: `${((r.value ?? 0) / max) * 100}%` }}
                      transition={{ duration: 0.8, ease, delay: i * 0.06 }}
                    />
                  </span>
                  <span className="text-right tabular-nums">{r.value?.toLocaleString() ?? "n/a"}</span>
                </li>
              ))}
            </ul>
            {first != null && last != null && rows.length > 1 && (
              <p className="text-sm">
                Change {rows[0].year}–{rows.at(-1)!.year}: {last - first > 0 ? "+" : ""}{(last - first).toLocaleString()}
                {first !== 0 && ` (${last - first > 0 ? "+" : ""}${(((last - first) / first) * 100).toFixed(1)} %)`}
              </p>
            )}
          </div>
        )
      }}
    </SourceCard>
  )
}
