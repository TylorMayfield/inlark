import { describe, expect, it } from 'vitest'
import type {
  QaEntry,
  QaSnapshot,
} from '../apps/desktop/src/renderer/src/repositories/testing/qa-hub-model'
import {
  activeHistoryEntry,
  runHistoryKey,
  stringListPreference,
  unavailableEvidenceKey,
  visibleHistory,
} from '../apps/desktop/src/renderer/src/qa/history'

const entry = (state: string, appId = 'app', updatedAt = 100): QaEntry => ({
  key: JSON.stringify([appId, 'check', 'run']),
  appId,
  title: 'Scan',
  source: 'Scan',
  state,
  updatedAt,
  branch: 'main',
  commit: 'abc',
  kind: 'check',
  value: {} as never,
})

describe('QA history preferences', () => {
  it('keeps queued and active work visible even if its key was previously cleared', () => {
    for (const state of [
      'queued',
      'preparing',
      'building',
      'running',
      'cancelling',
      'in_progress',
    ]) {
      const run = entry(state)
      expect(activeHistoryEntry(run)).toBe(true)
      expect(visibleHistory([run], [runHistoryKey(run)])).toEqual([run])
    }
  })
  it('clears only the recorded version and app, allowing new runs and updated reports to appear', () => {
    const old = entry('failed')
    const updated = entry('failed', 'app', 200)
    const otherApp = entry('failed', 'another-app')
    const newState = entry('passed')
    const saved = JSON.parse(JSON.stringify([runHistoryKey(old)]))
    expect(visibleHistory([old, updated, otherApp, newState], saved)).toEqual([
      updated,
      otherApp,
      newState,
    ])
    expect(visibleHistory([old], [])).toEqual([old])
  })
  it('dismisses one exact warning state while allowing changed errors or reattachments to surface', () => {
    const snapshot = {
      app: { repository: { id: 'dokudoku' } },
      errors: ['Folder moved'],
      status: undefined,
    } as QaSnapshot
    const saved = unavailableEvidenceKey(snapshot)
    expect(unavailableEvidenceKey({ ...snapshot })).toBe(saved)
    expect(unavailableEvidenceKey({ ...snapshot, errors: ['New failure'] })).not.toBe(saved)
    expect(unavailableEvidenceKey({ ...snapshot, status: null })).not.toBe(saved)
    expect(
      unavailableEvidenceKey({
        ...snapshot,
        app: { ...snapshot.app, repository: { ...snapshot.app.repository, id: 'other' } },
      }),
    ).not.toBe(saved)
  })
  it('rejects malformed stored preferences', () => {
    expect(stringListPreference(['valid'])).toBe(true)
    for (const value of [null, {}, 'invalid', [42]]) expect(stringListPreference(value)).toBe(false)
  })
})
