import { Dropdown, MenuItem } from '@inlark/ui'
import { Check, ChevronDown, ChevronLeft, ChevronRight } from '@inlark/ui/icons'
import { useQuery } from '@tanstack/react-query'
import { Fragment } from 'react'
import type { JiraTicket } from './contracts'
import { useJira } from './runtime'
import { sprintDates, sprintFacts, type SprintStep } from './sprints'

/** All of a board's sprints. Read after the board, which doesn't wait for them. */
export function useSprints(board: string | undefined) {
  const { client, services } = useJira()
  return useQuery(
    {
      queryKey: ['sprints', board],
      queryFn: () => services.sprints(board!),
      staleTime: 5 * 60_000,
      enabled: !!board,
    },
    client,
  )
}

const groups = [
  ['upcoming', 'Upcoming'],
  ['now', 'Now'],
  ['earlier', 'Earlier'],
] as const

/** The sprint a board shows, with ways to the ones before and after it. */
export function JiraSprints({
  steps,
  step,
  go,
  tickets,
  now,
  failed,
  loading,
  retry,
}: {
  steps: SprintStep[]
  step: SprintStep
  go: (id: string) => void
  /** Undefined until they are loaded. */
  tickets: JiraTicket[] | undefined
  now: number
  failed: boolean
  loading: boolean
  retry: () => void
}) {
  const index = steps.indexOf(step)
  const before = steps[index - 1]
  const after = steps[index + 1]
  const facts = sprintFacts(step, tickets, now)
  return (
    <span className="jira-sprint">
      {/* Kept before the name, so they stay under the pointer when its length changes. */}
      <span className="jira-sprint-arrows">
        <button
          type="button"
          aria-label="Earlier sprint"
          title={before ? `${before.name} ([)` : 'No earlier sprint'}
          disabled={!before}
          onClick={() => before && go(before.id)}
        >
          <ChevronLeft size={14} aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Later sprint"
          title={after ? `${after.name} (])` : 'No later sprint'}
          disabled={!after}
          onClick={() => after && go(after.id)}
        >
          <ChevronRight size={14} aria-hidden />
        </button>
      </span>
      <Dropdown
        align="start"
        className="jira-sprint-menu"
        trigger={
          <button
            type="button"
            className="jira-sprint-name"
            aria-label={`Sprint: ${step.name}`}
            title={step.name}
          >
            <span>{step.name}</span>
            <ChevronDown size={12} aria-hidden />
          </button>
        }
      >
        {groups.map(([when, label]) => {
          // Newest first, so the sprints around now are at the top.
          const items = steps.filter((item) => item.when === when).reverse()
          return (
            items.length > 0 && (
              <Fragment key={when}>
                <p className="jira-sprint-group">{label}</p>
                {items.map((item) => (
                  <MenuItem key={item.id} onClick={() => go(item.id)}>
                    <span className="jira-sprint-item">{item.name}</span>
                    <span className="jira-sprint-dates">{sprintDates(item, now)}</span>
                    <span className="jira-sprint-check">
                      {item === step && <Check size={13} aria-label="Shown now" />}
                    </span>
                  </MenuItem>
                ))}
              </Fragment>
            )
          )
        })}
        {(loading || failed) && (
          <MenuItem disabled={loading} onClick={retry}>
            {loading ? 'Loading other sprints…' : 'Couldn’t load other sprints. Try again'}
          </MenuItem>
        )}
      </Dropdown>
      {facts && <span className="jira-sprint-facts">{facts}</span>}
    </span>
  )
}
