import {
  forgetSavedPreference,
  readSavedPreference,
  writeSavedPreference,
} from '../../saved-preference'
import type { SenderRule } from '../../smart-inbox'
import { catchUpPreference } from '../catch-up/CatchUp'
import type { NativeSession } from '../contracts'
import { senderRulesPreference } from '../inbox/useImportantInbox'
import { validTrackingRules, type TrackingRule, type TrackingRules } from '../tracking/tracking'
import { trackingPreference } from '../tracking/useTracking'
import { combinedAccountId, gmailAccounts, splitId, withAccount } from '../combined-ids'

const membersPreference = 'combined-accounts'
export const composeFromPreference = 'compose-from'
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')
const record = (value: unknown): value is Record<string, SenderRule> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Rewrites every email and conversation id in a topic. An id without an answer is dropped. */
function mapRule(rule: TrackingRule, map: (id: string) => string | undefined): TrackingRule {
  const ids = (list: string[]) => list.flatMap((id) => map(id) ?? [])
  return {
    senders: rule.senders,
    excluded: ids(rule.excluded),
    trashed: ids(rule.trashed),
    seen: Object.fromEntries(
      Object.entries(rule.seen).flatMap(([id, seen]) => {
        const next = map(id)
        return next === undefined ? [] : [[next, seen]]
      }),
    ),
  }
}
function mergeRules(first: TrackingRules, second: TrackingRules): TrackingRules {
  const merged = { ...first }
  for (const [id, rule] of Object.entries(second)) {
    const known = merged[id]
    merged[id] = known
      ? {
          senders: [...new Set([...known.senders, ...rule.senders])],
          excluded: [...known.excluded, ...rule.excluded],
          trashed: [...known.trashed, ...rule.trashed],
          seen: { ...known.seen, ...rule.seen },
        }
      : rule
  }
  return merged
}

function read(scope: string) {
  return {
    senders: readSavedPreference(scope, senderRulesPreference, record) ?? {},
    topics: readSavedPreference(scope, trackingPreference, validTrackingRules) ?? {},
    issues: readSavedPreference(scope, catchUpPreference, strings) ?? [],
  }
}
function write(scope: string, { senders, topics, issues }: ReturnType<typeof read>) {
  writeSavedPreference(scope, senderRulesPreference, senders)
  writeSavedPreference(scope, trackingPreference, topics)
  writeSavedPreference(scope, catchUpPreference, issues)
}
function forget(scope: string) {
  for (const name of [
    senderRulesPreference,
    trackingPreference,
    catchUpPreference,
    membersPreference,
    composeFromPreference,
  ])
    forgetSavedPreference(scope, name)
}

/**
 * Carries what was decided about senders, tracked mail and newsletters between single accounts
 * and the combined mailbox, whenever the connected accounts change.
 */
export function carryPreferences(session: NativeSession) {
  const members = gmailAccounts(session).map(({ id }) => id)
  const known = readSavedPreference(combinedAccountId, membersPreference, strings) ?? []
  if (members.length < 2) {
    if (!known.length) return
    const [last] = members
    if (last) {
      const own = (id: string) => {
        const split = splitId(id)
        return split.accountId === last ? split.id : undefined
      }
      const { senders, topics, issues } = read(combinedAccountId)
      write(last, {
        senders,
        topics: Object.fromEntries(
          Object.entries(topics).map(([id, rule]) => [id, mapRule(rule, own)]),
        ),
        issues: issues.flatMap((id) => own(id) ?? []),
      })
    }
    forget(combinedAccountId)
    return
  }
  if (known.length === members.length && known.every((id) => members.includes(id))) return
  const present = (id: string) => (members.includes(splitId(id).accountId ?? '') ? id : undefined)
  let { senders, topics, issues } = read(combinedAccountId)
  topics = Object.fromEntries(
    Object.entries(topics).map(([id, rule]) => [id, mapRule(rule, present)]),
  )
  issues = issues.filter(present)
  for (const accountId of members.filter((id) => !known.includes(id))) {
    const own = read(accountId)
    const tag = (id: string) => withAccount(accountId, id)
    senders = { ...own.senders, ...senders }
    topics = mergeRules(
      topics,
      Object.fromEntries(Object.entries(own.topics).map(([id, rule]) => [id, mapRule(rule, tag)])),
    )
    issues = [...issues, ...own.issues.map(tag)]
  }
  write(combinedAccountId, { senders, topics, issues })
  writeSavedPreference(combinedAccountId, membersPreference, members)
}
