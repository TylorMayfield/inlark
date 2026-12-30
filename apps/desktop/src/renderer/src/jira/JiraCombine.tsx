import { Button, Checkbox, Modal } from '@inlark/ui'
import { Search } from '@inlark/ui/icons'
import { useState } from 'react'
import type { JiraAccount } from './contracts'
import { jiraError, releaseDay } from './model'
import { useReleaseNames, useReleases, useSettled } from './queries'
import { bundleLimit, bundleOf, commonName, daysApart } from './releases'
import { useJira } from './runtime'

/** Picks the releases that belong together. Mounted only while it is open. */
export function JiraCombine({
  account,
  offered,
  close,
}: {
  account: JiraAccount
  /** Ticked from the start: the open release, or those that look alike. */
  offered: string[]
  close: () => void
}) {
  const jira = useJira()
  const bundles = jira.bundlesFor(account)
  const before = offered.map((name) => bundleOf(bundles, name)).find((bundle) => !!bundle)
  const [start] = useState(() => [
    ...new Set(offered.flatMap((name) => bundleOf(bundles, name)?.releases ?? [name])),
  ])
  const [chosen, setChosen] = useState(start)
  /** Follows what the ticked releases share until the person types their own. */
  const [name, setName] = useState(() => before?.name ?? (commonName(start) || start[0] || ''))
  const [named, setNamed] = useState(!!before)
  const [typed, setTyped] = useState('')
  const text = useSettled(typed.trim())
  const releases = useReleases()
  const older = useReleaseNames(text)
  const now = Date.now()
  const match = typed.trim().toLowerCase()

  const known = new Map((releases.data ?? []).map((release) => [release.name, release]))
  const near = start.map((item) => known.get(item)?.date).find((date) => !!date) ?? null
  const distance = (item: string) => {
    const days = daysApart(known.get(item)?.date ?? null, near)
    return Number.isNaN(days) ? 1e6 : days
  }
  const others = [...known.values()]
    // What is long out is only offered when asked for.
    .filter((release) => match || !release.released)
    .map((release) => release.name)
    .concat(match ? (older.data ?? []) : [])
    .filter((item) => !start.includes(item))
    .sort((a, b) => distance(a) - distance(b) || a.localeCompare(b, undefined, { numeric: true }))
  const shown = [...new Set([...start, ...chosen, ...others])].filter((item) => {
    const release = known.get(item)
    return (
      !match ||
      item.toLowerCase().includes(match) ||
      release?.projects.some((project) => project.toLowerCase().includes(match))
    )
  })
  const ready = chosen.length > 1 && !!name.trim()

  function tick(item: string, add: boolean) {
    const next = add ? [...chosen, item] : chosen.filter((other) => other !== item)
    setChosen(next)
    // One that is named differently doesn't undo what the others had in common.
    if (!named) setName(commonName(next) || name)
  }
  function save(next: string[]) {
    jira.combine(account, before?.releases ?? [], { name, releases: next }, start)
    close()
  }
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title={before ? 'Combined releases' : 'Combine releases'}
      description="Tick the ones that go out together. Only inlark shows them as one; nothing changes in Jira."
      className="jira-combine"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (ready) save(chosen)
        }}
      >
        <label className="jira-combine-name">
          <span>Name</span>
          <input
            type="text"
            value={name}
            maxLength={120}
            spellCheck={false}
            onChange={(event) => {
              setName(event.currentTarget.value)
              setNamed(true)
            }}
          />
        </label>
        <div className="jira-search">
          <Search size={14} aria-hidden />
          <input
            type="text"
            aria-label="Find a release or project"
            placeholder="Find a release or project"
            value={typed}
            maxLength={200}
            spellCheck={false}
            onChange={(event) => setTyped(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              // Enter belongs to the search here, not to the whole form.
              if (event.key === 'Enter') event.preventDefault()
              if (event.key === 'Escape' && typed) {
                event.preventDefault()
                event.stopPropagation()
                setTyped('')
              }
            }}
          />
        </div>
        <ul className="jira-combine-list">
          {shown.map((item) => {
            const release = known.get(item)
            const taken = bundleOf(bundles, item)
            const elsewhere = taken && taken !== before && !start.includes(item)
            const ticked = chosen.includes(item)
            return (
              <li key={item}>
                <label data-disabled={elsewhere || undefined}>
                  <Checkbox
                    checked={ticked}
                    disabled={elsewhere || (!ticked && chosen.length >= bundleLimit)}
                    onCheckedChange={(add) => tick(item, add)}
                  />
                  <span className="truncate">{item}</span>
                  <span className="jira-place-about">
                    {elsewhere
                      ? `Already in ${taken.name}`
                      : release &&
                        [
                          release.projects.length > 2
                            ? `${release.projects.length} projects`
                            : release.projects.join(', '),
                          releaseDay(release, now),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                  </span>
                </label>
              </li>
            )
          })}
          {!shown.length && !older.isFetching && (
            <li className="jira-combine-note">No match for “{typed.trim()}”</li>
          )}
          {(releases.isPending || older.isFetching) && (
            <li className="jira-combine-note">Looking for releases…</li>
          )}
          {releases.error && (
            <li className="jira-combine-note" role="alert">
              {jiraError(releases.error).message}
            </li>
          )}
        </ul>
        <div className="mt-4 flex items-center gap-2">
          {before && (
            <Button variant="ghost" onClick={() => save([])}>
              Separate all
            </Button>
          )}
          <span className="flex-1" />
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!ready}>
            {before ? 'Save' : chosen.length > 1 ? `Combine ${chosen.length} releases` : 'Combine'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
