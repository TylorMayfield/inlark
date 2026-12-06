import { Calendar, ChevronRight, X } from '@inlark/ui/icons'
import { Select } from '@inlark/ui'
import { useState, type FormEvent } from 'react'
import type { FollowUp, FollowUpMode } from './jmap-native'
import { followUpDays } from './follow-up'

const control =
  'rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-xs hover:bg-hover disabled:opacity-40 focus-visible:outline-2'
const muted = 'text-xs text-muted'
const tag = 'shrink-0 rounded-full bg-primary-tint px-2 py-1 text-[10px] font-medium text-primary'

export function FollowUpEditor({
  current,
  sentFolder,
  busy,
  save,
  cancel,
}: {
  current?: FollowUp
  sentFolder: boolean
  busy: boolean
  save: (days: number, mode: FollowUpMode) => void
  cancel: () => void
}) {
  const [days, setDays] = useState('3')
  const [mode, setMode] = useState<FollowUpMode>(
    current?.mode ?? (sentFolder ? 'waiting_reply' : 'follow_up'),
  )
  const parsed = followUpDays(days)
  function submit(event: FormEvent) {
    event.preventDefault()
    if (parsed !== null && !busy) save(parsed, mode)
  }
  return (
    <form
      aria-label="Set a follow-up"
      className="mt-2 grid gap-2 rounded-lg border border-border-strong p-3"
      onSubmit={submit}
    >
      <div className="flex flex-wrap gap-2">
        <label className="grid flex-1 gap-1 text-xs font-medium">
          Reminder type
          <Select
            aria-label="Reminder type"
            value={mode}
            onValueChange={setMode}
            disabled={busy}
            options={[
              { value: 'follow_up', label: 'Follow up' },
              ...(sentFolder ? [{ value: 'waiting_reply' as const, label: 'If no reply' }] : []),
            ]}
          />
        </label>
        <label className="grid w-24 gap-1 text-xs font-medium">
          In days
          <input
            className={control}
            type="number"
            min={1}
            max={90}
            step={1}
            required
            value={days}
            onChange={(e) => setDays(e.target.value)}
            disabled={busy}
          />
        </label>
      </div>
      <p className={muted}>
        {mode === 'waiting_reply'
          ? 'Returns to your inbox if Inlark can’t confirm a reply.'
          : 'Returns to the top of your inbox when it’s due.'}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <button
          className={control + ' text-primary'}
          type="submit"
          disabled={busy || parsed === null}
        >
          {current ? 'Update reminder' : 'Set reminder'}
        </button>
        <button className={control} type="button" onClick={cancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export function FollowUpList({
  entries,
  now,
  choose,
  done,
  check,
  busy,
  full,
  embedded,
  close,
  note,
}: {
  entries: FollowUp[]
  now: number
  choose: (entry: FollowUp) => void
  done: (id: string) => void
  check?: (id: string) => void
  busy: boolean
  full?: boolean
  embedded?: boolean
  close?: () => void
  note?: string
}) {
  const order = full ? [...entries].sort((a, b) => a.dueAt - b.dueAt) : entries
  return (
    <section
      aria-label={full ? 'Follow-ups' : 'Due follow-ups'}
      className={
        full
          ? 'min-h-0 flex-1 overflow-auto p-4'
          : 'border-b border-border-strong bg-sidebar px-3 py-2'
      }
    >
      {!embedded && (
        <header className="mb-1.5 flex items-center gap-2">
          <Calendar size={15} className="shrink-0 text-primary" aria-hidden />
          <h2 className={full ? 'flex-1 text-lg font-semibold' : 'flex-1 text-xs font-semibold'}>
            {full ? 'Follow-ups' : 'Due follow-ups'}
          </h2>
          {close && (
            <button type="button" aria-label="Close follow-ups" className={control} onClick={close}>
              <X size={14} aria-hidden />
            </button>
          )}
        </header>
      )}
      {note && <p className={muted}>{note}</p>}
      {full && !entries.length && !note && (
        <p className={muted}>No saved reminders. Open a message to set one.</p>
      )}
      <ul className="grid gap-1">
        {order.map((entry) => {
          const due = entry.dueAt <= now
          const status =
            entry.mode === 'waiting_reply'
              ? due
                ? 'Reply expected'
                : 'Waiting for reply'
              : 'Follow up'
          const name = entry.from?.[0]?.name || entry.from?.[0]?.email || 'Unknown sender'
          return (
            <li
              key={entry.id}
              className="flex flex-wrap items-center gap-1.5 rounded-md border border-border-strong px-2.5 py-1.5"
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left focus-visible:outline-2"
                data-mail-row
                onClick={() => choose(entry)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">
                    {entry.subject || '(No subject)'}
                  </span>
                  <span className="block truncate text-[11px] text-muted">
                    {name}
                    {full ? ' · ' + new Date(entry.dueAt).toLocaleDateString() : ''}
                  </span>
                </span>
                <span className={tag}>{status}</span>
                <ChevronRight size={12} className="shrink-0 text-muted" aria-hidden />
              </button>
              {full && check && due && entry.mode === 'waiting_reply' && (
                <button
                  type="button"
                  className={control}
                  disabled={busy}
                  onClick={() => check(entry.id)}
                >
                  Check for reply
                </button>
              )}
              <button
                type="button"
                className={control}
                disabled={busy}
                aria-label={`Mark follow-up done: ${entry.subject || 'No subject'}`}
                onClick={() => done(entry.id)}
              >
                Done
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
