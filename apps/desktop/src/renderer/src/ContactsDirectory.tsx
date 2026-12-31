import { friendlyError } from '@inlark/core'
import { useBeforeRestart } from './before-restart'
import { ActiveSubscriptions } from './ActiveSubscriptions'
import type { useSenderCleanup } from './SenderCleanup'
import { invoke } from '@tauri-apps/api/core'
import { Download, Mail, Search, Trash2, UserRound, X } from '@inlark/ui/icons'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ContextMenuTarget, useContextMenuTrigger, Notice } from '@inlark/ui'
import { copyContextText } from './ContextMenus'
import { ScreenHeader } from './ScreenHeader'
import { contactsCSV, contactsVCard, importContacts, type ImportContacts } from './contact-files'
import {
  addressFields,
  addressLine,
  blankAddress,
  blankContact,
  contactName,
  contactSearch,
  fieldLimit,
  importLimit,
  normalizeContact,
  previewImport,
  valueFields,
  type Contact,
  type ContactAddress,
  type ContactBook,
  type LabeledValue,
} from './contacts'

const button =
  'rounded-md border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
const primary = button + ' border-primary/45 text-primary'
const input =
  'min-w-0 w-full rounded-md border border-border-strong bg-field px-2.75 py-2 text-[13px] text-foreground'
const subtle = 'text-xs text-muted'
const control =
  'rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
const labelStyle = 'grid min-w-0 gap-1 text-xs font-medium text-muted'
const infoFields = [
  ['displayName', 'Display name'],
  ['givenName', 'First name'],
  ['familyName', 'Last name'],
  ['additionalName', 'Middle name'],
  ['prefix', 'Prefix'],
  ['suffix', 'Suffix'],
  ['nickname', 'Nickname'],
  ['organization', 'Company'],
  ['jobTitle', 'Job title'],
  ['birthday', 'Birthday'],
] as const
const captions = { emails: 'Email', phones: 'Phone', websites: 'Website' } as const
const addressLabels = {
  street: 'Street',
  city: 'City',
  region: 'State / region',
  postalCode: 'ZIP / postal code',
  country: 'Country',
}

function labelText(value: LabeledValue) {
  return value.label ? value.label + ': ' + value.value : value.value
}
function initials(value: string) {
  return value
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
    .toLocaleUpperCase()
}
function readableBirthday(value: string) {
  const includeYear = !value.startsWith('--')
  const iso = includeYear ? value : '2000' + value.slice(1)
  const date = new Date(iso + 'T00:00:00Z')
  if (!Number.isFinite(date.valueOf())) return value
  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    day: 'numeric',
    year: includeYear ? 'numeric' : undefined,
    timeZone: 'UTC',
  }).format(date)
}
function validRecipient(value: string) {
  return value.length <= 254 && /^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/u.test(value)
}
function errorText(error: unknown, fallback: string) {
  return friendlyError(error, fallback)
}

function ContactForm({
  draft,
  update,
  cancel,
  save,
  busy,
}: {
  draft: Contact
  update: (next: Contact) => void
  cancel: () => void
  save: () => void
  busy: boolean
}) {
  const setAddress = (i: number, change: Partial<ContactAddress>) =>
    update({
      ...draft,
      addresses: draft.addresses.map((a, index) => (index === i ? { ...a, ...change } : a)),
    })
  return (
    <form
      aria-label="Edit contact"
      className="grid gap-5 p-4 sm:p-6"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">{draft.displayName || 'Contact details'}</h3>
        <div className="flex gap-2">
          <button type="button" className={button} disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className={primary} disabled={busy}>
            Save contact
          </button>
        </div>
      </div>
      <fieldset disabled={busy} className="grid gap-5">
        <fieldset className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
          <legend className="mb-2 text-sm font-semibold">Details</legend>
          {infoFields.map(([key, label]) => (
            <label className={labelStyle} key={key}>
              {label}
              <input
                className={input}
                maxLength={key === 'birthday' ? 16 : 256}
                value={draft[key]}
                placeholder={key === 'birthday' ? 'YYYY-MM-DD or --MM-DD' : undefined}
                onChange={(e) => update({ ...draft, [key]: e.target.value })}
              />
            </label>
          ))}
        </fieldset>
        {valueFields.map((key) => (
          <fieldset key={key} className="grid gap-2 border-t border-border pt-2">
            <legend className="pr-2 text-sm font-semibold">
              {key === 'emails'
                ? 'Email addresses'
                : key === 'phones'
                  ? 'Phone numbers'
                  : 'Websites'}
            </legend>
            {draft[key].map((entry, i) => (
              <div key={i} className="flex min-w-0 items-end gap-2">
                <label className={labelStyle + ' w-[30%]'}>
                  <span className="sr-only">
                    {captions[key]} {i + 1} label
                  </span>
                  <input
                    className={input}
                    value={entry.label}
                    maxLength={64}
                    placeholder="Label"
                    onChange={(e) =>
                      update({
                        ...draft,
                        [key]: draft[key].map((v, index) =>
                          index === i ? { ...v, label: e.target.value } : v,
                        ),
                      })
                    }
                  />
                </label>
                <label className={labelStyle + ' flex-1'}>
                  <span className="sr-only">
                    {captions[key]} {i + 1}
                  </span>
                  <input
                    className={input}
                    value={entry.value}
                    maxLength={512}
                    placeholder={
                      key === 'emails'
                        ? 'name@example.com'
                        : key === 'phones'
                          ? '+1 (555) 010-1234'
                          : 'https://example.com'
                    }
                    onChange={(e) =>
                      update({
                        ...draft,
                        [key]: draft[key].map((v, index) =>
                          index === i ? { ...v, value: e.target.value } : v,
                        ),
                      })
                    }
                  />
                </label>
                <button
                  type="button"
                  className={control}
                  aria-label={'Remove ' + captions[key].toLowerCase() + ' ' + (i + 1)}
                  onClick={() =>
                    update({ ...draft, [key]: draft[key].filter((_, index) => i !== index) })
                  }
                >
                  <X size={15} aria-hidden />
                </button>
              </div>
            ))}
            <button
              type="button"
              className={button + ' justify-self-start'}
              disabled={draft[key].length >= fieldLimit}
              onClick={() => update({ ...draft, [key]: [...draft[key], { label: '', value: '' }] })}
            >
              Add {captions[key].toLowerCase()}
            </button>
          </fieldset>
        ))}
        <fieldset className="grid gap-3 border-t border-border pt-2">
          <legend className="pr-2 text-sm font-semibold">Mailing addresses</legend>
          {draft.addresses.map((a, i) => (
            <fieldset
              key={i}
              className="grid grid-cols-1 gap-2 rounded-md border border-border p-2 @sm:grid-cols-2"
            >
              <legend className="px-1 text-xs text-muted">Address {i + 1}</legend>
              <label className={labelStyle}>
                Label
                <input
                  value={a.label}
                  className={input}
                  maxLength={64}
                  onChange={(e) => setAddress(i, { label: e.target.value })}
                />
              </label>
              {addressFields.map((key) => (
                <label key={key} className={labelStyle}>
                  {addressLabels[key]}
                  {key === 'street' ? (
                    <textarea
                      value={a.street}
                      className={input}
                      rows={2}
                      maxLength={1000}
                      onChange={(e) => setAddress(i, { street: e.target.value })}
                    />
                  ) : (
                    <input
                      value={a[key]}
                      className={input}
                      maxLength={256}
                      onChange={(e) => setAddress(i, { [key]: e.target.value })}
                    />
                  )}
                </label>
              ))}
              <button
                className={button + ' self-end justify-self-start'}
                type="button"
                onClick={() =>
                  update({ ...draft, addresses: draft.addresses.filter((_, index) => i !== index) })
                }
              >
                Remove address
              </button>
            </fieldset>
          ))}
          <button
            className={button + ' justify-self-start'}
            type="button"
            disabled={draft.addresses.length >= fieldLimit}
            onClick={() => update({ ...draft, addresses: [...draft.addresses, blankAddress()] })}
          >
            Add address
          </button>
        </fieldset>
        <label className={labelStyle}>
          Tags (one per line)
          <textarea
            rows={2}
            key={draft.id}
            className={input}
            maxLength={2048}
            defaultValue={draft.tags.join('\n')}
            onChange={(e) =>
              update({ ...draft, tags: e.target.value.split('\n').map((t) => t.trim()) })
            }
          />
        </label>
        <label className={labelStyle}>
          Notes
          <textarea
            className={input}
            value={draft.notes}
            onChange={(e) => update({ ...draft, notes: e.target.value })}
            rows={3}
            maxLength={8000}
          />
        </label>
      </fieldset>
    </form>
  )
}

function ContactCard({
  contact,
  edit,
  remove,
  compose,
}: {
  contact: Contact
  edit: () => void
  remove: () => void
  compose?: (email: string) => void
}) {
  const display = contactName(contact)
  const contextMenu = useContextMenuTrigger(
    [
      ...(compose && contact.emails[0]?.value && validRecipient(contact.emails[0].value)
        ? [
            {
              label: 'Write email',
              icon: <Mail size={14} />,
              onSelect: () => compose(contact.emails[0].value),
            },
          ]
        : []),
      { label: 'Edit contact', onSelect: edit },
      { label: 'Copy name', onSelect: () => copyContextText(display) },
      ...(contact.emails[0]?.value
        ? [
            {
              label: 'Copy email address',
              onSelect: () => copyContextText(contact.emails[0].value),
            },
          ]
        : []),
      { separator: true },
      { label: 'Delete contact…', icon: <Trash2 size={14} />, danger: true, onSelect: remove },
    ],
    'Contact actions',
  )
  const structured = [
    contact.prefix,
    contact.givenName,
    contact.additionalName,
    contact.familyName,
    contact.suffix,
  ]
    .filter(Boolean)
    .join(' ')
  const role = [contact.jobTitle, contact.organization].filter(Boolean).join(' · ')
  return (
    <article {...contextMenu} className="p-4 sm:p-6" aria-label="Contact card">
      <header className="flex flex-wrap items-start gap-3 border-b border-border pb-5">
        <div
          aria-hidden
          className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary/15 text-sm font-semibold text-primary"
        >
          {initials(display)}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-xl font-semibold">{display}</h3>
          {role && <p className="mt-1 break-words text-sm text-muted">{role}</p>}
        </div>
        <div className="flex gap-2">
          <button type="button" className={button} onClick={edit}>
            Edit
          </button>
          <button
            type="button"
            className={control}
            aria-label="Delete contact"
            title="Delete contact"
            onClick={remove}
          >
            <Trash2 size={16} aria-hidden />
          </button>
        </div>
      </header>
      <div className="mt-5 grid gap-5 text-sm @sm:grid-cols-2">
        {((structured && structured !== display) || contact.nickname || contact.birthday) && (
          <section className="grid content-start gap-1.5">
            <h4 className="text-xs font-semibold text-muted">Personal</h4>
            {structured && structured !== display && <p className="break-words">{structured}</p>}
            {contact.nickname && <p className="break-words">Nickname: {contact.nickname}</p>}
            {contact.birthday && <p>Birthday: {readableBirthday(contact.birthday)}</p>}
          </section>
        )}
        {valueFields.map(
          (key) =>
            contact[key].length > 0 && (
              <section key={key} className="grid min-w-0 content-start gap-1.5">
                <h4 className="text-xs font-semibold text-muted">
                  {key === 'emails' ? 'Email' : key === 'phones' ? 'Phone' : 'Website'}
                </h4>
                {contact[key].map((value, i) => (
                  <div className="flex min-w-0 items-start gap-2" key={i}>
                    <span className="min-w-0 break-all">{labelText(value)}</span>
                    {key === 'emails' && compose && validRecipient(value.value) && (
                      <button
                        className={control + ' -my-1 shrink-0'}
                        type="button"
                        aria-label={'Compose to ' + value.value}
                        title="Compose email"
                        onClick={() => compose(value.value)}
                      >
                        <Mail size={14} aria-hidden />
                      </button>
                    )}
                  </div>
                ))}
              </section>
            ),
        )}
        {contact.addresses.length > 0 && (
          <section className="grid content-start gap-2">
            <h4 className="text-xs font-semibold text-muted">Mailing addresses</h4>
            {contact.addresses.map((address, i) => (
              <div key={i}>
                {address.label && <p className="text-xs text-muted">{address.label}</p>}
                <p className="break-words whitespace-pre-line">{addressLine(address)}</p>
              </div>
            ))}
          </section>
        )}
        {contact.tags.length > 0 && (
          <section className="grid content-start gap-1.5">
            <h4 className="text-xs font-semibold text-muted">Tags</h4>
            <div className="flex flex-wrap gap-1">
              {contact.tags.map((tag) => (
                <span
                  key={tag}
                  className="max-w-full break-words rounded-full bg-raised px-2 py-0.5 text-xs"
                >
                  {tag}
                </span>
              ))}
            </div>
          </section>
        )}
        {contact.notes && (
          <section className="grid gap-1.5 @sm:col-span-2">
            <h4 className="text-xs font-semibold text-muted">Notes</h4>
            <p className="break-words whitespace-pre-wrap">{contact.notes}</p>
          </section>
        )}
      </div>
    </article>
  )
}

function ContactsBook({
  close,
  compose,
  views,
  show = '',
}: {
  close: () => void
  compose?: (email: string) => void
  /** The directory's view switch, placed under the header so the title stays in the card's corner. */
  views?: ReactNode
  show?: string
}) {
  const [book, setBook] = useState<ContactBook | null>(null)
  const [loadError, setLoadError] = useState('')
  const [reload, setReload] = useState(0)
  const [selected, setSelected] = useState(show)
  const [draft, setDraft] = useState<Contact | null>(null)
  useBeforeRestart(() => !draft || 'Save or close the contact first.')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(150)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pendingDelete, setPendingDelete] = useState(false)
  const [incoming, setIncoming] = useState<(ImportContacts & { filename: string }) | null>(null)
  const operation = useRef(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let current = true
    void invoke<ContactBook>('contacts_list').then(
      (value) => {
        if (current) setBook(value)
      },
      (reason) => {
        if (current) setLoadError(errorText(reason, 'Could not load local contacts.'))
      },
    )
    return () => {
      current = false
    }
  }, [reload])

  const contacts = book?.contacts ?? []
  const chosen = contacts.find((c) => c.id === selected)
  const filtered = useMemo(
    () =>
      (book?.contacts ?? [])
        .filter((c) => !query || contactSearch(c, query))
        .sort((a, b) => contactName(a).localeCompare(contactName(b))),
    [book, query],
  )
  const imported = useMemo(
    () => incoming && previewImport(book?.contacts ?? [], incoming.contacts),
    [book, incoming],
  )
  const number = new Intl.NumberFormat()
  useEffect(() => {
    if (book) searchRef.current?.focus({ preventScroll: true })
  }, [book !== null])

  async function task(work: () => Promise<void>) {
    if (operation.current) return
    operation.current = true
    setBusy(true)
    setStatus('')
    setError('')
    try {
      await work()
    } catch (reason) {
      setError(errorText(reason, 'Could not finish the contacts operation.'))
    } finally {
      operation.current = false
      setBusy(false)
    }
  }
  async function write(next: Contact[]) {
    if (!book) throw new Error('Wait for contacts to load.')
    const result = await invoke<ContactBook>('contacts_save', {
      expectedRevision: book.revision,
      contacts: next,
    })
    setBook(result)
  }
  function add() {
    setSelected('')
    setDraft(blankContact())
    setPendingDelete(false)
    setIncoming(null)
    setError('')
    setStatus('')
  }
  function save() {
    if (!draft) return
    void task(async () => {
      const contact = normalizeContact(draft)
      const next = contacts.some((c) => c.id === contact.id)
        ? contacts.map((c) => (c.id === contact.id ? contact : c))
        : [...contacts, contact]
      await write(next)
      setSelected(contact.id)
      setDraft(null)
      setStatus('Contact saved.')
    })
  }
  function remove() {
    if (!chosen) return
    void task(async () => {
      await write(contacts.filter((c) => c.id !== chosen.id))
      setPendingDelete(false)
      setSelected('')
      setStatus('Contact deleted.')
    })
  }
  function read(file: File | undefined) {
    if (!file) return
    void task(async () => {
      if (file.size > importLimit) throw new Error('Choose a vCard or CSV file smaller than 32 MB.')
      const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      const result = importContacts(content, file.name)
      setIncoming({ ...result, filename: file.name })
      setSelected('')
      setPendingDelete(false)
    })
  }
  function bringIn() {
    if (!imported?.accepted.length) return
    void task(async () => {
      await write([...contacts, ...imported.accepted])
      setSelected(imported.accepted[0].id)
      setQuery('')
      setIncoming(null)
      setStatus(
        'Imported ' +
          number.format(imported.accepted.length) +
          ' ' +
          (imported.accepted.length === 1 ? 'contact.' : 'contacts.'),
      )
    })
  }
  function download(format: 'vcf' | 'csv') {
    void task(async () => {
      const content = format === 'vcf' ? contactsVCard(contacts) : contactsCSV(contacts)
      const path = await invoke<string>('contacts_export', { content, format })
      setStatus('Saved to Downloads: ' + (path.split(/[\\/]/).at(-1) ?? path))
    })
  }
  return (
    <section
      aria-label="Contacts directory"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <ScreenHeader
        title="Contacts"
        subtitle={`${number.format(contacts.length)} ${contacts.length === 1 ? 'contact' : 'contacts'} · On this device`}
        className="flex-wrap items-center gap-2"
        bordered={!views}
      >
        <input
          className="hidden"
          ref={fileRef}
          type="file"
          aria-label="Import contacts file"
          accept=".vcf,.vcard,.csv,text/csv,text/vcard"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            read(file)
          }}
        />
        <button className={primary} type="button" disabled={!book || busy || !!draft} onClick={add}>
          New contact
        </button>
        <button
          className={button}
          type="button"
          disabled={!book || busy || !!draft}
          onClick={() => fileRef.current?.click()}
        >
          Import
        </button>
        <details className="relative">
          <summary
            className={button + ' inline-flex cursor-pointer list-none items-center gap-1.5'}
          >
            <Download size={13} aria-hidden /> Export
          </summary>
          <div className="absolute right-0 z-20 mt-1 grid w-36 gap-1 rounded-md border border-border-strong bg-surface p-1.5 shadow-lg">
            <button
              className={button}
              type="button"
              disabled={!contacts.length || busy}
              onClick={(e) => {
                e.currentTarget.closest('details')?.removeAttribute('open')
                download('vcf')
              }}
            >
              All as vCard
            </button>
            <button
              className={button}
              type="button"
              disabled={!contacts.length || busy}
              onClick={(e) => {
                e.currentTarget.closest('details')?.removeAttribute('open')
                download('csv')
              }}
            >
              All as CSV
            </button>
          </div>
        </details>
        <button
          className={control}
          type="button"
          aria-label={draft ? 'Cancel editing contact' : 'Close contacts'}
          disabled={busy}
          onClick={() => {
            if (draft) {
              setDraft(null)
              setStatus('Unsaved changes discarded.')
            } else close()
          }}
        >
          <X size={17} aria-hidden />
        </button>
      </ScreenHeader>
      {views}
      {status && (
        <p role="status" className="border-b border-border px-4 py-2 text-xs text-muted">
          {status}
        </p>
      )}
      {error && <Notice layout="bar">{error}</Notice>}
      {!book ? (
        loadError ? (
          <Notice
            layout="page"
            className="flex-1"
            action={{
              label: 'Try again',
              run: () => {
                setLoadError('')
                setReload((r) => r + 1)
              },
            }}
          >
            {loadError}
          </Notice>
        ) : (
          <div className="p-4">
            <p role="status" className={subtle}>
              Loading contacts…
            </p>
          </div>
        )
      ) : (
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(100px,30%)_minmax(0,1fr)] md:grid-cols-[minmax(190px,0.54fr)_minmax(0,1fr)] md:grid-rows-1">
          <div className="flex min-h-0 min-w-0 flex-col border-b border-border-strong md:border-r md:border-b-0">
            <label className="input-group m-3">
              <Search size={15} aria-hidden />
              <span className="sr-only">Search contacts</span>
              <input
                type="search"
                ref={searchRef}
                placeholder="Find a contact"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setLimit(150)
                }}
              />
            </label>
            <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
              {filtered.length === 0 && (
                <p className={subtle + ' px-2 py-3'}>
                  {query ? 'No matching contacts.' : 'No contacts yet.'}
                </p>
              )}
              <ul aria-label="Contact list">
                {filtered.slice(0, limit).map((c) => (
                  <ContextMenuTarget
                    key={c.id}
                    label="Contact actions"
                    items={[
                      {
                        label: 'Open contact',
                        icon: <UserRound size={14} />,
                        disabled: busy || !!draft,
                        onSelect: () => {
                          setSelected(c.id)
                          setIncoming(null)
                          setPendingDelete(false)
                          setError('')
                          setStatus('')
                        },
                      },
                      {
                        label: 'Edit contact',
                        disabled: busy || !!draft,
                        onSelect: () => {
                          setSelected(c.id)
                          setIncoming(null)
                          setPendingDelete(false)
                          setDraft(c)
                        },
                      },
                      { label: 'Copy name', onSelect: () => copyContextText(contactName(c)) },
                      ...(c.emails[0]?.value
                        ? [
                            {
                              label: 'Copy email address',
                              onSelect: () => copyContextText(c.emails[0].value),
                            },
                          ]
                        : []),
                    ]}
                  >
                    <li>
                      <button
                        className={
                          'flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-2 text-left hover:bg-hover focus-visible:outline-2 disabled:opacity-50 ' +
                          (c.id === selected ? 'bg-selected text-strong' : 'text-foreground')
                        }
                        type="button"
                        aria-pressed={c.id === selected}
                        disabled={busy || !!draft}
                        onClick={() => {
                          setSelected(c.id)
                          setIncoming(null)
                          setPendingDelete(false)
                          setError('')
                          setStatus('')
                        }}
                      >
                        <span
                          aria-hidden
                          className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-[11px] font-semibold text-primary"
                        >
                          {initials(contactName(c))}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">
                            {contactName(c)}
                          </span>
                          <span className="block truncate text-[11px] text-muted">
                            {c.organization || c.emails[0]?.value || c.phones[0]?.value}
                          </span>
                        </span>
                      </button>
                    </li>
                  </ContextMenuTarget>
                ))}
              </ul>
              {filtered.length > limit && (
                <button
                  className={button + ' mt-2'}
                  type="button"
                  onClick={() => setLimit((n) => n + 150)}
                >
                  Show more contacts
                </button>
              )}
            </div>
          </div>
          <div className="@container min-h-0 min-w-0 overflow-auto">
            {draft ? (
              <ContactForm
                draft={draft}
                update={setDraft}
                cancel={() => {
                  setDraft(null)
                  setError('')
                }}
                save={save}
                busy={busy}
              />
            ) : imported && incoming ? (
              <section className="grid max-w-lg gap-3 p-5" aria-label="Review import">
                <h3 className="text-lg font-semibold">Review import</h3>
                <p className="break-all text-xs text-muted">{incoming.filename}</p>
                <p className="text-sm">
                  {number.format(imported.accepted.length)} new ·{' '}
                  {number.format(imported.duplicates)} duplicate · {number.format(incoming.skipped)}{' '}
                  invalid
                </p>
                {!!incoming.unsupported && (
                  <p className={subtle}>
                    {incoming.unsupported} unsupported vCard fields ignored (such as photos or
                    custom extensions).
                  </p>
                )}
                <p className={subtle}>
                  Existing contacts stay unchanged. Contacts with a matching email or an identical
                  card are skipped.
                </p>
                {!!imported.accepted.length && (
                  <ul className="grid gap-1 text-xs text-muted">
                    {imported.accepted.slice(0, 5).map((c) => (
                      <li key={c.id}>{contactName(c)}</li>
                    ))}
                    {imported.accepted.length > 5 && (
                      <li>And {number.format(imported.accepted.length - 5)} more</li>
                    )}
                  </ul>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    className={primary}
                    type="button"
                    disabled={busy || !imported.accepted.length}
                    onClick={bringIn}
                  >
                    Import contacts
                  </button>
                  <button
                    className={button}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setIncoming(null)
                      setError('')
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </section>
            ) : chosen ? (
              <>
                {pendingDelete && (
                  <div
                    className="flex flex-wrap items-center gap-2 border-b border-border p-4"
                    role="group"
                    aria-label="Confirm deletion"
                  >
                    <p className="flex-1 text-sm">Delete {contactName(chosen)} from this device?</p>
                    <button
                      className={button}
                      type="button"
                      disabled={busy}
                      onClick={() => setPendingDelete(false)}
                    >
                      Cancel
                    </button>
                    <button
                      className={button + ' text-red-600 dark:text-red-400'}
                      type="button"
                      disabled={busy}
                      onClick={remove}
                    >
                      Delete contact
                    </button>
                  </div>
                )}
                <ContactCard
                  contact={chosen}
                  edit={() => {
                    setDraft(chosen)
                    setPendingDelete(false)
                  }}
                  remove={() => setPendingDelete(true)}
                  compose={compose}
                />
              </>
            ) : (
              <div className="grid h-full min-h-32 place-content-center justify-items-center gap-2 p-4 text-center">
                <UserRound size={24} className="text-muted" aria-hidden />
                <h3 className="text-sm font-semibold">
                  {contacts.length ? 'Choose a contact' : 'Your address book is empty'}
                </h3>
                <p className={subtle}>
                  {contacts.length
                    ? 'Select a card to view or edit.'
                    : 'Add a contact or import a vCard or CSV file.'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

export function ContactsDirectory({
  close,
  compose,
  gmailAccountId,
  accountName,
  accountPicker,
  cleanup,
  senders,
  show,
}: {
  close: () => void
  compose?: (email: string) => void
  gmailAccountId?: string
  accountName?: string
  /** Chooses the account whose subscriptions show, when there are several. */
  accountPicker?: ReactNode
  cleanup?: ReturnType<typeof useSenderCleanup>
  /** Who fills the inbox, given the view switch to place under its header. */
  senders?: (views: ReactNode) => ReactNode
  /** The contact to open with. */
  show?: string
}) {
  const [view, setView] = useState<'contacts' | 'senders' | 'subscriptions'>('contacts')
  const subscriptions = view === 'subscriptions'
  const sending = view === 'senders' && !!senders
  const contacts = !subscriptions && !sending
  const tab = 'border-b-2 px-2 py-2 text-xs font-medium focus-visible:outline-2 hover:text-strong'
  const active = ' border-primary text-strong'
  const inactive = ' border-transparent text-muted'
  const views = (
    <nav aria-label="Contact views" className="flex gap-3 border-b border-border-strong px-3">
      <button
        type="button"
        className={tab + (contacts ? active : inactive)}
        aria-pressed={contacts}
        onClick={() => setView('contacts')}
      >
        Contacts
      </button>
      {senders && (
        <button
          type="button"
          className={tab + (sending ? active : inactive)}
          aria-pressed={sending}
          onClick={() => setView('senders')}
        >
          Senders
        </button>
      )}
      <button
        type="button"
        className={tab + (subscriptions ? active : inactive)}
        aria-pressed={subscriptions}
        onClick={() => setView('subscriptions')}
      >
        Active Subscriptions
      </button>
    </nav>
  )
  // Each view puts the switch under its own header, so the title is first and the notched
  // style can cut it into the card's corner.
  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <div className={!contacts ? 'hidden' : 'flex min-h-0 min-w-0 flex-1 flex-col'}>
        <ContactsBook
          close={close}
          compose={compose}
          views={contacts ? views : undefined}
          show={show}
        />
      </div>
      {sending && senders(views)}
      {subscriptions && (
        <ActiveSubscriptions
          key={gmailAccountId ?? 'offline'}
          accountId={gmailAccountId}
          accountName={accountName}
          accountPicker={accountPicker}
          cleanup={cleanup}
          close={close}
          views={views}
        />
      )}
    </div>
  )
}
