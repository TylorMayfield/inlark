import type { JiraBoard, JiraBoardSprint, JiraTicket } from './contracts'

/** What a board can show: one earlier or upcoming sprint, or what is going on now. */
export type SprintStep = {
  /** A sprint's id, or `now`. */
  id: string
  name: string
  when: 'earlier' | 'now' | 'upcoming'
  sprints: string[]
  start: string | null
  end: string | null
}

export const current = 'now'

/**
 * From the oldest sprint to the furthest planned one. Sprints that run at the same time are one
 * step, as on the board itself. Empty for a board without sprints.
 */
export function sprintSteps(board: JiraBoard, all: JiraBoardSprint[] = []): SprintStep[] {
  if (!board.sprints.length && !all.length) return []
  const running = new Set(board.sprints.map((sprint) => sprint.id))
  const others = (state: JiraBoardSprint['state'], when: SprintStep['when']) =>
    all
      .filter((sprint) => sprint.state === state && !running.has(sprint.id))
      .map((sprint) => ({ ...sprint, when, sprints: [sprint.id] }))
  return [
    ...others('closed', 'earlier'),
    {
      id: current,
      name: board.sprints.map((sprint) => sprint.name).join(', ') || 'No sprint running',
      when: 'now',
      sprints: [...running],
      start:
        (board.sprints.length === 1 && all.find((sprint) => running.has(sprint.id))?.start) || null,
      end: board.sprints.length === 1 ? board.sprints[0]!.end : null,
    },
    ...others('future', 'upcoming'),
  ]
}

const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0)

function date(value: string, today: number) {
  const time = new Date(value)
  return time.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    // January needs no year in December, but last January does.
    year: Math.abs(time.getTime() - today) < 300 * 86_400_000 ? undefined : 'numeric',
  })
}

/** The days a sprint in the list covers. */
export function sprintDates({ start, end }: SprintStep, today: number) {
  return [start, end].flatMap((value) => (value ? [date(value, today)] : [])).join(' to ')
}

/** When a sprint ends, ended or starts, and how far along it is once its tickets are known. */
export function sprintFacts(step: SprintStep, tickets: JiraTicket[] | undefined, today: number) {
  const end = step.end ? Date.parse(step.end) : NaN
  const days = Math.round((midnight(end) - midnight(today)) / 86_400_000)
  const time =
    step.when === 'upcoming'
      ? step.start
        ? `starts ${date(step.start, today)}`
        : 'not planned yet'
      : !Number.isFinite(days)
        ? ''
        : step.when === 'earlier'
          ? `ended ${date(step.end!, today)}`
          : days < 0
            ? days === -1
              ? 'ended yesterday'
              : `ended ${-days} days ago`
            : days === 0
              ? 'ends today'
              : days === 1
                ? 'ends tomorrow'
                : `${days} days left`
  const total = tickets?.length ?? 0
  const done = tickets?.filter((ticket) => ticket.status.stage === 'done').length ?? 0
  const progress = !total
    ? ''
    : step.when === 'upcoming'
      ? `${total} ${total === 1 ? 'ticket' : 'tickets'}`
      : `${done} of ${total} done`
  return [time, progress].filter(Boolean).join(' · ')
}
