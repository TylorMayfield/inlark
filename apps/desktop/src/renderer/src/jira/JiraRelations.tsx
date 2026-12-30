import { Dropdown, IconButton, MenuItem } from '@inlark/ui'
import { Check, ChevronDown, Link2, Plus, Search, X } from '@inlark/ui/icons'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { JiraRelated, JiraRelation, JiraTicketDetail } from './contracts'
import { jiraError, labelChoices, labelText } from './model'
import { useLabels, useRelations, useSettled, useTickets } from './queries'
import { useJira } from './runtime'
import { StatusMark } from './StatusMark'

/** A change to one part of the ticket. Its problem is shown beside that part. */
function useChange(ticketKey: string) {
  const { client, changed } = useJira()
  const change = useMutation(
    {
      mutationFn: (run: () => Promise<JiraTicketDetail>) => run(),
      onSuccess: changed,
      // It may have gone through, so show what Jira has now.
      onError: () => void client.invalidateQueries({ queryKey: ['ticket', ticketKey] }),
    },
    client,
  )
  return { ...change, problem: change.error && jiraError(change.error).message }
}

function Outcome({
  problem,
  removed,
  undo,
  busy,
}: {
  problem: string | null
  removed?: string
  undo: () => void
  busy: boolean
}) {
  if (problem)
    return (
      <p role="alert" className="jira-problem">
        {problem}
      </p>
    )
  if (!removed) return null
  return (
    <p role="status" className="jira-undo">
      {removed}
      <button type="button" className="jira-text-button" disabled={busy} onClick={undo}>
        Undo
      </button>
    </p>
  )
}

type Choice = { id: string; content: ReactNode }

/** A field with its matches right below it, worked with the arrow keys and Enter. */
function Picker({
  field,
  label,
  placeholder,
  text,
  setText,
  choices,
  note,
  pick,
  close,
  busy,
}: {
  field: RefObject<HTMLInputElement | null>
  label: string
  placeholder: string
  text: string
  setText: (text: string) => void
  choices: Choice[]
  /** Said in place of matches when there are none. */
  note?: string
  pick: (id: string) => void
  close: () => void
  busy: boolean
}) {
  const id = useId()
  const [active, setActive] = useState(0)
  const index = Math.min(active, choices.length - 1)
  useEffect(() => field.current?.focus({ preventScroll: true }), [field])
  // Typing brings only the field into view, so the matches are brought along each time.
  useEffect(() => {
    field.current?.parentElement?.scrollIntoView({ block: 'nearest' })
  }, [field, choices.length])
  return (
    <div className="jira-picker">
      <Search size={13} aria-hidden />
      <input
        ref={field}
        role="combobox"
        aria-label={label}
        aria-expanded={choices.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={choices[index] && `${id}-${index}`}
        aria-autocomplete="list"
        placeholder={placeholder}
        value={text}
        maxLength={200}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        readOnly={busy}
        onChange={(event) => {
          setText(event.currentTarget.value)
          setActive(0)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'ArrowDown') setActive(Math.min(index + 1, choices.length - 1))
          else if (event.key === 'ArrowUp') setActive(Math.max(index - 1, 0))
          else if (event.key === 'Enter') {
            const choice = choices[index]
            if (choice && !busy) pick(choice.id)
          } else if (event.key === 'Escape') {
            event.stopPropagation()
            close()
          } else return
          event.preventDefault()
        }}
      />
      {(choices.length > 0 || note) && (
        <div className="jira-choices">
          <div id={`${id}-list`} role="listbox" aria-label={label}>
            {choices.map((choice, position) => (
              <div
                key={choice.id}
                id={`${id}-${position}`}
                role="option"
                aria-selected={position === index}
                className="jira-choice"
                // Keeps the field focused, which is what holds the list open.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(position)}
                onClick={() => !busy && pick(choice.id)}
              >
                {choice.content}
              </div>
            ))}
          </div>
          {!choices.length && (
            <p role="status" className="jira-choices-note">
              {note}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export function JiraLabels({ detail }: { detail: JiraTicketDetail }) {
  const { services } = useJira()
  const change = useChange(detail.key)
  const [adding, setAdding] = useState(false)
  const [removed, setRemoved] = useState('')
  const opener = useRef<HTMLButtonElement>(null)
  const set = (label: string, add: boolean) => {
    setRemoved('')
    change.mutate(() => services.label(detail.key, label, add), {
      onSuccess: () => {
        setAdding(false)
        if (!add) setRemoved(label)
      },
    })
  }
  return (
    <div className="jira-labels">
      {detail.labels.map((label) => (
        <span key={label} className="jira-label">
          {label}
          <button
            type="button"
            aria-label={`Remove label ${label}`}
            title="Remove label"
            disabled={change.isPending}
            onClick={() => set(label, false)}
          >
            <X size={11} aria-hidden />
          </button>
        </span>
      ))}
      {adding ? (
        <LabelPicker
          current={detail.labels}
          busy={change.isPending}
          pick={(label) => set(label, true)}
          close={() => {
            setAdding(false)
            requestAnimationFrame(() => opener.current?.focus())
          }}
          leave={() => setAdding(false)}
        />
      ) : (
        <button
          ref={opener}
          type="button"
          className="jira-add"
          data-jira-action="label"
          title="Add a label (T)"
          onClick={() => {
            change.reset()
            setRemoved('')
            setAdding(true)
          }}
        >
          <Plus size={12} aria-hidden /> Label
        </button>
      )}
      <Outcome
        problem={change.problem}
        removed={removed && `Removed ${removed}.`}
        busy={change.isPending}
        undo={() => set(removed, true)}
      />
    </div>
  )
}

function LabelPicker({
  current,
  busy,
  pick,
  close,
  leave,
}: {
  current: string[]
  busy: boolean
  pick: (label: string) => void
  close: () => void
  /** The person moved on to something else, so the focus stays there. */
  leave: () => void
}) {
  const field = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const settled = useSettled(text, 200)
  const known = useLabels(settled)
  // A half-typed label is not offered as a new one until its matches are in.
  const waiting = settled !== text || known.isPending
  const choices = waiting ? [] : labelChoices(text, known.data ?? [], current)
  return (
    <div onBlur={() => !busy && leave()}>
      <Picker
        field={field}
        label="Add a label"
        placeholder="Find or create a label"
        text={text}
        setText={(next) => setText(labelText(next))}
        choices={choices.map(({ label, isNew }) => ({
          id: label,
          content: isNew ? (
            <>
              <Plus size={13} aria-hidden /> Create “{label}”
            </>
          ) : (
            label
          ),
        }))}
        note={
          waiting
            ? 'Looking…'
            : current.includes(text)
              ? 'This label is already on the ticket.'
              : 'Type a label.'
        }
        pick={pick}
        close={close}
        busy={busy}
      />
    </div>
  )
}

const relationName = ({ kind, outward }: Pick<JiraRelation, 'kind' | 'outward'>) =>
  `${kind}:${outward}`
const relationKey = 'jira-relation'

export function JiraLinks({ detail }: { detail: JiraTicketDetail }) {
  const { services, select } = useJira()
  const change = useChange(detail.key)
  const [adding, setAdding] = useState(false)
  const [removed, setRemoved] = useState<JiraRelated>()
  const opener = useRef<HTMLButtonElement>(null)
  const link = (other: string, relation: Pick<JiraRelation, 'kind' | 'outward'>) => {
    setRemoved(undefined)
    change.mutate(() => services.link(detail.key, other, relation), {
      onSuccess: () => setAdding(false),
    })
  }
  const unlink = (item: JiraRelated) => {
    setRemoved(undefined)
    change.mutate(() => services.unlink(detail.key, item.link!.id), {
      onSuccess: () => setRemoved(item),
    })
  }
  return (
    <section aria-label="Linked tickets" className="jira-links">
      <header>
        {detail.related.length > 0 && (
          <h3>
            Linked tickets <span className="text-faint tabular-nums">{detail.related.length}</span>
          </h3>
        )}
        {!adding && (
          <button
            ref={opener}
            type="button"
            className="jira-add"
            data-jira-action="link"
            title="Link a ticket (L)"
            onClick={() => {
              change.reset()
              setRemoved(undefined)
              setAdding(true)
            }}
          >
            <Link2 size={13} aria-hidden /> Link a ticket
          </button>
        )}
      </header>
      {adding && (
        <LinkPicker
          detail={detail}
          busy={change.isPending}
          pick={link}
          close={() => {
            setAdding(false)
            requestAnimationFrame(() => opener.current?.focus())
          }}
        />
      )}
      <Outcome
        problem={change.problem}
        removed={removed && `Unlinked ${removed.key}.`}
        busy={change.isPending}
        undo={() => removed?.link && link(removed.key, removed.link)}
      />
      {detail.related.length > 0 && (
        <div className="jira-related">
          {detail.related.map((item) => (
            <div key={item.link?.id ?? item.relation + item.key} className="jira-related-row">
              <button
                type="button"
                onClick={() => select(item.key)}
                title={`${item.key} · ${item.status.name}`}
              >
                <span className="jira-relation" title={item.relation}>
                  {item.relation}
                </span>
                <StatusMark status={item.status} />
                <span className="min-w-0 flex-1 truncate">{item.summary}</span>
                <span className="jira-key">{item.key}</span>
              </button>
              {item.link ? (
                <IconButton
                  label={`Unlink ${item.key}`}
                  className="jira-unlink"
                  disabled={change.isPending}
                  onClick={() => unlink(item)}
                >
                  <X size={13} aria-hidden />
                </IconButton>
              ) : (
                <span className="jira-unlink" />
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function LinkPicker({
  detail,
  busy,
  pick,
  close,
}: {
  detail: JiraTicketDetail
  busy: boolean
  pick: (key: string, relation: JiraRelation) => void
  close: () => void
}) {
  const field = useRef<HTMLInputElement>(null)
  const relations = useRelations(true)
  const [chosen, setChosen] = useState(() => {
    try {
      return localStorage.getItem(relationKey) ?? ''
    } catch {
      return ''
    }
  })
  const [text, setText] = useState('')
  const settled = useSettled(text.trim())
  const typed = !!text.trim()
  const found = useTickets({ text: settled }, typed && !!settled)
  // Before anything is typed, the person's own tickets are the likely ones.
  const mine = useTickets({ view: 'mine' }, !typed)
  const all = relations.data
  const relation =
    all?.find((item) => relationName(item) === chosen) ??
    all?.find((item) => /^relates to$/i.test(item.name)) ??
    all?.[0]
  const waiting = typed
    ? settled !== text.trim() || found.isPending || found.isPlaceholderData
    : mine.isPending
  const results = (typed ? found : mine).tickets ?? []
  const taken = new Set(
    detail.related
      .filter((item) => item.link && relation && relationName(item.link) === relationName(relation))
      .map((item) => item.key),
  )
  const tickets =
    !relation || (typed && waiting)
      ? []
      : results.filter((item) => item.key !== detail.key && !taken.has(item.key)).slice(0, 8)
  const failure = relations.error ?? (typed ? found.error : null)
  const choose = (item: JiraRelation) => {
    setChosen(relationName(item))
    try {
      localStorage.setItem(relationKey, relationName(item))
    } catch {
      // The choice still holds for this link.
    }
    // After the menu has given the focus back to its button.
    setTimeout(() => field.current?.focus(), 60)
  }
  return (
    <div className="jira-link-form">
      <Dropdown
        align="start"
        trigger={
          <button
            type="button"
            className="jira-relation-choice"
            aria-label={`How they are linked: ${relation?.name ?? 'loading'}`}
            disabled={!all?.length || busy}
          >
            <span className="truncate">{relation?.name ?? '…'}</span>
            <ChevronDown size={12} aria-hidden />
          </button>
        }
      >
        {all?.map((item) => (
          <MenuItem key={relationName(item)} onClick={() => choose(item)}>
            {item.name}
            {item === relation && <Check size={13} className="ml-auto" aria-hidden />}
          </MenuItem>
        ))}
      </Dropdown>
      <Picker
        field={field}
        label="Find a ticket to link"
        placeholder="Search tickets, or paste a link"
        text={text}
        setText={setText}
        choices={tickets.map((item) => ({
          id: item.key,
          content: (
            <>
              <StatusMark status={item.status} />
              <span className="min-w-0 flex-1 truncate">{item.summary}</span>
              <span className="jira-key">{item.key}</span>
            </>
          ),
        }))}
        note={
          failure
            ? jiraError(failure).message
            : all && !all.length
              ? 'This Jira has no kinds of links set up.'
              : waiting || !all
                ? 'Looking…'
                : typed
                  ? 'No other tickets found.'
                  : undefined
        }
        pick={(key) => relation && pick(key, relation)}
        close={close}
        busy={busy}
      />
      <IconButton label="Cancel (Esc)" onClick={close}>
        <X size={14} aria-hidden />
      </IconButton>
    </div>
  )
}
