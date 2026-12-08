import type { QaEntry, QaSnapshot } from '../repositories/testing/qa-hub-model'
import { checkActive } from '../repositories/testing/model'

export const stringListPreference = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

export const runHistoryKey = (entry: QaEntry) =>
  JSON.stringify([entry.key, entry.updatedAt, entry.state])

export const activeHistoryEntry = (entry: QaEntry) =>
  checkActive(entry.state) || ['queued', 'in_progress'].includes(entry.state)

export const unavailableEvidenceKey = (snapshot: QaSnapshot) =>
  JSON.stringify([
    snapshot.app.repository.id,
    snapshot.errors,
    snapshot.status === null
      ? 'unattached'
      : snapshot.status === undefined
        ? 'unavailable'
        : 'attached',
  ])

export function visibleHistory(entries: QaEntry[], cleared: string[]) {
  const hidden = new Set(cleared)
  return entries.filter((entry) => activeHistoryEntry(entry) || !hidden.has(runHistoryKey(entry)))
}
