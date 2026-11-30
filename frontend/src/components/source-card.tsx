import { RotateCw } from "lucide-react"
import type { ReactNode } from "react"
import { motion } from "motion/react"
import { ease } from "@/lib/motion"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import type { Source } from "@/hooks/use-source"

/** Shared shell for one external source: title, origin, last refresh time, reload, loading and error states. */
export function SourceCard<T>({ title, origin, source, children, className }: {
  title: string
  origin: string
  source: Source<T>
  children: (data: T & { fetchedAt: string }) => ReactNode
  className?: string
}) {
  const loading = source.url !== null && !source.data && !source.error
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-base font-medium">{title}</CardTitle>
        <CardDescription>
          {origin}
          {source.data && ` · updated ${new Date(source.data.fetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
        </CardDescription>
        <CardAction>
          <Button variant="ghost" size="icon-sm" aria-label={`Reload ${title}`} disabled={loading || source.url === null} onClick={source.reload}>
            <RotateCw aria-hidden="true" className={loading ? "motion-safe:animate-spin" : undefined} />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-2" aria-label={`Loading ${title}`}>
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-5 w-1/2" />
          </div>
        ) : source.error ? (
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-sm text-destructive" role="alert">{source.error}</motion.p>
        ) : source.data ? (
          <motion.div key={source.data.fetchedAt} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }}>
            {children(source.data)}
          </motion.div>
        ) : null}
      </CardContent>
    </Card>
  )
}
