import {
  Button,
  ContextMenuTarget,
  Dropdown,
  EmptyState,
  IconButton,
  MenuCheckboxItem,
  Notice,
} from '@inlark/ui'
import {
  ArrowLeft,
  ChevronDown,
  ExternalLink,
  List,
  RefreshCw,
  Search,
  TestTube,
  X,
} from '@inlark/ui/icons'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { copyContextText } from '../ContextMenus'
import type { JiraAccount } from '../jira/contracts'
import { JiraConnectForm } from '../jira/JiraConnect'
import { jiraError, updatedLabel } from '../jira/model'
import { useJira } from '../jira/runtime'
import { MailListLoading } from '../LoadingStates'
import { shortDate } from '../mail-date'
import { ScreenHeader } from '../ScreenHeader'
import type { ZephyrCycle, ZephyrFailed, ZephyrProject, ZephyrTest } from './contracts'
import {
  canAddProject,
  digest,
  filterCycles,
  filterTests,
  groupCycle,
  groupCycles,
  groupMine,
  progress,
} from './model'
import { OutcomeMark } from './OutcomeMark'
import { useCycle, useCycles, useMyTests, useProjects, useZephyr, useZephyrKey } from './runtime'
import { TestView } from './TestView'
import { ZephyrConnect } from './ZephyrConnect'
import '../jira/jira.css'
import './zephyr.css'

const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'

export function ZephyrWorkspace({ active, openJira }: { active: boolean; openJira: () => void }) {
  const { jira, key, account, ready } = useZephyrKey()
  const { replacing, setReplacing } = useZephyr()
  if (jira.isPending || key.isPending)
    return <div className="jira" role="status" aria-label="Opening Zephyr" />
  const cause = jira.error ?? key.error
  if (cause && jiraError(cause).kind !== 'signIn')
    return (
      <div className="jira">
        <Notice
          layout="page"
          className="min-h-0 flex-1"
          title="Zephyr couldn’t be opened."
          action={{
            label: 'Try again',
            run: () => void (jira.error ? jira.refetch() : key.refetch()),
          }}
        >
          {jiraError(cause).message}
        </Notice>
      </div>
    )
  return (
    <div className="jira">
      {!account ? (
        <div className="jira-connect">
          <JiraConnectForm>
            <TestTube size={26} strokeWidth={1.4} className="text-muted" aria-hidden />
            <div>
              <h2>Connect Jira first</h2>
              <p>Zephyr lives inside Jira, and needs it to know which tests are yours.</p>
            </div>
          </JiraConnectForm>
        </div>
      ) : ready && !replacing ? (
        <Connected
          key={account.site + account.id}
          account={account}
          active={active}
          openJira={openJira}
        />
      ) : (
        <ZephyrConnect
          account={account}
          reason={
            replacing
              ? 'Your key stopped working. It may have been revoked.'
              : key.data
                ? `Your key only works for ${key.data.site}, and Jira is connected to ${account.site}.`
                : key.error
                  ? jiraError(key.error).message
                  : undefined
          }
          cancel={replacing ? () => setReplacing(false) : undefined}
        />
      )}
    </div>
  )
}

function Connected({
  account,
  active,
  openJira,
}: {
  account: JiraAccount
  active: boolean
  openJira: () => void
}) {
  const zephyr = useZephyr()
  const jira = useJira()
  const { view, cycle: cycleKey, openCycle, selected, select, filter, setFilter } = zephyr
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)

  const projects = useProjects(account)
  const mine = useMyTests(account)
  const cycles = useCycles(account, view === 'cycles')
  const cycle = useCycle(account, view === 'cycles' ? cycleKey : '')
  const choosing = view === 'cycles' && !cycleKey
  const current = view === 'mine' ? mine : cycleKey ? cycle : cycles
  const about = cycles.data?.cycles.find((item) => item.key === cycleKey)

  const all = (view === 'mine' ? mine.data?.tests : cycleKey ? cycle.data?.tests : undefined) ?? []
  const groups = (view === 'mine' ? groupMine : groupCycle)(filterTests(all, filter))
  const tests = groups.flatMap((group) => group.tests)
  const cycleGroups = choosing ? groupCycles(filterCycles(cycles.data?.cycles ?? [], filter)) : []
  const shown = choosing ? cycleGroups.length : tests.length
  const nothingChosen = projects.chosen?.length === 0
  const loaded = !!current.data
  const cause = projects.error ?? current.error
  const failure = cause ? jiraError(cause) : null
  const failed: ZephyrFailed[] =
    (view === 'mine' ? mine.data?.failed : choosing ? cycles.data?.failed : undefined) ?? []
  const title = view === 'mine' ? 'My tests' : cycleKey ? (about?.name ?? cycleKey) : 'Test cycles'
  const subtitle =
    choosing || !loaded
      ? undefined
      : digest(all) + (view === 'cycles' && about?.end ? ` · Ends ${shortDate(about.end)}` : '')

  function step(direction: 1 | -1) {
    if (choosing) {
      const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]
      const index = rows.indexOf(document.activeElement as HTMLElement)
      rows[index < 0 ? (direction === 1 ? 0 : rows.length - 1) : index + direction]?.focus()
      return
    }
    if (!tests.length) return
    const index = tests.findIndex((test) => test.id === selected)
    const next =
      index < 0
        ? direction === 1
          ? 0
          : tests.length - 1
        : Math.max(0, Math.min(tests.length - 1, index + direction))
    select(tests[next]!.id)
  }
  function closeTest() {
    const row = list.current?.querySelector<HTMLElement>(`[data-row="${selected}"]`)
    select('')
    requestAnimationFrame(() => row?.focus())
  }
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined)
  useLayoutEffect(() => {
    keys.current = (event) => {
      if (!active || event.defaultPrevented || event.isComposing) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('dialog, [role="dialog"], [role="menu"], [role="listbox"]')) return
      const modified = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      const typing = !!target?.closest('input, textarea, select, [contenteditable]')
      const focusFilter = modified
        ? !event.shiftKey && !event.altKey && (key === 'k' || key === 'f')
        : key === '/' && !typing
      if (focusFilter) {
        event.preventDefault()
        field.current?.focus()
        field.current?.select()
        return
      }
      if (modified || event.altKey || event.shiftKey || typing) return
      if (key === 'escape') {
        if (!selected && !filter && !cycleKey) return
        event.preventDefault()
        if (selected) closeTest()
        else if (filter) setFilter('')
        else openCycle('')
      } else if (key === 'j' || key === 'k') {
        event.preventDefault()
        step(key === 'j' ? 1 : -1)
      } else if (key === 'r') {
        event.preventDefault()
        if (!event.repeat) zephyr.refreshNow()
      } else {
        const action = { s: 'result', c: 'comment', o: 'open' }[key]
        if (!action || event.repeat || !selected) return
        const control = root.current?.querySelector<HTMLElement>(`[data-zephyr-action="${action}"]`)
        if (!control) return
        event.preventDefault()
        control.focus()
        if (action === 'comment') control.scrollIntoView({ block: 'nearest' })
        else control.click()
      }
    }
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])
  useEffect(() => {
    if (selected)
      list.current?.querySelector(`[data-row="${selected}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <div ref={root} className="jira-split" data-open={!!selected || undefined}>
      <section aria-label={title} className="jira-list">
        <ScreenHeader
          title={
            cycleKey && view === 'cycles' ? (
              <span className="flex min-w-0 items-center gap-1.5">
                <IconButton label="All test cycles (Esc)" onClick={() => openCycle('')}>
                  <ArrowLeft size={15} aria-hidden />
                </IconButton>
                <span className="truncate">{title}</span>
              </span>
            ) : (
              title
            )
          }
          subtitle={subtitle}
          bordered={false}
        >
          <Refresh updatedAt={current.dataUpdatedAt} fetching={current.isFetching} />
        </ScreenHeader>
        {cycleKey && view === 'cycles' && all.length > 0 && <Progress tests={all} />}
        <div className="jira-tools">
          <div className="jira-search">
            <Search size={14} aria-hidden />
            <input
              ref={field}
              type="text"
              aria-label={choosing ? 'Filter test cycles' : 'Filter tests'}
              placeholder={choosing ? 'Filter test cycles' : 'Filter tests'}
              title={shortcut}
              value={filter}
              maxLength={200}
              spellCheck={false}
              onChange={(event) => setFilter(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  if (filter) setFilter('')
                  else event.currentTarget.blur()
                } else if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  list.current?.querySelector<HTMLElement>('[data-row]')?.focus()
                } else if (event.key === 'Enter' && tests[0]) {
                  event.preventDefault()
                  select(tests[0].id)
                }
              }}
            />
            {filter && (
              <button
                type="button"
                className="jira-clear"
                aria-label="Clear filter"
                onClick={() => {
                  setFilter('')
                  field.current?.focus()
                }}
              >
                <X size={14} aria-hidden />
              </button>
            )}
          </div>
          {!cycleKey && projects.data && projects.chosen && (
            <ProjectPicker
              account={account}
              projects={projects.data}
              chosen={projects.chosen}
              large={nothingChosen}
            />
          )}
        </div>
        {failure && (
          <Notice
            layout="bar"
            tone={failure.kind === 'network' ? 'warning' : 'error'}
            action={
              failure.kind === 'signIn'
                ? { label: 'Add a new key', run: () => zephyr.setReplacing(true) }
                : {
                    label: 'Try again',
                    run: () => void (projects.error ? projects.refetch() : current.refetch()),
                  }
            }
          >
            {failure.message}
          </Notice>
        )}
        {failed.length > 0 && (
          <Notice layout="bar" tone="warning">
            {`${failed.map(({ project }) => project).join(', ')} couldn’t be read. ${failed[0]!.reason}`}
          </Notice>
        )}
        <div
          ref={list}
          className="jira-rows"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-row]')]
            const index = rows.indexOf(document.activeElement as HTMLElement)
            if (index < 0) return
            event.preventDefault()
            rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
          }}
        >
          {nothingChosen ? (
            <EmptyState
              icon={TestTube}
              title="Choose your projects"
              description="Pick the projects whose tests you work with. You can change this any time."
            />
          ) : !loaded ? (
            !failure && (
              <MailListLoading label={choosing ? 'Loading test cycles' : 'Loading tests'} />
            )
          ) : (
            !shown && (
              <EmptyState
                icon={filter ? Search : choosing ? List : TestTube}
                title={
                  filter
                    ? 'No matches'
                    : choosing
                      ? 'No test cycles'
                      : view === 'mine'
                        ? 'No tests for you'
                        : 'This cycle is empty'
                }
                description={
                  filter
                    ? 'Try fewer words, or a key.'
                    : choosing
                      ? 'Test cycles of your projects will show up here.'
                      : view === 'mine'
                        ? 'Tests assigned to you will show up here.'
                        : 'Tests added to it in Zephyr will show up here.'
                }
              />
            )
          )}
          {cycleGroups.map((group) => (
            <section key={group.id} aria-labelledby={`zephyr-group-${group.id}`}>
              <h3 id={`zephyr-group-${group.id}`}>
                {group.label} <span>{group.cycles.length}</span>
              </h3>
              <ul>
                {group.cycles.map((item) => (
                  <CycleRow key={item.key} cycle={item} open={() => openCycle(item.key)} />
                ))}
              </ul>
            </section>
          ))}
          {!choosing &&
            groups.map((group) => (
              <section key={group.id} aria-labelledby={`zephyr-group-${group.id}`}>
                <h3 id={`zephyr-group-${group.id}`}>
                  {group.label} <span>{group.tests.length}</span>
                </h3>
                <ul>
                  {group.tests.map((test) => (
                    <TestRow
                      key={test.id}
                      test={test}
                      shared={view === 'cycles'}
                      current={test.id === selected}
                      open={() => select(test.id)}
                    />
                  ))}
                </ul>
              </section>
            ))}
          {view === 'mine' && mine.data?.days && (
            <p className="zephyr-limit">
              There are many tests here, so only those changed in the last {mine.data.days} days are
              shown. Fewer projects can show more.
            </p>
          )}
          {cycleKey && cycle.data?.more && (
            <p className="zephyr-limit">This cycle has more tests. Open it in Jira to see all.</p>
          )}
        </div>
      </section>
      <div className="jira-reader">
        {selected ? (
          <TestView
            key={selected}
            id={selected}
            preview={all.find((test) => test.id === selected)}
            account={account}
            close={closeTest}
            openTicket={(key) => {
              jira.setSearch('')
              jira.select(key)
              openJira()
            }}
          />
        ) : (
          shown > 0 && (
            <div className="jira-hint">
              <TestTube size={26} strokeWidth={1.3} aria-hidden />
              <p>
                {choosing ? (
                  'Choose a test cycle to see its tests'
                ) : (
                  <>
                    <kbd>J</kbd> <kbd>K</kbd> to go through the tests
                  </>
                )}
              </p>
            </div>
          )
        )}
      </div>
    </div>
  )
}

function Refresh({ updatedAt, fetching }: { updatedAt: number; fetching: boolean }) {
  const { refreshNow } = useZephyr()
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((count) => count + 1), 20_000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="jira-refresh">
      {updatedAt > 0 && (
        <span className="zephyr-updated" title="Refreshes every 10 minutes while open">
          {updatedLabel(updatedAt, Date.now())}
        </span>
      )}
      <IconButton
        label={fetching ? 'Refreshing…' : 'Refresh (R)'}
        disabled={fetching}
        onClick={refreshNow}
      >
        <RefreshCw
          size={15}
          className={fetching ? 'motion-safe:animate-spin' : undefined}
          aria-hidden
        />
      </IconButton>
    </div>
  )
}

function ProjectPicker({
  account,
  projects,
  chosen,
  large,
}: {
  account: JiraAccount
  projects: ZephyrProject[]
  chosen: string[]
  /** Nothing is chosen yet, so this is the next thing to do. */
  large: boolean
}) {
  const { chooseProjects } = useZephyr()
  return (
    <Dropdown
      className="max-h-80"
      trigger={
        <Button variant={large ? 'primary' : 'default'} className="zephyr-projects">
          <span className="truncate">
            {!chosen.length
              ? 'Choose projects'
              : chosen.length < 3
                ? chosen.join(', ')
                : `${chosen.length} projects`}
          </span>
          <ChevronDown size={12} aria-hidden />
        </Button>
      }
    >
      <div className="px-2.5 py-1.75 text-[11px] text-muted">
        {canAddProject(chosen) ? 'Show tests from' : 'Up to 10 projects can be shown'}
      </div>
      {projects.map(({ key, name }) => {
        const on = chosen.includes(key)
        return (
          <MenuCheckboxItem
            key={key}
            checked={on}
            onCheckedChange={() => {
              // The last one stays, because without any there is nothing to show.
              if (on ? chosen.length > 1 : canAddProject(chosen))
                chooseProjects(
                  account,
                  on ? chosen.filter((item) => item !== key) : [...chosen, key],
                )
            }}
          >
            <span className="truncate">
              {name ?? key} {name && <span className="text-faint">{key}</span>}
            </span>
          </MenuCheckboxItem>
        )
      })}
    </Dropdown>
  )
}

function Progress({ tests }: { tests: ZephyrTest[] }) {
  const parts = progress(tests)
  const label = parts.map((part) => `${part.count} ${part.label}`).join(', ')
  return (
    <div className="zephyr-progress" role="img" aria-label={label} title={label}>
      {parts.map((part) => (
        <i key={part.outcome} data-outcome={part.outcome} style={{ flexGrow: part.count }} />
      ))}
    </div>
  )
}

function CycleRow({ cycle, open }: { cycle: ZephyrCycle; open: () => void }) {
  const { services } = useZephyr()
  return (
    <ContextMenuTarget
      label="Test cycle actions"
      items={[
        { label: 'Open test cycle', icon: <List size={14} />, onSelect: open },
        {
          label: 'Open in browser',
          icon: <ExternalLink size={14} />,
          onSelect: () => void services.open(cycle.url).catch(() => undefined),
        },
        { separator: true },
        { label: 'Copy key', onSelect: () => copyContextText(cycle.key) },
      ]}
    >
      <li>
        <button type="button" className="jira-row" data-row={cycle.key} onClick={open}>
          <OutcomeMark status={cycle.status} />
          <span className="jira-row-line">
            <span className="jira-row-title">{cycle.name}</span>
          </span>
          <span className="jira-row-line jira-row-about">
            <span className="jira-key">{cycle.key}</span>
            {cycle.status && <span className="truncate">{cycle.status.name}</span>}
            {cycle.end && (
              <time className="jira-row-time" dateTime={cycle.end}>
                Ends {shortDate(cycle.end)}
              </time>
            )}
          </span>
        </button>
      </li>
    </ContextMenuTarget>
  )
}

function TestRow({
  test,
  shared,
  current,
  open,
}: {
  test: ZephyrTest
  /** In a cycle, where people matter and its own name doesn't. */
  shared: boolean
  current: boolean
  open: () => void
}) {
  const { services } = useZephyr()
  return (
    <ContextMenuTarget
      label="Test actions"
      items={[
        { label: 'Open test', icon: <TestTube size={14} />, onSelect: open },
        {
          label: 'Open in browser',
          icon: <ExternalLink size={14} />,
          onSelect: () => void services.open(test.url).catch(() => undefined),
        },
        { separator: true },
        { label: 'Copy key', onSelect: () => copyContextText(test.case) },
      ]}
    >
      <li>
        <button
          type="button"
          className="jira-row"
          data-row={test.id}
          aria-current={current || undefined}
          onClick={open}
        >
          <OutcomeMark status={test.status} />
          <span className="jira-row-line">
            <span className="jira-row-title">{test.name}</span>
          </span>
          <span className="jira-row-line jira-row-about">
            <span className="jira-key">{test.case}</span>
            <span className="truncate">
              {shared
                ? test.assignee?.me
                  ? 'You'
                  : (test.assignee?.name ?? 'Unassigned')
                : (test.cycle?.name ?? 'No cycle')}
            </span>
            {test.ended && test.status.outcome !== 'todo' && (
              <time className="jira-row-time" dateTime={test.ended}>
                {shortDate(test.ended)}
              </time>
            )}
          </span>
        </button>
      </li>
    </ContextMenuTarget>
  )
}
