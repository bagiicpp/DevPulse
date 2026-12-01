import { ArrowRight, FolderGit2, MessageSquare } from "lucide-react"
import { Link, useOutletContext } from "react-router"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { ProjectHealth } from "@/components/project-health"
import type { AuthState } from "@/hooks/use-session"
import type { AnalysisEvent } from "@/hooks/use-events"

export function Dashboard({ auth }: { auth: AuthState }) {
  const events = useOutletContext<AnalysisEvent[]>()
  return (
    <div className="mx-auto w-full max-w-5xl space-y-10 py-2 md:py-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-4xl leading-none font-normal tracking-[-0.04em] md:text-5xl">
            Dashboard
          </h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {auth.user
              ? `Welcome, ${auth.user.name || auth.user.login}. Here is your workspace.`
              : "Your starting point for understanding project health."}
          </p>
        </div>
        <Button render={<Link to="/chat" />} nativeButton={false}>
          <MessageSquare aria-hidden="true" /> Ask AI
        </Button>
      </header>

      <ProjectHealth />

      <section>
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-2xl font-normal tracking-tight">
            Project overview
          </h2>
          <Link
            to="/repositories"
            className="text-sm underline-offset-4 hover:underline"
          >
            Repositories
          </Link>
        </div>
        <Card>
          <CardContent className="flex flex-col items-start gap-4 p-6 md:p-8">
            <FolderGit2
              className="size-6 text-muted-foreground"
              aria-hidden="true"
            />
            <div>
              <h3 className="text-base font-medium">
                Analyze a repository
              </h3>
              <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
                Select a GitHub repository to try Qlty’s code-complexity,
                duplication, and structural code-smell analysis.
              </p>
            </div>
            <Button
              variant="outline"
              render={<Link to="/repositories" />}
              nativeButton={false}
            >
              Select a repository <ArrowRight aria-hidden="true" />
            </Button>
          </CardContent>
        </Card>
      </section>

      <section>
        <h2 className="mb-4 text-2xl font-normal tracking-tight">
          Recent events
        </h2>
        <Card>
          <CardContent className="p-6 md:p-8" aria-live="polite">
            {events.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Run a Project Analysis to see events here.
              </p>
            ) : (
              <ul className="divide-y text-sm">
                {events.map((event) => (
                  <li
                    key={event.at + event.repository}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                  >
                    <span className="flex items-center gap-2">
                      <Badge variant={event.type === "analysis.finished" ? "secondary" : "destructive"}>
                        {event.type === "analysis.finished" ? "Finished" : "Failed"}
                      </Badge>
                      {event.repository}
                    </span>
                    <span className="text-muted-foreground">
                      {event.type === "analysis.finished"
                        ? `${event.files ?? 0} files · ${event.findings ?? 0} findings · `
                        : ""}
                      {new Date(event.at).toLocaleTimeString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      <section>
        <h2 className="text-2xl font-normal tracking-tight">
          Workspace status
        </h2>
        <dl className="mt-4 divide-y border-y text-sm">
          <div className="flex flex-wrap justify-between gap-2 py-4">
            <dt className="text-muted-foreground">GitHub sign-in</dt>
            <dd>
              {auth.loading
                ? "Checking session…"
                : auth.error
                  ? "Could not check session"
                  : auth.user
                    ? `Signed in as @${auth.user.login}`
                    : "Browsing as a guest"}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2 py-4">
            <dt className="text-muted-foreground">Code quality trial</dt>
            <dd>Qlty CLI · no project import required</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2 py-4">
            <dt className="text-muted-foreground">Repository context</dt>
            <dd>Retrieved from GitHub for each analysis</dd>
          </div>
        </dl>
        {!auth.user && !auth.loading && !auth.error && (
          <p className="mt-4 text-sm text-muted-foreground">
            <Link
              to="/login"
              className="text-foreground underline underline-offset-4"
            >
              Sign in with GitHub
            </Link>{" "}
            to view your account. AI chat is also available to guests.
          </p>
        )}
      </section>
    </div>
  )
}
