import { Avatar, Button, Dropdown, IconButton, MenuItem, Notice } from '@inlark/ui'
import { ArrowLeft, Check, ChevronDown, ExternalLink, UserRound } from '@inlark/ui/icons'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { JiraAccount, JiraTicket } from '../jira/contracts'
import { jiraError } from '../jira/model'
import { StatusMark } from '../jira/StatusMark'
import { LoadingState } from '../LoadingStates'
import { longDate, shortDate } from '../mail-date'
import type {
  ZephyrPicture,
  ZephyrStatus,
  ZephyrStep,
  ZephyrTest,
  ZephyrTestDetail,
} from './contracts'
import { openSteps, suggestion } from './model'
import { OutcomeMark } from './OutcomeMark'
import { draft, useTest, useZephyr } from './runtime'
import { ZephyrPictures, ZephyrText } from './ZephyrText'

const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl '

export function TestView({
  id,
  preview,
  account,
  close,
  openTicket,
}: {
  id: string
  /** What the list already knows, shown while the rest loads. */
  preview?: ZephyrTest
  account: JiraAccount
  close: () => void
  openTicket: (key: string) => void
}) {
  const { services, client, changed } = useZephyr()
  const { data: detail, error, refetch } = useTest(account, id)
  const test = detail ?? preview
  const [problem, setProblem] = useState('')
  const change = useMutation(
    {
      mutationFn: (run: () => Promise<ZephyrTestDetail>) => run(),
      onMutate: () => setProblem(''),
      onSuccess: (next) => changed(account.site, next),
      onError: (cause) => {
        const failure = jiraError(cause)
        setProblem(failure.message)
        if (failure.kind === 'unconfirmed') void refetch()
      },
    },
    client,
  )
  const save = (run: () => Promise<ZephyrTestDetail>) =>
    change.mutateAsync(run).then(
      () => true,
      () => false,
    )
  const browser = (url: string) =>
    void services.open(url).catch(() => setProblem('Could not open this in your browser.'))
  const failure = error && jiraError(error)
  const busy = change.isPending
  const hint = detail && suggestion(detail)
  const person = test?.assignee
  return (
    <article className="jira-ticket" aria-label={`Test ${test?.case ?? ''}`}>
      <header className="jira-ticket-bar">
        <IconButton label="Close test (Esc)" className="jira-back" onClick={close}>
          <ArrowLeft size={16} aria-hidden />
        </IconButton>
        {test && (
          <>
            <span className="jira-key">{test.case}</span>
            {test.cycle && (
              <span className="truncate text-faint" title={test.cycle.key}>
                {test.cycle.name}
              </span>
            )}
          </>
        )}
        <span className="flex-1" />
        {test && (
          <IconButton
            label="Open in browser (O)"
            data-zephyr-action="open"
            onClick={() => browser(test.url)}
          >
            <ExternalLink size={15} aria-hidden />
          </IconButton>
        )}
      </header>
      <div className="jira-ticket-body" tabIndex={-1}>
        {failure && !detail ? (
          <Notice
            layout="page"
            title="This test couldn’t be opened."
            action={{ label: 'Try again', run: () => void refetch() }}
          >
            {failure.message}
          </Notice>
        ) : (
          test && (
            <>
              <h2 className="jira-title">{test.name}</h2>
              <div className="jira-facts">
                <ResultMenu
                  status={test.status}
                  choices={detail?.choices}
                  busy={busy}
                  choose={(status) => change.mutate(() => services.result(id, status))}
                />
                <span className="jira-fact">
                  {person ? (
                    <>
                      <Avatar name={person.name} size={18} /> {person.me ? 'You' : person.name}
                    </>
                  ) : (
                    <>
                      <UserRound size={14} className="text-faint" aria-hidden /> Unassigned
                    </>
                  )}
                </span>
                {test.ended && test.ranBy && test.status.outcome !== 'todo' && (
                  <span className="jira-fact text-muted" title={longDate(test.ended)}>
                    Run by {test.ranBy.me ? 'you' : test.ranBy.name}, {shortDate(test.ended)}
                  </span>
                )}
              </div>
              {problem && (
                <Notice className="mt-4" onDismiss={() => setProblem('')}>
                  {problem}
                </Notice>
              )}
              {detail ? (
                <ZephyrPictures open={() => browser(detail.url)}>
                  {detail.objective && (
                    <Text title="Objective" pictures={detail.pictures.objective}>
                      {detail.objective}
                    </Text>
                  )}
                  {detail.precondition && (
                    <Text title="Before you start" pictures={detail.pictures.precondition}>
                      {detail.precondition}
                    </Text>
                  )}
                  {detail.script && (
                    <Text title="Instructions" code pictures={detail.pictures.script}>
                      {detail.script}
                    </Text>
                  )}
                  {detail.steps.length > 0 && (
                    <Steps
                      detail={detail}
                      site={account.site}
                      busy={busy}
                      save={(changes) => save(() => services.steps(id, changes))}
                    />
                  )}
                  {!detail.steps.length && !detail.script && (
                    <p className="jira-empty mt-6">This test has no steps.</p>
                  )}
                  {hint && (
                    <div className="zephyr-suggestion" role="status">
                      <OutcomeMark status={hint.status} />
                      <span>{hint.text}</span>
                      <Button
                        size="small"
                        disabled={busy}
                        onClick={() => change.mutate(() => services.result(id, hint.status.id))}
                      >
                        Mark test as {hint.status.name}
                      </Button>
                    </div>
                  )}
                  <section className="zephyr-section" aria-label="Comment">
                    <h3>Comment</h3>
                    {detail.commentLocked ? (
                      <>
                        <div className="zephyr-text">
                          <ZephyrText text={detail.comment} pictures={detail.pictures.comment} />
                        </div>
                        <p className="zephyr-note">
                          This comment has formatting, so it can only be changed in Jira.
                        </p>
                      </>
                    ) : (
                      <SavedText
                        site={account.site}
                        test={id}
                        field="comment"
                        label="Comment on this result"
                        placeholder="Add a comment to this result…"
                        action="comment"
                        value={detail.comment}
                        busy={busy}
                        save={(text) => save(() => services.comment(id, text))}
                      />
                    )}
                  </section>
                  <LinkedTickets
                    tickets={detail.tickets}
                    hidden={detail.hiddenTickets}
                    open={openTicket}
                  />
                </ZephyrPictures>
              ) : (
                <LoadingState label="Loading test" className="jira-loading">
                  {[88, 94, 72, 0, 81, 46].map((width, index) => (
                    <i key={index} className="loading-line" style={{ width: `${width}%` }} />
                  ))}
                </LoadingState>
              )}
            </>
          )
        )}
      </div>
    </article>
  )
}

export function Text({
  title,
  code,
  pictures,
  children,
}: {
  title: string
  code?: boolean
  pictures?: ZephyrPicture[]
  children: string
}) {
  return (
    <section className="zephyr-section" aria-label={title}>
      <h3>{title}</h3>
      <div className="zephyr-text" data-code={code || undefined}>
        <ZephyrText text={children} pictures={pictures} />
      </div>
    </section>
  )
}

export function LinkedTickets({
  tickets,
  hidden,
  open,
}: {
  tickets: JiraTicket[]
  hidden: number
  open: (key: string) => void
}) {
  if (!tickets.length && !hidden) return null
  return (
    <section className="zephyr-section" aria-label="Linked tickets">
      <h3>Linked tickets</h3>
      <ul className="zephyr-tickets">
        {tickets.map((ticket) => (
          <li key={ticket.id}>
            <button type="button" onClick={() => open(ticket.key)}>
              <StatusMark status={ticket.status} />
              <span className="jira-key">{ticket.key}</span>
              <span className="truncate">{ticket.summary}</span>
            </button>
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <p className="zephyr-note">
          {hidden === 1
            ? '1 linked ticket couldn’t be shown.'
            : `${hidden} linked tickets couldn’t be shown.`}
        </p>
      )}
    </section>
  )
}

function ResultMenu({
  status,
  choices,
  busy,
  choose,
}: {
  status: ZephyrStatus
  choices?: ZephyrStatus[]
  busy: boolean
  choose: (status: number) => void
}) {
  return (
    <Dropdown
      align="start"
      trigger={
        <Button size="small" data-zephyr-action="result" title="Change result (S)" disabled={busy}>
          <OutcomeMark status={status} size={14} /> {status.name}
          <ChevronDown size={12} aria-hidden />
        </Button>
      }
    >
      {choices ? (
        choices.map((choice) => (
          <MenuItem key={choice.id} onClick={() => choose(choice.id)}>
            <OutcomeMark status={choice} size={14} /> {choice.name}
            {choice.id === status.id && (
              <Check size={14} className="ml-auto" aria-label="Current" />
            )}
          </MenuItem>
        ))
      ) : (
        <MenuItem disabled>Loading results…</MenuItem>
      )}
    </Dropdown>
  )
}

function Steps({
  detail,
  site,
  busy,
  save,
}: {
  detail: ZephyrTestDetail
  site: string
  busy: boolean
  save: (
    changes: Parameters<ReturnType<typeof useZephyr>['services']['steps']>[1],
  ) => Promise<boolean>
}) {
  const { steps, stepsLocked, choices } = detail
  const open = openSteps(steps)
  const pass = choices.find((choice) => choice.outcome === 'pass')
  return (
    <section className="zephyr-section" aria-label="Steps">
      <h3 className="flex items-center gap-2">
        Steps <span className="text-faint tabular-nums">{steps.length}</span>
        <span className="flex-1" />
        {!stepsLocked && pass && open.length > 1 && (
          <button
            type="button"
            className="jira-text-button"
            disabled={busy}
            onClick={() => void save(open.map((step) => ({ ...step, status: pass.id })))}
          >
            {open.length === steps.length ? 'Pass all steps' : `Pass the other ${open.length}`}
          </button>
        )}
      </h3>
      {stepsLocked && (
        <p className="zephyr-note mb-2">
          This test uses test data, so Zephyr only lets you change its steps in Jira.
        </p>
      )}
      <ol className="zephyr-steps">
        {steps.map((step, index) => (
          <Step
            key={step.id ?? index}
            step={step}
            index={index}
            test={detail.id}
            site={site}
            choices={choices}
            locked={stepsLocked}
            busy={busy}
            save={(change) => save([{ index, step: step.id, ...change }])}
          />
        ))}
      </ol>
    </section>
  )
}

function Step({
  step,
  index,
  test,
  site,
  choices,
  locked,
  busy,
  save,
}: {
  step: ZephyrStep
  index: number
  test: string
  site: string
  choices: ZephyrStatus[]
  locked: boolean
  busy: boolean
  save: (change: { status?: number; actual?: string }) => Promise<boolean>
}) {
  const field = `step-${step.id ?? index}`
  const [writing, setWriting] = useState(() => draft.read(site, test, field) !== null)
  const editable = !locked && !step.actualLocked
  const name = step.status?.name ?? 'No result yet'
  return (
    <li>
      <span className="zephyr-step-number" aria-hidden>
        {index + 1}
      </span>
      <div className="min-w-0">
        <div className="zephyr-text">
          <ZephyrText text={step.action || 'No instructions.'} pictures={step.pictures.action} />
        </div>
        {(step.data || step.expected) && (
          <dl>
            {step.data && (
              <>
                <dt>Data</dt>
                <dd>
                  <ZephyrText text={step.data} pictures={step.pictures.data} />
                </dd>
              </>
            )}
            {step.expected && (
              <>
                <dt>Expected</dt>
                <dd>
                  <ZephyrText text={step.expected} pictures={step.pictures.expected} />
                </dd>
              </>
            )}
          </dl>
        )}
        {writing && editable ? (
          <div className="mt-2">
            <SavedText
              site={site}
              test={test}
              field={field}
              label={`What happened in step ${index + 1}`}
              placeholder="What happened?"
              value={step.actual}
              busy={busy}
              focus
              save={(actual) => save({ actual })}
              done={() => setWriting(false)}
            />
          </div>
        ) : step.actual ? (
          <dl>
            <dt>Actual</dt>
            <dd>
              <ZephyrText text={step.actual} pictures={step.pictures.actual} />{' '}
              {editable && (
                <button type="button" className="jira-text-button" onClick={() => setWriting(true)}>
                  Edit
                </button>
              )}
            </dd>
          </dl>
        ) : (
          editable && (
            <button
              type="button"
              className="zephyr-add"
              aria-label={`Add what happened in step ${index + 1}`}
              onClick={() => setWriting(true)}
            >
              Add what happened
            </button>
          )
        )}
      </div>
      {locked ? (
        <span className="zephyr-step-result">
          <OutcomeMark status={step.status} size={18} />
        </span>
      ) : (
        <Dropdown
          trigger={
            <button
              type="button"
              className="zephyr-step-result"
              aria-label={`Step ${index + 1}: ${name}. Change result`}
              title={name}
              disabled={busy}
            >
              <OutcomeMark status={step.status} size={18} />
            </button>
          }
        >
          {choices.map((choice) => (
            <MenuItem
              key={choice.id}
              onClick={() => {
                void save({ status: choice.id })
                // A failure is worth little without what was seen.
                if (choice.outcome === 'fail' && editable && !step.actual) setWriting(true)
              }}
            >
              <OutcomeMark status={choice} size={14} /> {choice.name}
            </MenuItem>
          ))}
        </Dropdown>
      )}
    </li>
  )
}

/** Text that is saved on purpose, and kept on this device until then. */
function SavedText({
  site,
  test,
  field,
  label,
  placeholder,
  action,
  value,
  busy,
  focus,
  save,
  done,
}: {
  site: string
  test: string
  field: string
  label: string
  placeholder: string
  action?: string
  value: string
  busy: boolean
  focus?: boolean
  save: (text: string) => Promise<boolean>
  /** Called when there is nothing left to save. */
  done?: () => void
}) {
  const [typed, setTyped] = useState(() => draft.read(site, test, field))
  const text = typed ?? value
  const dirty = typed !== null && typed.trim() !== value
  const element = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    if (!element.current) return
    element.current.style.height = 'auto'
    element.current.style.height = `${element.current.scrollHeight + 2}px`
  }, [text])
  useEffect(() => {
    if (!focus) return
    // After the menu has given the focus back to its button.
    const timer = setTimeout(() => element.current?.focus(), 60)
    return () => clearTimeout(timer)
  }, [focus])
  function reset() {
    draft.write(site, test, field, null)
    setTyped(null)
    done?.()
  }
  async function submit() {
    if (busy) return
    if (!dirty) return reset()
    // On failure the text stays, and the reason shows above the test.
    if (await save(text)) reset()
  }
  return (
    <form
      className="jira-write"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <textarea
        ref={element}
        aria-label={label}
        data-zephyr-action={action}
        placeholder={placeholder}
        rows={1}
        maxLength={30_000}
        value={text}
        readOnly={busy}
        onChange={(event) => {
          setTyped(event.currentTarget.value)
          draft.write(site, test, field, event.currentTarget.value)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            void submit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.blur()
            if (!dirty) reset()
          }
        }}
      />
      {(dirty || done) && (
        <div className="jira-write-bar">
          <span className="zephyr-note">{dirty && 'Not saved yet'}</span>
          <span className="flex-1" />
          <Button type="button" size="small" variant="ghost" disabled={busy} onClick={reset}>
            {dirty ? 'Discard' : 'Close'}
          </Button>
          {dirty && (
            <Button
              type="submit"
              size="small"
              variant="primary"
              disabled={busy}
              title={`${modifier}↵`}
            >
              {busy ? 'Saving…' : 'Save'}
            </Button>
          )}
        </div>
      )}
    </form>
  )
}
