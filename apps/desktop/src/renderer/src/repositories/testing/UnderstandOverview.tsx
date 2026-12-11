import type {
  RepositoryFlows as Catalog,
  RepositoryScreens,
  RepositoryTaskDraft,
} from '@inlark/core'
import { ChevronRight, Play } from '@inlark/ui/icons'
import { useEffect, useState } from 'react'
import { useRepositoryCache, useRepositoryServices } from '../runtime'
import { repositoryButton } from '../presentation'
import { stringPreference, useRepositoryPreference } from '../useRepositoryPreference'
import { discoverFlowsTask } from './flow-tasks'
import { captureScreensTask } from './model'
import { useRepositoryChecks } from './useRepositoryChecks'
import './understand.css'

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`
const flowStatus = { discovered: 'Found', verified: 'Verified', blocked: 'Blocked' }
const LIMIT = 5

/** A short, calm summary of the app. Detail opens only when asked for. */
export function UnderstandOverview({
  repositoryId,
  prepareTask,
  open,
}: {
  repositoryId: string
  prepareTask: (draft: RepositoryTaskDraft) => void
  open: (view: 'screens' | 'flows') => void
}) {
  const services = useRepositoryServices()
  const cache = useRepositoryCache()
  const { environment } = useRepositoryChecks(repositoryId)
  const [, setSelection] = useRepositoryPreference(
    repositoryId,
    'flow-selection',
    '',
    stringPreference,
  )
  const [flows, setFlows] = useState<Catalog | undefined>(() => cache.peek(repositoryId, 'flows'))
  const [screens, setScreens] = useState<RepositoryScreens | undefined>(() =>
    cache.peek(repositoryId, 'screens'),
  )
  useEffect(() => {
    let live = true
    services.flows.list(repositoryId).then(
      (value) => live && setFlows(value),
      () => {},
    )
    services.checks.screens(repositoryId).then(
      (value) => live && setScreens(value),
      () => {},
    )
    return () => {
      live = false
    }
  }, [repositoryId, services])
  const flowList = flows?.flows ?? []
  const features = environment?.features ?? []
  const screenCount = screens?.screens.length ?? 0
  const loading = !flows || !screens
  return (
    <div className="understand">
      <header className="checks-section-heading">
        <div>
          <h2>Overview</h2>
          <p>What your app does, and what is covered.</p>
        </div>
      </header>
      <section className="understand-section" aria-label="Flows">
        <h3>
          Flows {!!flowList.length && <span>{flowList.length}</span>}
          {flowList.length > LIMIT && (
            <button
              type="button"
              onClick={() => {
                setSelection('')
                open('flows')
              }}
            >
              See all
            </button>
          )}
        </h3>
        {flowList.length ? (
          <ul>
            {flowList.slice(0, LIMIT).map((flow) => (
              <li key={flow.id}>
                <button
                  type="button"
                  className="understand-row"
                  onClick={() => {
                    setSelection(`flows:${flow.id}`)
                    open('flows')
                  }}
                >
                  <span className="understand-title">{flow.title}</span>
                  <span className="understand-meta">
                    {flow.recording && <Play size={11} aria-label="Recorded" />}
                    {count(flow.steps.length, 'step')}
                  </span>
                  <span className="understand-state" data-state={flow.status}>
                    {flowStatus[flow.status]}
                  </span>
                  <ChevronRight size={14} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="understand-empty">
            <p>{loading ? 'Loading…' : 'No flows yet. Codex can find the main journeys.'}</p>
            {!loading && (
              <button
                type="button"
                className={repositoryButton}
                onClick={() => prepareTask(discoverFlowsTask())}
              >
                Find flows
              </button>
            )}
          </div>
        )}
      </section>
      <section className="understand-section" aria-label="Screens">
        <h3>Screens {!!screenCount && <span>{screenCount}</span>}</h3>
        {screenCount ? (
          <button type="button" className="understand-row" onClick={() => open('screens')}>
            <span className="understand-title">Browse every screen</span>
            <span className="understand-meta">{count(screenCount, 'capture')}</span>
            <span />
            <ChevronRight size={14} aria-hidden />
          </button>
        ) : (
          <div className="understand-empty">
            <p>{loading ? 'Loading…' : 'No screens captured yet.'}</p>
            {!loading && (
              <button
                type="button"
                className={repositoryButton}
                onClick={() => prepareTask(captureScreensTask())}
              >
                Capture screens
              </button>
            )}
          </div>
        )}
      </section>
      {!!features.length && (
        <section className="understand-section" aria-label="Features">
          <h3>
            Features <span>{features.length}</span>
          </h3>
          <ul>
            {features.slice(0, LIMIT).map((feature) => {
              const tests = feature.unit.length + feature.e2e.length
              return (
                <li key={feature.id} className="understand-row" data-static>
                  <span className="understand-title">{feature.name}</span>
                  <span className="understand-meta">{count(feature.screens.length, 'screen')}</span>
                  <span className="understand-state" data-state={tests ? 'verified' : 'blocked'}>
                    {tests ? count(tests, 'test') : 'No tests'}
                  </span>
                  <span />
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
