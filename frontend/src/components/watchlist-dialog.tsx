import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { isRepositoryName } from "@/lib/preferences"
import { defaultEntry, isPackageName, isTagName, type WatchEntry } from "@/lib/watchlist"

/** Add (entry undefined) or edit one watchlist entry. Mount with a key so each opening starts from fresh values. */
export function WatchlistDialog({ open, onOpenChange, entry, taken, onSave }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  entry?: WatchEntry
  taken: string[]
  onSave: (entry: WatchEntry) => void
}) {
  const [form, setForm] = useState<WatchEntry>(entry ?? { repository: "", pypiPackage: "", soTag: "" })
  const field = (name: keyof WatchEntry, label: string, placeholder: string, hint: string) => (
    <div className="space-y-2">
      <label htmlFor={`watch-${name}`} className="text-sm font-medium">{label}</label>
      <Input
        id={`watch-${name}`}
        value={form[name]}
        placeholder={placeholder}
        maxLength={140}
        aria-describedby={`watch-${name}-hint`}
        onChange={(e) => setForm({ ...form, [name]: e.target.value })}
        // Suggest package and tag from a new repository name, without overwriting what the user typed.
        onBlur={name === "repository" && !entry && isRepositoryName(form.repository.trim())
          ? () => { const d = defaultEntry(form.repository.trim()); setForm({ ...form, pypiPackage: form.pypiPackage || d.pypiPackage, soTag: form.soTag || d.soTag }) }
          : undefined}
      />
      <p id={`watch-${name}-hint`} className="text-xs text-muted-foreground">{hint}</p>
    </div>
  )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            const value = { repository: form.repository.trim(), pypiPackage: form.pypiPackage.trim(), soTag: form.soTag.trim().toLowerCase() }
            if (!isRepositoryName(value.repository)) return toast.error("Use the format owner/repository.")
            if (taken.some((r) => r.toLowerCase() === value.repository.toLowerCase())) return toast.error("This repository is already on your watchlist.")
            if (value.pypiPackage && !isPackageName(value.pypiPackage)) return toast.error("Use a valid PyPI package name, or leave it empty.")
            if (value.soTag && !isTagName(value.soTag)) return toast.error("Use a valid Stack Overflow tag, or leave it empty.")
            onSave(value)
          }}
        >
          <DialogHeader>
            <DialogTitle>{entry ? "Edit watched repository" : "Watch a repository"}</DialogTitle>
            <DialogDescription>Saved in this browser only.</DialogDescription>
          </DialogHeader>
          {field("repository", "Repository", "owner/repository", "Public, or private if you signed in with GitHub.")}
          {field("pypiPackage", "PyPI package", "requests", "Optional. Download counts are shown for Python packages only.")}
          {field("soTag", "Stack Overflow tag", "python-requests", "Optional. Shows recently active community questions.")}
          <DialogFooter showCloseButton>
            <Button type="submit">{entry ? "Save changes" : "Add to watchlist"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
