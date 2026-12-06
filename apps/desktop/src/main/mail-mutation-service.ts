import {
  friendlyError,
  type Account,
  type AppEvent,
  type MailAction,
  type MailProvider,
  type MailQuery,
  type MutationInput,
  type MutationResult,
  type QueryPage,
} from '@inlark/core'
import { randomUUID } from 'node:crypto'
import { planMutation, safeUndoUpdates, undoForUpdated, type UndoEntry } from './mail-mutations'
import { withPriority } from './request-priority'

export type MutationProvider = Pick<
  MailProvider,
  'mailboxes' | 'conversationMetadata' | 'messages' | 'getStateToken' | 'update'
> & { capabilities: Pick<MailProvider['capabilities'], 'exclusiveMailboxes'> }

interface MutationPorts {
  provider: (accountId: string) => { provider: MutationProvider; account: Account }
  guard: <T>(
    accountId: string,
    task: (provider: MutationProvider, account: Account) => Promise<T>,
  ) => Promise<T>
  query: (query: MailQuery, cursor?: Record<string, number>) => Promise<QueryPage>
  changed: (accountId: string) => void
  emit: (event: AppEvent) => void
}

/** Owns account write ordering, all-matching snapshots and conflict-aware undo history. */
export class MailMutationService {
  private undos = new Map<string, UndoEntry[]>()
  private writes = new Map<string, Promise<unknown>>()
  constructor(private ports: MutationPorts) {}

  clearUndo() {
    this.undos.clear()
  }
  /**
   * Runs one read-plan-write cycle at a time per account. Each cycle checks the server state it
   * read, so two overlapping cycles (archive while the next conversation is marked read) would
   * otherwise make the later one fail with a state mismatch.
   */
  exclusive<T>(accountId: string, task: () => Promise<T>): Promise<T> {
    const run = (this.writes.get(accountId) || Promise.resolve()).then(task, task)
    const settled = run.catch(() => {})
    this.writes.set(accountId, settled)
    void settled.then(() => {
      if (this.writes.get(accountId) === settled) this.writes.delete(accountId)
    })
    return run
  }
  mutate = (input: MutationInput): Promise<MutationResult> =>
    withPriority('interactive', () => this.applyMutation(input))
  private applyMutation = async (input: MutationInput): Promise<MutationResult> => {
    const result: MutationResult = { changed: 0, failures: [] },
      undo: UndoEntry[] = []
    for (const accountId of [...new Set(input.targets.map((t) => t.accountId))]) {
      try {
        await this.exclusive(accountId, async () => {
          const { provider, account } = this.ports.provider(accountId)
          const boxes = await provider.mailboxes(account)
          const messages = await provider.conversationMetadata(
            account,
            input.targets.filter((t) => t.accountId === accountId).map((t) => t.threadId),
          )
          const expectedState = provider.getStateToken(account)
          const plan = planMutation(messages, boxes, input.action, input.mailboxId, {
            exclusiveMailboxes: provider.capabilities.exclusiveMailboxes,
          })
          const changed = await provider.update(
            account,
            input.action === 'destroy' ? {} : plan.changes,
            plan.destroy,
            expectedState,
          )
          result.changed += changed.updated.length
          result.failures.push(...changed.failures)
          if (input.action !== 'destroy')
            undo.push(undoForUpdated(accountId, plan, changed.updated))
        })
        this.ports.changed(accountId)
      } catch (error) {
        result.failures.push(friendlyError(error))
      }
    }
    if (undo.length) {
      result.undoId = randomUUID()
      this.undos.set(result.undoId, undo)
      if (this.undos.size > 20) this.undos.delete(this.undos.keys().next().value!)
    }
    return result
  }
  mutateAll = async (query: MailQuery, action: MailAction): Promise<MutationResult> => {
    if (!['archive', 'trash', 'spam', 'read', 'unread', 'star', 'unstar'].includes(action))
      throw new Error('This action is not supported for all matching conversations.')
    // Snapshot IDs before changing membership so pagination cannot skip shifted rows.
    const targets: MutationInput['targets'] = []
    let matchingTotal = 0
    let cursor: Record<string, number> | undefined
    do {
      const page = await this.ports.query(query, cursor)
      matchingTotal = Math.max(matchingTotal, page.total)
      if (page.failedAccounts.length)
        throw new Error('All accounts must be reachable before applying an action to all results.')
      if (page.incompleteAccounts?.length)
        throw new Error(
          'Some accounts are still indexing, so not every match is known yet. Try again when indexing finishes.',
        )
      targets.push(...page.items.map((c) => ({ accountId: c.accountId, threadId: c.id })))
      cursor = page.next
      if (targets.length > 250_000)
        throw new Error('Narrow your search to fewer than 250,000 conversations.')
      this.ports.emit({
        type: 'progress',
        completed: targets.length,
        total: Math.max(matchingTotal, targets.length),
      })
    } while (cursor)
    const result: MutationResult = { changed: 0, failures: [] },
      combined: UndoEntry[] = []
    for (let i = 0; i < targets.length; i += 50) {
      const part = await this.mutate({ targets: targets.slice(i, i + 50), action })
      result.changed += part.changed
      result.failures.push(...part.failures)
      if (part.undoId) {
        combined.push(...(this.undos.get(part.undoId) || []))
        this.undos.delete(part.undoId)
      }
      this.ports.emit({
        type: 'progress',
        completed: Math.min(i + 50, targets.length),
        total: targets.length,
      })
    }
    if (combined.length) {
      result.undoId = randomUUID()
      this.undos.set(result.undoId, combined)
      if (this.undos.size > 20) this.undos.delete(this.undos.keys().next().value!)
    }
    return result
  }
  undo = async (id: string): Promise<MutationResult> => {
    const entries = this.undos.get(id)
    if (!entries) throw new Error('This undo action has expired.')
    const result: MutationResult = { changed: 0, failures: [] }
    for (const entry of entries) {
      try {
        await this.exclusive(entry.accountId, async () => {
          const { current, state } = await this.ports.guard(entry.accountId, async (p, a) => ({
            current: await p.messages(a, Object.keys(entry.changes)),
            state: p.getStateToken(a),
          }))
          const safe = safeUndoUpdates(entry, current)
          if (Object.keys(safe).length !== Object.keys(entry.changes).length)
            result.failures.push('Some messages changed since this action and were not undone.')
          const changed = await this.ports.guard(entry.accountId, (p, a) =>
            p.update(a, safe, [], state),
          )
          result.changed += changed.updated.length
          result.failures.push(...changed.failures)
        })
        this.ports.changed(entry.accountId)
      } catch (error) {
        result.failures.push(friendlyError(error))
      }
    }
    this.undos.delete(id)
    return result
  }
}
