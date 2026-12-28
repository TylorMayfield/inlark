import { Button, IconButton, Modal, Notice, Select } from '@inlark/ui'
import { Plus, X } from '@inlark/ui/icons'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import type { NativeMessage } from '../contracts'
import {
  followChoices,
  follows,
  parseSender,
  type TrackedProject,
  type TrackedTopic,
} from './tracking'
import { smartSender } from '../../smart-inbox'
import { TrackingError, type Tracking } from './useTracking'
import './tracking.css'

const errorText = (cause: unknown, fallback: string) =>
  cause instanceof TrackingError
    ? cause.message
    : typeof cause === 'string' && cause.length < 240
      ? cause
      : fallback
const label = 'grid gap-1.5 text-[12px] text-secondary'
const field =
  'h-9 w-full min-w-0 rounded-md border border-border-strong bg-field px-2.75 text-[13px] text-foreground focus-visible:border-primary-solid focus-visible:outline-none'
const newTopic = ''

/** Puts one or more conversations under a topic, and chooses whose new mail joins them. */
export function TrackDialog({
  tracking,
  messages,
  inbox,
  ownAddresses,
  close,
  onTracked,
}: {
  tracking: Tracking
  messages: readonly NativeMessage[]
  /** The loaded inbox, to say what else will be included. */
  inbox: readonly NativeMessage[]
  ownAddresses: readonly string[]
  close: () => void
  onTracked: (name: string) => void
}) {
  const { projects, rules } = tracking
  const [choices] = useState(() => followChoices(messages, ownAddresses))
  const [follow, setFollow] = useState<Record<string, string>>(() =>
    Object.fromEntries(choices.map((choice) => [choice.address, choice.suggested])),
  )
  const existing = useMemo(
    () => [...projects].sort((a, b) => Number(!!rules[b.id]) - Number(!!rules[a.id])),
    [projects, rules],
  )
  const [topic, setTopic] = useState(newTopic)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const senders = [...new Set(Object.values(follow).filter(Boolean))]
  const chosen = new Set(messages.map((message) => message.threadId))
  const also = inbox.filter(
    (message) =>
      !chosen.has(message.threadId) &&
      !tracking.find(message) &&
      follows(senders, smartSender(message)),
  ).length
  const target: TrackedProject | undefined = projects.find((project) => project.id === topic)
  const canSave = tracking.ready && !busy && (!!target || !!name.trim())

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!canSave) return
    setBusy(true)
    setError('')
    // The same name means the same topic, not a second one beside it.
    const same = projects.find(
      (project) => project.name.toLowerCase() === name.trim().toLowerCase(),
    )
    const to = target ?? same
    try {
      await tracking.track(to ? { id: to.id } : { name: name.trim() }, messages, senders)
      onTracked(to?.name ?? name.trim())
      close()
    } catch (cause) {
      if (cause instanceof TrackingError) setTopic(cause.topicId)
      setError(errorText(cause, 'Could not start tracking. Try again.'))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
      title={messages.length === 1 ? 'Track this email' : `Track ${messages.length} conversations`}
      description="Keep related emails together at the top of your inbox."
      initialFocus={input}
      className="w-[min(480px,calc(100vw-40px))]"
    >
      <form className="grid gap-5" onSubmit={(event) => void save(event)}>
        {existing.length > 0 && (
          <div role="group" aria-label="Topic" className="flex flex-wrap gap-1.5">
            {existing.map((project) => (
              <button
                key={project.id}
                type="button"
                className="track-chip"
                aria-pressed={topic === project.id}
                disabled={busy}
                onClick={() => setTopic(project.id)}
              >
                <span className="truncate">{project.name}</span>
              </button>
            ))}
            <button
              type="button"
              className="track-chip"
              aria-pressed={!target}
              disabled={busy}
              onClick={() => {
                setTopic(newTopic)
                requestAnimationFrame(() => input.current?.focus())
              }}
            >
              <Plus size={13} aria-hidden /> New topic
            </button>
          </div>
        )}
        {!target && (
          <label className={label}>
            What are these about?
            <input
              ref={input}
              className={field}
              value={name}
              placeholder="For example, New job"
              maxLength={100}
              disabled={busy}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </label>
        )}
        {choices.length > 0 && (
          <div className="grid gap-2">
            <p className="text-[12px] text-secondary">Also add new emails from</p>
            <div className="grid max-h-56 gap-1.5 overflow-y-auto">
              {choices.map(({ address, domain }) => (
                <Select
                  key={address}
                  aria-label={`New emails from ${address}`}
                  value={follow[address]}
                  disabled={busy}
                  options={[
                    ...(domain ? [{ value: domain, label: `Anyone at ${domain}` }] : []),
                    { value: address, label: address },
                    { value: '', label: 'Don’t add new emails' },
                  ]}
                  onValueChange={(value) =>
                    setFollow((current) => ({ ...current, [address]: value }))
                  }
                />
              ))}
            </div>
            <p className="text-[12px] text-muted empty:hidden" aria-live="polite">
              {also > 0 &&
                `Also brings in ${also} more ${also === 1 ? 'conversation' : 'conversations'} from your inbox.`}
            </p>
          </div>
        )}
        {error && <Notice>{error}</Notice>}
        <div className="flex justify-end gap-2">
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!canSave}>
            {busy ? 'Adding…' : 'Track'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/** Renames a topic and changes whose new mail joins it. */
export function EditTopicDialog({
  tracking,
  topic,
  close,
  onStop,
}: {
  tracking: Tracking
  topic: TrackedTopic
  close: () => void
  onStop: () => void
}) {
  const [name, setName] = useState(topic.name)
  const [senders, setSenders] = useState(topic.senders)
  const [adding, setAdding] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function withAdded(): string[] | undefined {
    if (!adding.trim()) return senders
    const sender = parseSender(adding)
    if (!sender) {
      setError('Enter an email address or a domain, such as example.com.')
      return undefined
    }
    return senders.includes(sender) ? senders : [...senders, sender]
  }
  function add() {
    const next = withAdded()
    if (!next) return
    setSenders(next)
    setAdding('')
    setError('')
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    const next = withAdded()
    if (!name.trim() || busy || !next) return
    setBusy(true)
    setError('')
    try {
      await tracking.update(topic.id, name.trim(), next)
      close()
    } catch (cause) {
      setError(errorText(cause, 'Could not save your changes. Try again.'))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
      title="Edit topic"
      className="w-[min(480px,calc(100vw-40px))]"
    >
      <form className="grid gap-5" onSubmit={(event) => void save(event)}>
        <label className={label}>
          Name
          <input
            className={field}
            value={name}
            maxLength={100}
            required
            disabled={busy}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </label>
        <div className="grid gap-2">
          <p className="text-[12px] text-secondary">
            New emails from these senders join by themselves
          </p>
          {senders.length > 0 && (
            <ul className="grid gap-0.5">
              {senders.map((sender) => (
                <li
                  key={sender}
                  className="flex min-w-0 items-center gap-2 rounded-md py-0.5 pl-2.75 text-[13px] hover:bg-hover"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {sender.includes('@') ? sender : `Anyone at ${sender}`}
                  </span>
                  <IconButton
                    label={`Stop adding emails from ${sender}`}
                    className="grid size-7 min-h-7 place-items-center rounded p-0 text-muted hover:text-strong"
                    disabled={busy}
                    onClick={() =>
                      setSenders((current) => current.filter((item) => item !== sender))
                    }
                  >
                    <X size={14} aria-hidden />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <input
              className={field}
              aria-label="Add a sender"
              placeholder="Add an address or example.com"
              value={adding}
              disabled={busy}
              onChange={(event) => setAdding(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !adding.trim()) return
                event.preventDefault()
                add()
              }}
            />
            <Button disabled={busy || !adding.trim()} onClick={add}>
              Add
            </Button>
          </div>
        </div>
        {error && <Notice>{error}</Notice>}
        <div className="flex items-center gap-2">
          <Button variant="ghost" className="mr-auto" disabled={busy} onClick={onStop}>
            Stop tracking
          </Button>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
