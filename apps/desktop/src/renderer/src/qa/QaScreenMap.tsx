import type { ScannedScreen } from '@inlark/core'
import { IconButton, Select } from '@inlark/ui'
import { GitBranch, X } from '@inlark/ui/icons'
import { Fragment } from 'react'
import { stringPreference, useRepositoryPreference } from '../repositories/useRepositoryPreference'
import { exploreScreenTask, screenTestTask } from '../repositories/testing/flow-tasks'
import {
  screenGapLabels,
  screenGaps,
  type QaSnapshot,
  type ScreenGap,
} from '../repositories/testing/qa-hub-model'
import type { QaRunRequest } from './QaNewRun'

export const screenKey = (snapshot: QaSnapshot, screen: { id: string }) =>
  JSON.stringify([snapshot.app.repository.id, screen.id])

const gapHelp: Record<ScreenGap, string> = {
  untested: 'No Maestro file opens this route or uses an ID unique to it.',
  unreached:
    'No literal link leads here. It may be opened by a deep link, notification, or computed route.',
  unidentified:
    'Some controls have no testID, accessibility label, or visible text, so tests and screen readers may miss them.',
}
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

export function QaScreenMap({
  accountId,
  snapshots,
  query,
  selected,
  select,
  probe,
}: {
  accountId: string
  snapshots: QaSnapshot[]
  query: string
  selected?: string
  select: (key: string) => void
  probe: (appId: string) => void
}) {
  const [filter, setFilter] = useRepositoryPreference(
    accountId,
    'qa-screen-gap',
    'all',
    stringPreference,
  )
  const needle = query.trim().toLowerCase()
  // The Android runner builds the app at the repository root.
  const probeApp = snapshots.find((item) => item.scan?.screens.some((screen) => !screen.app))?.app
    .repository.id
  const total = snapshots.reduce((sum, item) => sum + (item.scan?.screens.length ?? 0), 0)
  const untested = snapshots.reduce(
    (sum, item) => sum + (item.scan?.screens.filter((screen) => !screen.tests.length).length ?? 0),
    0,
  )
  const apps = snapshots.map((snapshot) => {
    const groups = new Map<string, ScannedScreen[]>()
    for (const screen of snapshot.scan?.screens ?? []) {
      const text = `${screen.name} ${screen.route} ${screen.file} ${snapshot.app.repository.name}`
      if (filter !== 'all' && !screenGaps(screen).includes(filter as ScreenGap)) continue
      if (!text.toLowerCase().includes(needle)) continue
      const group = screen.app ? `${screen.app} · ${screen.group}` : screen.group
      groups.set(group, [...(groups.get(group) ?? []), screen])
    }
    return { snapshot, groups }
  })
  const shown = apps.filter((app) => app.groups.size)
  const notes = snapshots.flatMap((snapshot) => [
    ...(snapshot.scan?.notes ?? []).map((note) => `${snapshot.app.repository.name}: ${note}`),
    ...(snapshot.scan?.computedLinks
      ? [
          `${snapshot.app.repository.name}: ${plural(snapshot.scan.computedLinks, 'navigation target')} ${snapshot.scan.computedLinks === 1 ? 'is' : 'are'} computed at runtime and not mapped.`,
        ]
      : []),
  ])
  const unmapped = snapshots.filter((snapshot) => snapshot.scan && !snapshot.scan.screens.length)
  return (
    <section className="qa-hub-section">
      <div className="qa-hub-section-title">
        <h2>
          {plural(total, 'screen')}
          {total > 0 && <small> · {untested} without a test</small>}
        </h2>
        {total > 0 && (
          <div className="qa-hub-map-actions">
            <div className="qa-hub-map-filter">
              <Select
                aria-label="Screen gaps"
                value={filter}
                options={[
                  { value: 'all', label: 'All screens' },
                  ...Object.entries(screenGapLabels).map(([value, label]) => ({ value, label })),
                ]}
                onValueChange={setFilter}
              />
            </div>
            {probeApp !== undefined && (
              <button type="button" className="qa-hub-button" onClick={() => probe(probeApp)}>
                Probe screens
              </button>
            )}
          </div>
        )}
      </div>
      {shown.length ? (
        <table className="qa-hub-table qa-hub-map">
          <thead>
            <tr>
              <th>Screen</th>
              <th>Tests</th>
              <th>Gaps</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ snapshot, groups }) =>
              [...groups].map(([group, screens]) => (
                <Fragment key={`${snapshot.app.repository.id}:${group}`}>
                  <tr className="qa-hub-map-group">
                    <th colSpan={3} scope="colgroup">
                      {snapshot.app.repository.name}
                      <span>{group}</span>
                    </th>
                  </tr>
                  {screens.map((screen) => {
                    const key = screenKey(snapshot, screen)
                    const gaps = screenGaps(screen).filter((gap) => gap !== 'untested')
                    return (
                      <tr
                        key={key}
                        data-clickable
                        data-selected={selected === key || undefined}
                        onClick={(event) => {
                          if (!(event.target as Element).closest('button')) select(key)
                        }}
                      >
                        <td>
                          <button
                            type="button"
                            className="qa-hub-row-title"
                            aria-pressed={selected === key}
                            onClick={() => select(key)}
                          >
                            <span>{screen.name}</span>
                            <small>
                              {screen.route}
                              {screen.presentation === 'modal' ? ' · Modal' : ''}
                            </small>
                          </button>
                        </td>
                        <td>
                          <span
                            className="qa-hub-status"
                            data-state={screen.tests.length ? 'Linked' : 'Not run'}
                          >
                            {screen.tests.length ? plural(screen.tests.length, 'file') : 'None'}
                          </span>
                        </td>
                        <td>{gaps.map((gap) => screenGapLabels[gap]).join(' · ') || '—'}</td>
                      </tr>
                    )
                  })}
                </Fragment>
              )),
            )}
          </tbody>
        </table>
      ) : total ? (
        <p className="qa-hub-help">No screens match.</p>
      ) : (
        <div className="qa-hub-empty">
          <h3>No screens mapped</h3>
          <p>
            inlark maps Expo Router and React Navigation apps from their source. Other kinds of app
            are not scanned yet.
          </p>
        </div>
      )}
      {total > 0 && (
        <p className="qa-hub-help">
          Read from source, without running the app. A linked flow has not necessarily passed.
          {unmapped.length > 0 &&
            ` Not mapped: ${unmapped.map((item) => item.app.repository.name).join(', ')}.`}
        </p>
      )}
      {notes.map((note) => (
        <p className="qa-hub-help" key={note}>
          {note}
        </p>
      ))}
    </section>
  )
}

export function QaScreenDetails({
  snapshot,
  screen,
  select,
  prepare,
  close,
}: {
  snapshot: QaSnapshot
  screen: ScannedScreen
  select: (id: string) => void
  prepare: (request: QaRunRequest) => void
  close: () => void
}) {
  const screens = snapshot.scan?.screens ?? []
  const named = (id: string) => screens.find((item) => item.id === id)
  const gaps = screenGaps(screen)
  const appId = snapshot.app.repository.id
  const linked = (id: string, label: string) => (
    <button type="button" className="qa-hub-map-link" onClick={() => select(id)}>
      {label}
    </button>
  )
  return (
    <>
      <header className="qa-hub-detail-heading">
        <span className="qa-hub-app-label">
          <GitBranch size={12} aria-hidden />
          {snapshot.app.repository.name}
        </span>
        <IconButton label="Close QA details" onClick={close}>
          <X size={16} aria-hidden />
        </IconButton>
        <h2>{screen.name}</h2>
        <p>
          {screen.route} · {screen.group}
        </p>
      </header>
      <div className="qa-hub-detail-body">
        <p className="qa-hub-help">
          <code>
            {screen.file}:{screen.line}
          </code>
        </p>
        {!screen.resolved && (
          <p className="qa-hub-prose">
            The component for this screen could not be located, so its controls and links are
            unknown.
          </p>
        )}
        {!!gaps.length && (
          <section className="qa-hub-detail-section">
            <h3>Gaps</h3>
            <dl className="qa-hub-map-gaps">
              {gaps.map((gap) => (
                <Fragment key={gap}>
                  <dt>{screenGapLabels[gap]}</dt>
                  <dd>{gapHelp[gap]}</dd>
                </Fragment>
              ))}
            </dl>
          </section>
        )}
        {!!screen.tests.length && (
          <section className="qa-hub-detail-section">
            <h3>Maestro files</h3>
            <ul className="qa-hub-code-list">
              {screen.tests.map((file) => (
                <li key={file}>
                  <code>{file}</code>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!screen.captures.length && (
          <section className="qa-hub-detail-section">
            <h3>Captures</h3>
            <ul className="qa-hub-code-list">
              {snapshot.screens
                .filter((capture) => screen.captures.includes(capture.id))
                .map((capture) => (
                  <li key={capture.id}>
                    {capture.title} · {capture.theme}
                  </li>
                ))}
            </ul>
          </section>
        )}
        {!!screen.linksIn.length && (
          <section className="qa-hub-detail-section">
            <h3>Opened from</h3>
            <ul className="qa-hub-code-list">
              {screen.linksIn.map((id) => (
                <li key={id}>{linked(id, named(id)?.name ?? id)}</li>
              ))}
            </ul>
          </section>
        )}
        {!!screen.linksOut.length && (
          <section className="qa-hub-detail-section">
            <h3>Goes to</h3>
            <ul className="qa-hub-code-list">
              {screen.linksOut.map((link) => (
                <li key={link.target}>
                  {link.screenId ? (
                    linked(link.screenId, named(link.screenId)?.name ?? link.target)
                  ) : (
                    <code>{link.target}</code>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!screen.controls.length && (
          <section className="qa-hub-detail-section">
            <h3>
              Controls <span className="qa-hub-count">{screen.controls.length}</span>
            </h3>
            <ul className="qa-hub-map-controls">
              {screen.controls.map((control, index) => (
                <li key={index}>
                  <span>{control.label || `Unlabelled ${control.kind}`}</span>
                  <small>
                    {[
                      control.kind === 'input' ? 'Input' : 'Button',
                      control.testId ?? (control.identified ? null : 'No ID'),
                      control.risky ? 'Explorers leave this alone' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <footer className="qa-hub-detail-actions qa-hub-issue-action">
        <button
          type="button"
          className="qa-hub-primary"
          onClick={() => prepare({ appId, draft: exploreScreenTask(screen) })}
        >
          Explore this screen
        </button>
        <button
          type="button"
          className="qa-hub-button"
          onClick={() => prepare({ appId, draft: screenTestTask(screen) })}
        >
          {screen.tests.length ? 'Extend test' : 'Create test'}
        </button>
      </footer>
    </>
  )
}
