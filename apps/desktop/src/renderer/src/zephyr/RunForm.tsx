import { Button, DatePicker, IconButton, Modal, Notice, Select } from '@inlark/ui'
import { Search, X } from '@inlark/ui/icons'
import { useMutation } from '@tanstack/react-query'
import { useDeferredValue, useRef, useState } from 'react'
import type { JiraAccount } from '../jira/contracts'
import { jiraError } from '../jira/model'
import type { ZephyrTestDetail } from './contracts'
import { moment } from './forms'
import { filterCases } from './library'
import { groupCycles } from './model'
import { OutcomeMark } from './OutcomeMark'
import { remembered, useCycles, useLibrary, useOptions, useZephyr } from './runtime'
import { Destination, Field, Grow, modifier, useKept } from './ZephyrFields'

const cyclesMax = 200
/** Choosing a test replaces the field that had the focus, so the results take it. */
const focusFirst = (element: HTMLElement | null) => {
  if (!document.activeElement?.closest('input, textarea, button'))
    element?.querySelector('button')?.focus()
}
type Named = { key: string; name: string }

/** Records a run that has happened, for any test case. */
export function RunForm({
  account,
  test: given,
  done,
  close,
}: {
  account: JiraAccount
  test?: Named
  done: (test: ZephyrTestDetail) => void
  close: () => void
}) {
  const { services, client, runLogged, setForm } = useZephyr()
  const { site } = account
  const [value, change, forget] = useKept(site, `run-${given?.key ?? 'new'}`, () => ({
    test: given ?? (null as Named | null),
    cycle: '',
    status: 0,
    comment: '',
    day: '',
    time: '',
  }))
  const { test } = value
  const project = test?.key.replace(/-T\d+$/, '') ?? ''
  const options = useOptions(account, project, 'run')
  const cycles = useCycles(account, true)
  const groups = groupCycles(
    (cycles.data?.cycles ?? []).filter((cycle) => cycle.project === project),
  )
  const all = groups.flatMap((group) => group.cycles)
  // Usually the next run goes where the last one went, unless that cycle is finished.
  const last = remembered.read(site, `cycle:${project}`)
  const usual = groups
    .filter((group) => group.id !== 'done')
    .some((group) => group.cycles.some((cycle) => cycle.key === last))
    ? last!
    : ''
  const cycle = all.some((item) => item.key === value.cycle) ? value.cycle : usual
  const results = (options.data?.results ?? []).filter((result) => result.outcome !== 'todo')
  const status = results.find((result) => result.id === value.status)
  const active = status?.outcome === 'active'
  const ended = value.day && !active ? moment(value.day, value.time || '12:00') : null
  const early = !!ended && new Date(ended).getTime() > Date.now()
  const [problem, setProblem] = useState('')
  const first = useRef<HTMLInputElement>(null)
  const failure = options.error ?? cycles.error
  const save = useMutation(
    {
      mutationFn: () =>
        services.logRun({
          case: test!.key,
          cycle,
          status: status!.id,
          comment: value.comment,
          ended,
        }),
      onMutate: () => setProblem(''),
      onSuccess: (run: ZephyrTestDetail) => {
        remembered.write(site, `cycle:${project}`, cycle)
        forget()
        runLogged(site, run)
        done(run)
      },
      onError: (cause: unknown) => setProblem(jiraError(cause).message),
    },
    client,
  )
  const busy = save.isPending
  const ready = !!test && !!cycle && !!status && !early && !busy
  return (
    <Modal
      open
      className="zephyr-dialog"
      title="Log a run"
      description="Records how a test went, as a new run in a test cycle."
      initialFocus={given ? undefined : first}
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <form
        className="zephyr-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (ready) save.mutate()
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          if (event.metaKey || event.ctrlKey) {
            event.preventDefault()
            if (ready) save.mutate()
          }
        }}
      >
        {problem && <Notice onDismiss={() => setProblem('')}>{problem}</Notice>}
        {failure && project && (
          <Notice
            tone="warning"
            action={{
              label: 'Try again',
              run: () => void (options.error ? options.refetch() : cycles.refetch()),
            }}
          >
            {jiraError(failure).message}
          </Notice>
        )}
        <Field label="Test">
          {(id) =>
            test ? (
              <div className="zephyr-chosen">
                <span className="jira-key">{test.key}</span>
                <span className="flex-1 truncate">{test.name}</span>
                {!given && (
                  <IconButton
                    label="Choose another test"
                    disabled={busy}
                    onClick={() => {
                      change({ test: null, status: 0, cycle: '' })
                      requestAnimationFrame(() => first.current?.focus())
                    }}
                  >
                    <X size={14} aria-hidden />
                  </IconButton>
                )}
              </div>
            ) : (
              <FindTest
                id={id}
                account={account}
                field={first}
                choose={(test) => change({ test })}
              />
            )
          }
        </Field>
        {test && (
          <>
            <div className="zephyr-field" role="group" aria-label="Result">
              <h3>Result</h3>
              {options.data ? (
                <div ref={focusFirst} className="zephyr-results">
                  {results.map((result) => (
                    <button
                      key={result.id}
                      type="button"
                      aria-pressed={result.id === value.status}
                      disabled={busy}
                      onClick={() => change({ status: result.id })}
                    >
                      <OutcomeMark status={result} size={14} /> {result.name}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="zephyr-note">{options.isPending && 'Loading results…'}</p>
              )}
            </div>
            <Field
              label="Test cycle"
              note={
                cycles.data &&
                !all.length && (
                  <>
                    {project} has no test cycles yet, and every run belongs to one.{' '}
                    <button
                      type="button"
                      className="jira-text-button"
                      onClick={() => setForm({ kind: 'cycle' })}
                    >
                      Create a test cycle
                    </button>
                  </>
                )
              }
            >
              {(id) => (
                <Select
                  id={id}
                  value={cycle}
                  disabled={busy || !all.length}
                  options={[
                    ...(cycle
                      ? []
                      : [
                          {
                            value: '',
                            label: cycles.data ? 'Choose a test cycle' : 'Loading test cycles…',
                            disabled: true,
                          },
                        ]),
                    ...groups
                      .flatMap((group) =>
                        group.cycles.map((item) => ({
                          value: item.key,
                          label: `${item.name} (${item.key})`,
                          group: group.label,
                        })),
                      )
                      .slice(0, cyclesMax),
                  ]}
                  onValueChange={(cycle) => change({ cycle })}
                />
              )}
            </Field>
            {!active && (
              <Field label="When" note={early && 'This time is still to come.'}>
                {(id) => (
                  <div className="zephyr-when">
                    <DatePicker
                      aria-label="Day of the run"
                      placeholder="Just now"
                      value={value.day}
                      onValueChange={(day) =>
                        change({ day: day ?? '', time: day ? value.time || '12:00' : '' })
                      }
                    />
                    {value.day && (
                      <input
                        id={id}
                        type="time"
                        aria-label="Time of the run"
                        value={value.time}
                        readOnly={busy}
                        onChange={(event) => change({ time: event.currentTarget.value })}
                      />
                    )}
                  </div>
                )}
              </Field>
            )}
            <Field label="Comment">
              {(id) => (
                <Grow
                  id={id}
                  placeholder={
                    status?.outcome === 'fail' ? 'What went wrong?' : 'Anything worth knowing'
                  }
                  value={value.comment}
                  readOnly={busy}
                  onChange={(event) => change({ comment: event.currentTarget.value })}
                />
              )}
            </Field>
          </>
        )}
        <footer className="zephyr-form-bar">
          {test ? (
            <Destination project={project} account={account} />
          ) : (
            <p className="zephyr-note">Choose the test you ran.</p>
          )}
          <span className="flex-1" />
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              forget()
              close()
            }}
          >
            Discard
          </Button>
          <Button type="submit" variant="primary" disabled={!ready} title={`${modifier}↵`}>
            {busy ? 'Saving…' : 'Log run in Zephyr'}
          </Button>
        </footer>
      </form>
    </Modal>
  )
}

function FindTest({
  id,
  account,
  field,
  choose,
}: {
  id: string
  account: JiraAccount
  field: React.RefObject<HTMLInputElement | null>
  choose: (test: Named) => void
}) {
  const library = useLibrary(account)
  const [text, setText] = useState('')
  const [at, setAt] = useState(0)
  const words = useDeferredValue(text)
  const found = filterCases(library.data?.cases ?? [], words, {}, null).slice(0, 8)
  const current = Math.min(at, found.length - 1)
  return (
    <div className="zephyr-picker">
      <div className="jira-search">
        <Search size={14} aria-hidden />
        <input
          ref={field}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={found.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={found[current] && `${id}-${found[current].key}`}
          placeholder="Search by name or key"
          value={text}
          maxLength={200}
          spellCheck={false}
          onChange={(event) => {
            setText(event.currentTarget.value)
            setAt(0)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const next = current + (event.key === 'ArrowDown' ? 1 : -1)
              setAt(Math.max(0, Math.min(found.length - 1, next)))
            } else if (event.key === 'Enter') {
              event.preventDefault()
              if (found[current]) choose({ key: found[current].key, name: found[current].name })
            }
          }}
        />
      </div>
      {found.length ? (
        <ul id={`${id}-list`} role="listbox" aria-label="Tests">
          {found.map((item, index) => (
            <li
              key={item.key}
              id={`${id}-${item.key}`}
              role="option"
              aria-selected={index === current}
              className="zephyr-pick"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose({ key: item.key, name: item.name })}
            >
              <span className="jira-key">{item.key}</span>
              <span className="truncate">{item.name}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="zephyr-note" role="status">
          {library.data
            ? 'No matches. Try fewer words.'
            : library.error
              ? jiraError(library.error).message
              : 'Loading tests…'}
        </p>
      )}
    </div>
  )
}
