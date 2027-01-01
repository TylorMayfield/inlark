import {
  Bookmark,
  Notebook,
  TestTube,
  Ticket,
  UserRound,
  type IconComponent,
} from '@inlark/ui/icons'
import { useState } from 'react'
import { useNotes } from '../notes/runtime'
import { useShowWork } from '../notes/outside'
import { useRaindrop } from '../raindrop/runtime'
import {
  useElsewhere,
  type ElsewhereItem,
  type ElsewhereKind,
  type ElsewherePlace,
  type ElsewhereRow,
} from './useElsewhere'
import './elsewhere.css'

const places: Record<ElsewhereKind, { name: string; icon: IconComponent }> = {
  page: { name: 'Notes', icon: Notebook },
  contact: { name: 'Contacts', icon: UserRound },
  bookmark: { name: 'Raindrop', icon: Bookmark },
  test: { name: 'Zephyr', icon: TestTube },
  ticket: { name: 'Jira', icon: Ticket },
}
/** Enough to find something by. A longer list belongs in its own tab. */
const most = 10

/** The best match from each other tab, in one quiet row each above the emails found. */
export function ElsewhereResults({
  query,
  mark,
  disabled,
  show,
  showContact,
}: {
  query: string
  mark: (text: string) => React.ReactNode
  disabled: boolean
  show: (tab: 'notes' | 'jira' | 'zephyr') => void
  showContact: (id: string) => void
}) {
  const found = useElsewhere(query)
  const notes = useNotes()
  const raindrop = useRaindrop()
  const showWork = useShowWork(show)
  const [opened, setOpened] = useState({ query, kind: '' })
  const open = opened.query === query ? opened.kind : ''
  const choose = (item: ElsewhereItem) => {
    if (item.kind === 'page') {
      notes.open({ kind: 'page', id: item.id })
      show('notes')
    } else if (item.kind === 'contact') showContact(item.id)
    else if (item.kind === 'bookmark') raindrop.open(item)
    else showWork(item)
  }
  const shown = found.filter(({ rows, problem, held }) => rows.length || problem || held)
  if (!shown.length) return null
  return (
    <section aria-label="Outside your mail" className="elsewhere">
      {shown.map((place) => (
        <Place
          key={place.kind}
          place={place}
          mark={mark}
          disabled={disabled}
          open={open === place.kind}
          toggle={() => setOpened({ query, kind: open === place.kind ? '' : place.kind })}
          choose={choose}
        />
      ))}
    </section>
  )
}

function Place({
  place: { kind, rows, unknown, problem },
  mark,
  disabled,
  open,
  toggle,
  choose,
}: {
  place: ElsewherePlace
  mark: (text: string) => React.ReactNode
  disabled: boolean
  open: boolean
  toggle: () => void
  choose: (item: ElsewhereItem) => void
}) {
  const { name, icon: Icon } = places[kind]
  if (!rows.length)
    return (
      <p role={problem ? 'status' : undefined} className="elsewhere-row elsewhere-empty">
        {problem}
      </p>
    )
  const row = ({ id, item, label, detail }: ElsewhereRow, first: boolean) => (
    <li key={id} className="elsewhere-row">
      <button
        type="button"
        data-found-row
        className="elsewhere-open"
        disabled={disabled}
        aria-label={[label, detail, name].filter(Boolean).join(', ')}
        onClick={() => choose(item)}
      >
        <Icon size={15} strokeWidth={1.65} aria-hidden />
        <span className="elsewhere-label">{mark(label)}</span>
        {detail && <span className="elsewhere-detail">{mark(detail)}</span>}
      </button>
      {first &&
        (rows.length > 1 ? (
          <button type="button" className="elsewhere-more" aria-expanded={open} onClick={toggle}>
            {open
              ? 'Show less'
              : `${Math.min(rows.length, most) - 1}${unknown || rows.length > most ? '+' : ''} more in ${name}`}
          </button>
        ) : (
          <span className="elsewhere-place" aria-hidden>
            {name}
          </span>
        ))}
    </li>
  )
  return (
    <ul aria-label={name}>
      {rows.slice(0, open ? most : 1).map((found, index) => row(found, index === 0))}
    </ul>
  )
}
