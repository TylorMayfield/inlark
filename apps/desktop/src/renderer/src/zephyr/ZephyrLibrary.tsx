import {
  Button,
  ContextMenuTarget,
  Dropdown,
  EmptyState,
  MenuCheckboxItem,
  Notice,
} from '@inlark/ui'
import { ChevronDown, Folder, PencilEdit, Play, Plus, Search, TestTube } from '@inlark/ui/icons'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useDeferredValue, useEffect, useMemo, useRef } from 'react'
import { copyContextText } from '../ContextMenus'
import type { JiraAccount } from '../jira/contracts'
import { jiraError } from '../jira/model'
import { MailListLoading } from '../LoadingStates'
import { shortDate } from '../mail-date'
import { ScreenHeader } from '../ScreenHeader'
import { CaseEditor, newCase } from './CaseEditor'
import { CaseView } from './CaseView'
import type { ZephyrCase, ZephyrFolder } from './contracts'
import {
  facets,
  filterCases,
  isFiltered,
  libraryRows,
  options,
  places,
  within,
  type ZephyrFacet,
  type ZephyrOption,
  type ZephyrPlace,
} from './library'
import { OutcomeMark } from './OutcomeMark'
import { useLibrary, useProjects, useZephyr } from './runtime'
import { TestView } from './TestView'
import { FilterField, pressAction, ProjectPicker, Refresh, useShortcuts } from './ZephyrTools'

const none: never[] = []
const number = new Intl.NumberFormat()

/** Every test case of the chosen projects, whoever it belongs to. */
export function ZephyrLibraryScreen({
  account,
  active,
  openTicket,
}: {
  account: JiraAccount
  active: boolean
  openTicket: (key: string) => void
}) {
  const zephyr = useZephyr()
  const { selected, select, run, openRun, folder, openFolder, filters, setFilters } = zephyr
  const { filter, setFilter, editing, setEditing } = zephyr
  const wide = !selected && !editing
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const projects = useProjects(account)
  const library = useLibrary(account)
  const cases = library.data?.cases ?? none
  const folders = library.data?.folders ?? none
  // Typing stays quick when there are thousands of test cases to go through.
  const text = useDeferredValue(filter)

  const all = useMemo(() => places(folders, cases), [folders, cases])
  const inside = useMemo(() => within(all, folder), [all, folder])
  const shown = useMemo(
    () => filterCases(cases, text, filters, inside),
    [cases, text, filters, inside],
  )
  const rows = useMemo(() => libraryRows(all, shown), [all, shown])
  const choices = useMemo(
    () =>
      facets.map((facet) => ({
        ...facet,
        chosen: filters[facet.id] ?? none,
        options: options(
          filterCases(cases, text, filters, inside, facet.id),
          facet.id,
          filters[facet.id],
        ),
      })),
    [cases, text, filters, inside],
  )
  const narrowed = !!filter.trim() || isFiltered(filters) || !!inside
  const open = cases.find((item) => item.key === selected)
  const cause = projects.error ?? library.error
  const failure = cause ? jiraError(cause) : null
  const nothingChosen = projects.chosen?.length === 0

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    estimateSize: (index) => ('item' in rows[index]! ? (wide ? 38 : 58) : 38),
    getItemKey: (index) => {
      const row = rows[index]!
      return 'item' in row ? row.item.key : row.place.key
    },
    overscan: 12,
  })
  const indexOf = (key: string) => rows.findIndex((row) => 'item' in row && row.item.key === key)
  /** The next test case from here, past any folder heading. */
  function nextFrom(index: number, direction: 1 | -1) {
    let next = index + direction
    while (rows[next] && !('item' in rows[next]!)) next += direction
    return rows[next] ? next : -1
  }
  function focusRow(index: number) {
    if (index < 0) return
    virtual.scrollToIndex(index)
    // Once the row is drawn; the list only holds the rows near the visible ones.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        list.current?.querySelector<HTMLElement>(`[data-index="${index}"] button`)?.focus(),
      ),
    )
  }
  function openAt(index: number) {
    const row = rows[index]
    if (row && 'item' in row) select(row.item.key)
  }
  function close() {
    const index = indexOf(selected)
    select('')
    focusRow(index)
  }
  function clear() {
    setFilter('')
    setFilters({})
    openFolder('')
  }
  useShortcuts(active, field, (key, event) => {
    if (key === 'escape') {
      if (editing) setEditing('')
      else if (run) openRun('')
      else if (selected) close()
      else if (filter) setFilter('')
      else return false
    } else if (key === 'j' || key === 'k') {
      const direction = key === 'j' ? 1 : -1
      const from = selected ? indexOf(selected) : -1
      openAt(nextFrom(from < 0 && direction < 0 ? rows.length : from, direction))
    } else return (key === 'n' || !!selected) && pressAction(root.current, key, event)
    return true
  })
  useEffect(() => {
    if (!selected) return
    // The list changes shape beside an open test case, so its rows are measured anew first.
    const frame = requestAnimationFrame(() => {
      const index = indexOf(selected)
      if (index >= 0) virtual.scrollToIndex(index)
    })
    return () => cancelAnimationFrame(frame)
    // Only for another test case, never because the list was refreshed or scrolled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])
  useEffect(() => {
    list.current?.scrollTo({ top: 0 })
  }, [text, filters, folder])

  return (
    <div
      ref={root}
      className="jira-split zephyr-library"
      data-open={!wide || undefined}
      data-folders={all.length > 1 || undefined}
    >
      {all.length > 1 && (
        <nav className="zephyr-folders" aria-label="Folders">
          <FolderRow
            name="All folders"
            count={cases.length}
            depth={0}
            current={!inside}
            open={() => openFolder('')}
          />
          {all.map((place) => (
            <FolderRow
              key={place.key}
              name={place.name}
              count={place.count}
              depth={place.depth}
              current={place.key === folder}
              open={() => openFolder(place.key)}
            />
          ))}
        </nav>
      )}
      <section aria-label="All tests" className="jira-list">
        <ScreenHeader
          title="All tests"
          subtitle={
            library.data &&
            (narrowed
              ? `${number.format(shown.length)} of ${number.format(cases.length)} test cases`
              : `${number.format(cases.length)} test cases`)
          }
          bordered={false}
        >
          <div className="flex shrink-0 items-center gap-1.5">
            <Refresh updatedAt={library.dataUpdatedAt} fetching={library.isFetching} />
            {!!projects.chosen?.length && (
              <Button
                size="small"
                data-zephyr-action="new"
                title="New test case (N)"
                onClick={() => {
                  select('')
                  setEditing(newCase)
                }}
              >
                <Plus size={13} aria-hidden /> New
              </Button>
            )}
          </div>
        </ScreenHeader>
        <div className="jira-tools">
          <FilterField
            field={field}
            label="Search all tests"
            enter={() => openAt(nextFrom(-1, 1))}
            down={() => focusRow(nextFrom(-1, 1))}
          />
          {projects.data && projects.chosen && (
            <ProjectPicker
              account={account}
              projects={projects.data}
              chosen={projects.chosen}
              large={nothingChosen}
            />
          )}
        </div>
        {cases.length > 0 && (
          <div className="zephyr-facets" role="group" aria-label="Filters">
            {all.length > 1 && (
              <FolderMenu all={all} current={inside ? folder : ''} open={openFolder} />
            )}
            {choices.map((facet) => (
              <Facet
                key={facet.id}
                {...facet}
                days={facet.id === 'last' ? library.data?.days : undefined}
                choose={(values) => setFilters({ ...filters, [facet.id]: values })}
              />
            ))}
            {narrowed && (
              <button type="button" className="jira-text-button" onClick={clear}>
                Clear
              </button>
            )}
          </div>
        )}
        {failure && (
          <Notice
            layout="bar"
            tone={failure.kind === 'network' ? 'warning' : 'error'}
            action={
              failure.kind === 'signIn'
                ? { label: 'Add a new key', run: () => zephyr.setReplacing(true) }
                : {
                    label: 'Try again',
                    run: () => void (projects.error ? projects.refetch() : library.refetch()),
                  }
            }
          >
            {failure.message}
          </Notice>
        )}
        {!!library.data?.failed.length && (
          <Notice layout="bar" tone="warning">
            {`${library.data.failed.map(({ project }) => project).join(', ')} couldn’t be read. ${library.data.failed[0]!.reason}`}
          </Notice>
        )}
        {!!library.data?.more.length && (
          <Notice layout="bar" tone="warning">
            {`${library.data.more.join(', ')} has more test cases than inlark can read, so some are missing here.`}
          </Notice>
        )}
        <div
          ref={list}
          className="jira-rows"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            const row = (event.target as Element).closest<HTMLElement>('[data-index]')
            if (!row) return
            event.preventDefault()
            focusRow(nextFrom(Number(row.dataset.index), event.key === 'ArrowDown' ? 1 : -1))
          }}
        >
          {nothingChosen ? (
            <EmptyState
              icon={TestTube}
              title="Choose your projects"
              description="Pick the projects whose tests you work with. You can change this any time."
            />
          ) : !library.data ? (
            !failure && <MailListLoading label="Loading all tests" />
          ) : (
            !rows.length && (
              <EmptyState
                icon={narrowed ? Search : TestTube}
                title={narrowed ? 'No matches' : 'No test cases'}
                description={
                  narrowed
                    ? 'Try fewer words or filters.'
                    : 'Test cases of your projects will show up here.'
                }
              >
                {narrowed && <Button onClick={clear}>Clear filters</Button>}
              </EmptyState>
            )
          )}
          <ul className="zephyr-virtual" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map(({ key, index, start }) => {
              const row = rows[index]!
              return (
                <li
                  key={key}
                  ref={virtual.measureElement}
                  data-index={index}
                  style={{ transform: `translateY(${start}px)` }}
                >
                  {'item' in row ? (
                    <CaseRow
                      item={row.item}
                      current={row.item.key === selected}
                      open={() => select(row.item.key)}
                    />
                  ) : (
                    <h3>
                      {row.place.path} <span>{number.format(row.count)}</span>
                    </h3>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </section>
      <div className="jira-reader">
        {editing ? (
          <CaseEditor
            id={editing}
            account={account}
            projects={projects.chosen ?? none}
            place={startIn(folder, folders, projects.chosen ?? none)}
            close={() => setEditing('')}
          />
        ) : run ? (
          <TestView
            key={run}
            id={run}
            account={account}
            close={() => openRun('')}
            openTicket={openTicket}
          />
        ) : (
          selected && (
            <CaseView
              key={selected}
              id={selected}
              preview={open}
              folder={all.find((place) => place.key === `folder:${open?.folder}`)?.path}
              account={account}
              close={close}
              openRun={openRun}
              openCase={select}
              openTicket={openTicket}
            />
          )
        )}
      </div>
    </div>
  )
}

/** Where a new test case goes unless the person says otherwise: the folder they are looking at. */
function startIn(folder: string, folders: ZephyrFolder[], projects: string[]) {
  const [kind, id = ''] = folder.split(':')
  const known = kind === 'folder' && folders.find((item) => String(item.id) === id)
  if (known) return { project: known.project, folder: id }
  return { project: projects.includes(id) ? id : (projects[0] ?? ''), folder: '0' }
}

function FolderRow({
  name,
  count,
  depth,
  current,
  open,
}: Pick<ZephyrPlace, 'name' | 'count' | 'depth'> & { current: boolean; open: () => void }) {
  return (
    <button
      type="button"
      aria-current={current || undefined}
      title={name}
      style={{ paddingLeft: 10 + Math.min(depth, 8) * 14 }}
      onClick={open}
    >
      <Folder size={14} aria-hidden />
      <span className="truncate">{name}</span>
      <span className="zephyr-count">{number.format(count)}</span>
    </button>
  )
}

/** The folders where there is no room for them at the side. */
function FolderMenu({
  all,
  current,
  open,
}: {
  all: ZephyrPlace[]
  current: string
  open: (key: string) => void
}) {
  const place = all.find((item) => item.key === current)
  return (
    <Dropdown
      align="start"
      className="max-h-96 max-w-80"
      trigger={
        <button
          type="button"
          className="zephyr-facet zephyr-folder-menu"
          data-on={!!place || undefined}
        >
          <span className="truncate">{place?.name ?? 'Folder'}</span>
          <ChevronDown size={11} aria-hidden />
        </button>
      }
    >
      <MenuCheckboxItem checked={!place} onCheckedChange={() => open('')}>
        All folders
      </MenuCheckboxItem>
      {all.map((item) => (
        <MenuCheckboxItem
          key={item.key}
          checked={item.key === current}
          onCheckedChange={() => open(item.key)}
        >
          <span className="truncate" style={{ paddingLeft: Math.min(item.depth, 6) * 12 }}>
            {item.name}
          </span>
          <span className="zephyr-count">{number.format(item.count)}</span>
        </MenuCheckboxItem>
      ))}
    </Dropdown>
  )
}

function Facet({
  id,
  label,
  chosen,
  options,
  days,
  choose,
}: {
  id: ZephyrFacet
  label: string
  chosen: string[]
  options: ZephyrOption[]
  days?: number | null
  choose: (values: string[]) => void
}) {
  // With a single value there is nothing to tell apart.
  if (options.length < 2 && !chosen.length) return null
  const names = options.filter(({ value }) => chosen.includes(value)).map((item) => item.label)
  return (
    <Dropdown
      align="start"
      className="max-h-96 max-w-80"
      trigger={
        <button type="button" className="zephyr-facet" data-on={!!chosen.length || undefined}>
          <span className="truncate">
            {!names.length
              ? label
              : names.length === 1
                ? `${label}: ${names[0]}`
                : `${label}: ${names.length}`}
          </span>
          <ChevronDown size={11} aria-hidden />
        </button>
      }
    >
      {options.map((option) => {
        const on = chosen.includes(option.value)
        return (
          <MenuCheckboxItem
            key={option.value}
            checked={on}
            onCheckedChange={() =>
              choose(
                on ? chosen.filter((value) => value !== option.value) : [...chosen, option.value],
              )
            }
          >
            <span className="truncate">
              {id === 'last' && option.value === 'todo' && days
                ? `No result in ${days} days`
                : option.label}
            </span>
            <span className="zephyr-count">{number.format(option.count)}</span>
          </MenuCheckboxItem>
        )
      })}
    </Dropdown>
  )
}

function CaseRow({
  item,
  current,
  open,
}: {
  item: ZephyrCase
  current: boolean
  open: () => void
}) {
  const { setForm, setEditing } = useZephyr()
  const owner = item.owner?.me ? 'You' : item.owner?.name
  return (
    <ContextMenuTarget
      label="Test case actions"
      items={[
        { label: 'Open test case', icon: <TestTube size={14} />, onSelect: open },
        {
          label: 'Log a run',
          icon: <Play size={14} />,
          onSelect: () => setForm({ kind: 'run', test: { key: item.key, name: item.name } }),
        },
        {
          label: 'Edit',
          icon: <PencilEdit size={14} />,
          onSelect: () => {
            open()
            setEditing(item.key)
          },
        },
        { separator: true },
        { label: 'Copy key', onSelect: () => copyContextText(item.key) },
      ]}
    >
      <button
        type="button"
        className="jira-row zephyr-case"
        aria-current={current || undefined}
        onClick={open}
      >
        <OutcomeMark status={item.last} />
        <span className="jira-row-title">{item.name}</span>
        <span className="jira-key">{item.key}</span>
        <span className="zephyr-case-state truncate">{item.state}</span>
        <span className="zephyr-case-priority truncate">{item.priority}</span>
        <span className="zephyr-case-owner truncate">{owner}</span>
        <span className="jira-row-time">
          {item.lastAt && (
            <time dateTime={item.lastAt} title={item.last?.name}>
              {shortDate(item.lastAt)}
            </time>
          )}
        </span>
      </button>
    </ContextMenuTarget>
  )
}
