import type { ReactNode } from 'react'
import type { NativeAddress } from '../contracts'

const link =
  'rounded text-foreground underline underline-offset-2 hover:text-strong focus-visible:outline-2'

export function SearchLink({ run, children }: { run: () => void; children: ReactNode }) {
  return (
    <button type="button" className={link} onClick={run}>
      {children}
    </button>
  )
}

/** People whose names match what is being typed, in one line above the results. */
export function PeopleLine({
  people,
  choose,
}: {
  people: readonly NativeAddress[]
  choose: (person: NativeAddress) => void
}) {
  if (!people.length) return null
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 px-5 pt-3 text-[13px] text-muted @max-[560px]:px-4">
      Mail with
      {people.map((person) => (
        <button
          key={person.email}
          type="button"
          className="min-w-0 truncate rounded text-foreground hover:text-strong hover:underline hover:underline-offset-2 focus-visible:outline-2"
          title={person.email}
          onClick={() => choose(person)}
        >
          {person.name || person.email}
        </button>
      ))}
    </p>
  )
}

/** Says when the results come from this device, and offers the rest of Gmail. */
export function SavedReach({ whole, askGmail }: { whole: boolean; askGmail: () => void }) {
  return whole ? (
    <>
      Not here? <SearchLink run={askGmail}>Search Gmail</SearchLink>
    </>
  ) : (
    <>
      Older mail is still being saved. <SearchLink run={askGmail}>Search Gmail</SearchLink> for the
      rest.
    </>
  )
}
