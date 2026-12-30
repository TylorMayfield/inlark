import { Button, Checkbox, DatePicker, Modal, Notice, Select } from '@inlark/ui'
import { Search } from '@inlark/ui/icons'
import { useDeferredValue, useMemo, useRef, useState } from 'react'
import type { JiraAccount } from '../jira/contracts'
import { jiraError } from '../jira/model'
import type { ZephyrCase } from './contracts'
import { fillCycle, moment } from './forms'
import { filterCases, places, within } from './library'
import { useCycle, useLibrary, useOptions, useProjects, useZephyr } from './runtime'
import { Destination, Field, FolderSelect, Grow, modifier, useKept } from './ZephyrFields'

/** Every test is a request of its own, so a cycle is filled in portions Zephyr can take. */
const testsMax = 100
const shownMax = 100
const none: never[] = []

/** A new test cycle, or more tests for one that exists. */
export function CycleForm({
  account,
  cycle,
  done,
  close,
}: {
  account: JiraAccount
  /** The cycle to add to. Left out for a new one. */
  cycle?: { key: string; name: string }
  done: (key: string) => void
  close: () => void
}) {
  const { services, cycleCreated, cycleFilled } = useZephyr()
  const projects = useProjects(account)
  const [value, change, forget] = useKept(
    account.site,
    cycle ? `fill-${cycle.key}` : 'cycle-new',
    () => ({
      project: cycle?.key.replace(/-R\d+$/, '') ?? projects.chosen?.[0] ?? '',
      name: '',
      description: '',
      start: '',
      end: '',
      folder: '0',
      tests: [] as string[],
      assign: true,
    }),
  )
  const options = useOptions(account, cycle ? '' : value.project, 'cycle')
  /** Set once the new cycle is in Zephyr, so that trying again never makes a second one. */
  const [made, setMade] = useState(cycle)
  const [progress, setProgress] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState('')
  const stop = useRef(false)
  const lock = useRef(false)
  const first = useRef<HTMLInputElement>(null)
  const backwards = !!value.start && !!value.end && value.end < value.start
  const ready =
    !saving &&
    !backwards &&
    !!value.project &&
    (made ? value.tests.length > 0 : !!value.name.trim())

  async function submit() {
    if (!ready || lock.current) return
    lock.current = true
    stop.current = false
    setSaving(true)
    setProblem('')
    try {
      let target = made
      if (!target) {
        const created = await services.createCycle({
          project: value.project,
          name: value.name,
          description: value.description,
          start: value.start ? moment(value.start, '00:00:00') : null,
          end: value.end ? moment(value.end, '23:59:00') : null,
          folder: Number(value.folder) || null,
        })
        cycleCreated(created)
        target = { key: created.key, name: created.name }
        setMade(target)
        // From here on the cycle exists, and a kept form would only make another one.
        forget()
      }
      const result = await fillCycle(
        value.tests,
        (test) => services.plan(target.key, test, value.assign),
        jiraError,
        setProgress,
        () => stop.current,
      )
      if (result.added.length || result.unsure.length) cycleFilled()
      if (!result.left.length && !result.unsure.length) {
        forget()
        done(target.key)
        return
      }
      change({ tests: result.left })
      if (!cycle) forget()
      setProblem(
        [
          `${made ? '' : `${target.key} was created. `}${result.added.length} of ${value.tests.length} tests were added.`,
          result.reason,
          result.unsure.length ? `Check whether ${result.unsure.join(', ')} is in the cycle.` : '',
        ]
          .filter(Boolean)
          .join(' '),
      )
    } catch (cause) {
      setProblem(jiraError(cause).message)
    } finally {
      lock.current = false
      setSaving(false)
      setProgress(null)
    }
  }
  return (
    <Modal
      open
      className="zephyr-dialog"
      title={made ? `Add tests to ${made.name}` : 'New test cycle'}
      initialFocus={first}
      onOpenChange={(open) => {
        if (!open && !saving) close()
      }}
    >
      <form
        className="zephyr-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          if (event.metaKey || event.ctrlKey) {
            event.preventDefault()
            void submit()
          } else if (event.target instanceof HTMLInputElement) event.preventDefault()
        }}
      >
        {problem && <Notice onDismiss={() => setProblem('')}>{problem}</Notice>}
        {!made && (
          <>
            <Field label="Name">
              {(id) => (
                <input
                  ref={first}
                  id={id}
                  type="text"
                  maxLength={255}
                  placeholder="Such as Release 13 regression"
                  value={value.name}
                  readOnly={saving}
                  onChange={(event) => change({ name: event.currentTarget.value })}
                />
              )}
            </Field>
            <div className="zephyr-fields">
              <Field label="Project">
                {(id) => (
                  <Select
                    id={id}
                    value={value.project}
                    disabled={saving}
                    options={(projects.chosen ?? none).map((key) => ({ value: key, label: key }))}
                    onValueChange={(project) => change({ project, folder: '0', tests: [] })}
                  />
                )}
              </Field>
              <Field label="Folder">
                {(id) => (
                  <FolderSelect
                    id={id}
                    folders={options.data?.folders ?? none}
                    value={value.folder}
                    disabled={saving || !options.data}
                    choose={(folder) => change({ folder })}
                  />
                )}
              </Field>
              <Field label="Starts">
                {() => (
                  <DatePicker
                    aria-label="Start date"
                    placeholder="No date"
                    value={value.start}
                    onValueChange={(start) => change({ start: start ?? '' })}
                  />
                )}
              </Field>
              <Field label="Ends" note={backwards && 'This is before the start.'}>
                {() => (
                  <DatePicker
                    aria-label="End date"
                    placeholder="No date"
                    value={value.end}
                    onValueChange={(end) => change({ end: end ?? '' })}
                  />
                )}
              </Field>
            </div>
            <Field label="Description">
              {(id) => (
                <Grow
                  id={id}
                  placeholder="What this cycle covers"
                  value={value.description}
                  readOnly={saving}
                  onChange={(event) => change({ description: event.currentTarget.value })}
                />
              )}
            </Field>
          </>
        )}
        <TestPicker
          account={account}
          project={value.project}
          cycle={made?.key}
          chosen={value.tests}
          busy={saving}
          choose={(tests) => change({ tests })}
        />
        <label className="zephyr-check">
          <Checkbox
            aria-label="Assign these tests to me"
            checked={value.assign}
            disabled={saving}
            onCheckedChange={(assign) => change({ assign })}
          />
          Assign these tests to me
        </label>
        <footer className="zephyr-form-bar">
          {progress === null ? (
            <Destination project={value.project} account={account} />
          ) : (
            <p className="zephyr-note" role="status">
              Adding test {progress + 1} of {value.tests.length}…
            </p>
          )}
          <span className="flex-1" />
          {progress === null ? (
            <Button
              variant="ghost"
              disabled={saving}
              onClick={() => {
                forget()
                if (made && !cycle) done(made.key)
                else close()
              }}
            >
              {made && !cycle ? 'Leave as it is' : 'Discard'}
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => (stop.current = true)}>
              Stop
            </Button>
          )}
          <Button type="submit" variant="primary" disabled={!ready} title={`${modifier}↵`}>
            {saving
              ? 'Saving…'
              : made
                ? `Add ${value.tests.length || ''} ${value.tests.length === 1 ? 'test' : 'tests'}`
                : 'Create in Zephyr'}
          </Button>
        </footer>
      </form>
    </Modal>
  )
}

function TestPicker({
  account,
  project,
  cycle,
  chosen,
  busy,
  choose,
}: {
  account: JiraAccount
  project: string
  /** Its tests are left out, because they are in it already. */
  cycle?: string
  chosen: string[]
  busy: boolean
  choose: (tests: string[]) => void
}) {
  const library = useLibrary(account)
  const present = useCycle(account, cycle ?? '')
  const [text, setText] = useState('')
  const [folder, setFolder] = useState('0')
  const words = useDeferredValue(text)
  const { cases, folders } = useMemo(() => {
    const there = new Set(present.data?.tests.map((test) => test.case))
    return {
      cases: (library.data?.cases ?? none).filter(
        (item: ZephyrCase) => item.project === project && !there.has(item.key),
      ),
      folders: (library.data?.folders ?? none).filter((item) => item.project === project),
    }
  }, [library.data, present.data, project])
  const found = useMemo(() => {
    const all = places(folders, cases)
    const matching = filterCases(
      cases,
      words,
      {},
      folder === '0' ? null : within(all, `folder:${folder}`),
    )
    return matching.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }))
  }, [cases, folders, words, folder])
  const picked = new Set(chosen)
  const every = found.length > 0 && found.every((item) => picked.has(item.key))
  const some = found.some((item) => picked.has(item.key))
  const full = chosen.length >= testsMax
  function toggle(keys: string[], on: boolean) {
    const next = on
      ? [...new Set([...chosen, ...keys])].slice(0, testsMax)
      : chosen.filter((key) => !keys.includes(key))
    choose(next)
  }
  return (
    <section className="zephyr-field" aria-label="Tests">
      <h3>
        Tests{' '}
        <span className="text-faint tabular-nums">
          {chosen.length ? `${chosen.length} chosen` : ''}
        </span>
      </h3>
      <div className="zephyr-picker">
        <div className="zephyr-picker-tools">
          <div className="jira-search">
            <Search size={14} aria-hidden />
            <input
              type="text"
              aria-label="Search tests to add"
              placeholder="Search tests"
              value={text}
              maxLength={200}
              spellCheck={false}
              onChange={(event) => setText(event.currentTarget.value)}
            />
          </div>
          {folders.length > 0 && (
            <Select
              aria-label="Folder of the tests"
              value={folder}
              options={[
                { value: '0', label: 'All folders' },
                ...places(folders, none).map((place) => ({
                  value: place.key.replace('folder:', ''),
                  label: place.path,
                })),
              ]}
              onValueChange={setFolder}
            />
          )}
        </div>
        {library.data ? (
          found.length ? (
            <>
              <label className="zephyr-pick" data-all>
                <Checkbox
                  aria-label="Choose all of these tests"
                  checked={every}
                  indeterminate={some && !every}
                  disabled={busy}
                  onCheckedChange={(on) =>
                    toggle(
                      found.map((item) => item.key),
                      on,
                    )
                  }
                />
                <span className="flex-1">
                  {found.length === 1 ? '1 test' : `All ${found.length} tests`}
                </span>
              </label>
              <ul>
                {found.slice(0, shownMax).map((item) => (
                  <li key={item.key}>
                    <label className="zephyr-pick">
                      <Checkbox
                        aria-label={`${item.key} ${item.name}`}
                        checked={picked.has(item.key)}
                        disabled={busy || (full && !picked.has(item.key))}
                        onCheckedChange={(on) => toggle([item.key], on)}
                      />
                      <span className="jira-key">{item.key}</span>
                      <span className="truncate">{item.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {found.length > shownMax && (
                <p className="zephyr-note">
                  The first {shownMax} are listed. Search or pick a folder to see others.
                </p>
              )}
            </>
          ) : (
            <p className="zephyr-note">
              {cases.length ? 'No matches. Try fewer words.' : 'There are no tests to add.'}
            </p>
          )
        ) : (
          <p className="zephyr-note" role="status">
            {library.error ? jiraError(library.error).message : 'Loading tests…'}
          </p>
        )}
      </div>
      {full && (
        <p className="zephyr-note">
          {testsMax} tests can be added at once. You can add more to the cycle afterwards.
        </p>
      )}
    </section>
  )
}
