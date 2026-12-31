import { nativeMailKeys, nativeMailScope, type NativeMailCache } from '../../native-mail-cache'
import type {
  FollowUp,
  GmailDraft,
  Invoke,
  NativeAccount,
  NativeFolder,
  NativeGmailClient,
  NativeList,
  NativeMailServices,
  NativeMessage,
  NativeProjectStore,
  ProjectDirectory,
  ScheduledEntry,
} from '../contracts'
import { queryRecentNativeMessages } from '../precache'
import { combinedAccountId, splitId, withAccount } from '../combined-ids'

/** Once one account has answered, how long the others may keep its mail waiting. */
const slowAccount = 4_000
/** How long a slow account's answer is kept for the refresh that shows it. */
const lateAnswer = 30_000

type Answer<T> = { value: T } | { error: unknown }
type Request<T> = { answer: Promise<Answer<T>>; settled: boolean; late: boolean }

const received = (message: NativeMessage) => Date.parse(message.receivedAt ?? '') || 0

/** Newest first across accounts, without changing the order each account gave its own mail. */
export function mergeNewest(lists: readonly (readonly NativeMessage[])[]): NativeMessage[] {
  const next = lists.map(() => 0)
  const merged: NativeMessage[] = []
  for (;;) {
    let newest = -1
    lists.forEach((list, index) => {
      if (next[index] >= list.length) return
      if (newest < 0 || received(list[next[index]]) > received(lists[newest][next[newest]]))
        newest = index
    })
    if (newest < 0) return merged
    merged.push(lists[newest][next[newest]++])
  }
}

/** Folders with the same role, and labels with the same name, are one folder. */
export function folderKeys(folders: readonly NativeFolder[]): Map<string, NativeFolder> {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const path = (folder: NativeFolder, seen: readonly string[] = []): string => {
    const parent = folder.parentId ? byId.get(folder.parentId) : undefined
    return parent && !seen.includes(parent.id)
      ? `${path(parent, [...seen, folder.id])}/${folder.name}`
      : folder.name
  }
  const keys = new Map<string, NativeFolder>()
  for (const folder of folders) {
    const role = `role:${folder.role}`
    const key = folder.role && !keys.has(role) ? role : `label:${path(folder)}`
    if (!keys.has(key)) keys.set(key, folder)
  }
  return keys
}

function mergeFolders(lists: readonly (readonly NativeFolder[])[]): NativeFolder[] {
  const merged = new Map<string, NativeFolder>()
  for (const folders of lists) {
    const keys = folderKeys(folders)
    const keyOf = new Map([...keys].map(([key, folder]) => [folder.id, key]))
    for (const [key, folder] of keys) {
      const known = merged.get(key)
      merged.set(
        key,
        known
          ? {
              ...known,
              sortOrder: Math.min(known.sortOrder, folder.sortOrder),
              totalEmails: known.totalEmails + folder.totalEmails,
              unreadEmails: known.unreadEmails + folder.unreadEmails,
            }
          : {
              ...folder,
              id: key,
              role: key.startsWith('role:') ? folder.role : null,
              parentId: (folder.parentId && keyOf.get(folder.parentId)) || null,
            },
      )
    }
  }
  return [...merged.values()]
}

/**
 * The same services over several Gmail accounts at once. Everything that comes out carries its
 * account in its id, so everything that goes back in reaches the account it came from.
 */
export function combineMailAccounts(
  services: NativeMailServices & { projects: NativeProjectStore; cleanup: Invoke },
  accounts: readonly NativeAccount[],
  cache: NativeMailCache,
): NativeMailServices {
  const { gmail, drafts, schedule, followUp, projects, cleanup, saved, senders } = services
  const members = accounts.map(({ id }) => id)
  const { client: queries } = cache

  /** Where a call goes: the account in the id, or the one named. Never a guess. */
  function route(accountId: string, id = ''): { accountId: string; id: string } {
    const split = splitId(id)
    if (split.accountId && members.includes(split.accountId))
      return { accountId: split.accountId, id: split.id }
    if (split.accountId || !members.includes(accountId))
      throw new Error('This email’s account isn’t connected.')
    return { accountId, id }
  }
  const tagged = <M extends NativeMessage>(accountId: string, message: M): M => ({
    ...message,
    id: withAccount(accountId, message.id),
    threadId: withAccount(accountId, message.threadId),
  })

  // Answers asked for before a change was confirmed must not be used after it.
  const changes = new Map<string, number>()
  async function changing<T>(accountId: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } finally {
      changes.set(accountId, (changes.get(accountId) ?? 0) + 1)
    }
  }

  const requests = new Map<string, Request<unknown>>()
  function request<T>(key: string, load: () => Promise<T>, arrived: () => void): Request<T> {
    const known = requests.get(key) as Request<T> | undefined
    if (known) {
      // A late answer is used once. The next refresh asks again.
      if (known.settled) requests.delete(key)
      return known
    }
    const entry: Request<T> = {
      settled: false,
      late: false,
      answer: load().then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      ),
    }
    requests.set(key, entry)
    void entry.answer.then(() => {
      entry.settled = true
      if (!entry.late) {
        requests.delete(key)
        return
      }
      setTimeout(() => {
        if (requests.get(key) === entry) requests.delete(key)
      }, lateAnswer)
      arrived()
    })
    return entry
  }
  /** Every account's answer, or no answer yet for one that would hold the others up. */
  async function gather<T>(
    what: unknown,
    load: (accountId: string) => Promise<T>,
    arrived: () => void,
  ): Promise<Map<string, Answer<T>>> {
    const answers = new Map<string, Answer<T>>()
    const asked = members.map((accountId) => ({
      accountId,
      entry: request(
        JSON.stringify([accountId, changes.get(accountId) ?? 0, what]),
        () => load(accountId),
        arrived,
      ),
    }))
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      for (const { accountId, entry } of asked)
        void entry.answer.then((answer) => {
          answers.set(accountId, answer)
          if (answers.size === asked.length) {
            clearTimeout(timer)
            resolve()
          } else if ('value' in answer) timer ??= setTimeout(resolve, slowAccount)
        })
    })
    const result = new Map(answers)
    for (const { accountId, entry } of asked) if (!result.has(accountId)) entry.late = true
    if (![...result.values()].some((answer) => 'value' in answer))
      throw (result.get(members[0]) as { error: unknown }).error
    return result
  }

  const foldersKey = (accountId: string) => nativeMailKeys.folders('gmail', accountId)
  const loadFolders = (accountId: string, staleTime: number) =>
    queries.fetchQuery<NativeFolder[]>({
      queryKey: foldersKey(accountId),
      queryFn: async () => (await gmail.mailboxes(accountId)).mailboxes,
      staleTime,
    })
  async function folderIn(accountId: string, key: string) {
    const folders = queries.getQueryData<NativeFolder[]>(foldersKey(accountId))
    const keys = folderKeys(folders ?? (await loadFolders(accountId, Infinity)))
    // Gmail can hide All Mail. Searching that account's inbox beats leaving the account out.
    return (keys.get(key) ?? (key === 'role:archive' ? keys.get('role:inbox') : undefined))?.id
  }

  /** An account's rows as the combined lists last had them, with changes made since. */
  function savedRows(accountId: string, folder: string, search: string) {
    const lists = queries
      .getQueryCache()
      .findAll({
        queryKey: nativeMailScope('gmail', combinedAccountId),
        predicate: ({ queryKey: key, state }) =>
          key[3] === 'list' && key[4] === folder && key[7] === search && !!state.data,
      })
      .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
      .map(({ state }) => (state.data as NativeList).emails)
    const rows = new Map<string, NativeMessage>()
    for (const row of lists.flat())
      if (splitId(row.id).accountId === accountId && !rows.has(row.id)) rows.set(row.id, row)
    return [...rows.values()].sort((a, b) => received(b) - received(a))
  }

  async function newest(folder: string, limit: number, search = ''): Promise<NativeList> {
    const answers = await gather<NativeList>(
      ['list', folder, limit, search],
      async (accountId) => {
        const id = await folderIn(accountId, folder)
        if (!id) return { position: 0, total: 0, emails: [] }
        const list = await queryRecentNativeMessages(
          gmail,
          accountId,
          id,
          limit,
          search || undefined,
        )
        return { ...list, emails: list.emails.map((message) => tagged(accountId, message)) }
      },
      () =>
        void queries.invalidateQueries({
          queryKey: nativeMailScope('gmail', combinedAccountId),
          predicate: ({ queryKey: key }) =>
            key[3] === 'list' && key[4] === folder && key[7] === search,
        }),
    )
    const lists = members.map((accountId): NativeList => {
      const answer = answers.get(accountId)
      if (answer && 'value' in answer) return answer.value
      const emails = savedRows(accountId, folder, search)
      return { position: 0, total: emails.length, emails }
    })
    const failed = members.filter((accountId) => 'error' in (answers.get(accountId) ?? {}))
    const missing = members.filter((accountId) => {
      const answer = answers.get(accountId)
      return !answer || 'error' in answer
    })
    return {
      position: 0,
      total: lists.every(({ total }) => total != null)
        ? lists.reduce((sum, { total }) => sum + total!, 0)
        : undefined,
      emails: mergeNewest(lists.map(({ emails }) => emails)),
      ...(failed.length ? { failed } : {}),
      ...(missing.length ? { missing } : {}),
    }
  }

  const client: NativeGmailClient = {
    ...gmail,
    async mailboxes() {
      const answers = await gather<NativeFolder[]>(
        ['folders'],
        // A slow answer is already saved when the refresh it causes asks again.
        (accountId) => loadFolders(accountId, 2_000),
        () =>
          void queries.invalidateQueries({ queryKey: foldersKey(combinedAccountId), exact: true }),
      )
      const lists = members.map((accountId) => {
        const answer = answers.get(accountId)
        return answer && 'value' in answer
          ? answer.value
          : (queries.getQueryData<NativeFolder[]>(foldersKey(accountId)) ?? [])
      })
      return { state: '', mailboxes: mergeFolders(lists) }
    },
    async query(_, folder, position, limit, search) {
      const list = await newest(folder, position + limit, search)
      return { ...list, position, emails: list.emails.slice(position, position + limit) }
    },
    // Not cut to the limit: a busy account must not push a quiet one's mail out of the window.
    recent: (_, folder, limit, search) => newest(folder, limit, search),
    async message(accountId, emailId) {
      const to = route(accountId, emailId)
      return tagged(to.accountId, await gmail.message(to.accountId, to.id))
    },
    async conversation(accountId, emailId) {
      const to = route(accountId, emailId)
      const history = await gmail.conversation(to.accountId, to.id)
      return {
        ...history,
        messages: history.messages.map((message) => tagged(to.accountId, message)),
      }
    },
    async findConversation(accountId, threadKey) {
      const to = route(accountId, threadKey)
      return withAccount(to.accountId, await gmail.findConversation(to.accountId, to.id))
    },
    async attachment(accountId, emailId, partId) {
      const to = route(accountId, emailId)
      return gmail.attachment(to.accountId, to.id, partId)
    },
    async identities(accountId) {
      const from = accountId === combinedAccountId ? members : [accountId]
      const found = await Promise.allSettled(
        from.map(async (id) =>
          (await gmail.identities(id)).map((identity) => ({
            ...identity,
            id: withAccount(id, identity.id),
            accountId: id,
          })),
        ),
      )
      const identities = found.flatMap((result) =>
        result.status === 'fulfilled' ? result.value : [],
      )
      const failure = found.find((result) => result.status === 'rejected')
      if (!identities.length && failure) throw failure.reason
      return identities
    },
    async send(accountId, identityId, to, subject, text, options) {
      const from = route(accountId, identityId)
      if (accountId !== combinedAccountId && from.accountId !== accountId)
        throw new Error('That address belongs to another account.')
      return changing(from.accountId, () =>
        gmail.send(from.accountId, from.id, to, subject, text, options),
      )
    },
    answerInvite: async (accountId, ...answer) =>
      gmail.answerInvite(route(accountId).accountId, ...answer),
    async setRead(accountId, emailId, ...change) {
      const to = route(accountId, emailId)
      return changing(to.accountId, () => gmail.setRead(to.accountId, to.id, ...change))
    },
    async setStarred(accountId, emailId, ...change) {
      const to = route(accountId, emailId)
      return changing(to.accountId, () => gmail.setStarred(to.accountId, to.id, ...change))
    },
    async archive(accountId, emailId, conversation) {
      const to = route(accountId, emailId)
      const receipt = await changing(to.accountId, () =>
        gmail.archive(to.accountId, to.id, conversation),
      )
      return receipt && { ...receipt, accountId: to.accountId }
    },
    async trash(accountId, emailId, conversation) {
      const to = route(accountId, emailId)
      const receipt = await changing(to.accountId, () =>
        gmail.trash(to.accountId, to.id, conversation),
      )
      return receipt && { ...receipt, accountId: to.accountId }
    },
    async undo(accountId, { accountId: moved, ...receipt }) {
      const owner = moved ?? route(accountId).accountId
      return changing(owner, () => gmail.undo(owner, receipt))
    },
    async unsubscribe(accountId, emailId, host) {
      const to = route(accountId, emailId)
      return gmail.unsubscribe(to.accountId, to.id, host)
    },
  }

  /** One store per account on this device. All must be readable, so nothing seems to be gone. */
  const all = async <T>(load: (accountId: string) => Promise<T[]>): Promise<T[]> =>
    (await Promise.all(members.map(load))).flat()

  const reminders = () =>
    all<FollowUp>(async (accountId) =>
      (await followUp.list(accountId)).map((entry) => ({
        ...entry,
        id: withAccount(accountId, entry.id),
        emailId: withAccount(accountId, entry.emailId),
      })),
    )
  const queue = () =>
    all<ScheduledEntry>(async (accountId) =>
      (await schedule.list(accountId)).map((entry) => ({
        ...entry,
        id: withAccount(accountId, entry.id),
      })),
    )
  const directory = async (): Promise<ProjectDirectory> => {
    const merged = new Map<string, ProjectDirectory['projects'][number]>()
    const lists = await Promise.all(
      members.map(async (accountId) => ({ accountId, ...(await projects.list(accountId)) })),
    )
    for (const { accountId, projects: own } of lists)
      for (const project of own) {
        const items = project.items.map((item) => ({
          ...item,
          threadKey: withAccount(accountId, item.threadKey),
        }))
        const known = merged.get(project.id)
        merged.set(project.id, {
          ...(known ?? project),
          items: [...(known?.items ?? []), ...items],
        })
      }
    return { projects: [...merged.values()] }
  }
  const holding = async (projectId: string) => {
    const lists = await Promise.all(members.map((accountId) => projects.list(accountId)))
    return members.filter((_, index) => lists[index].projects.some(({ id }) => id === projectId))
  }
  const rawDraft = ({ replySourceId, ...draft }: GmailDraft): GmailDraft => ({
    ...draft,
    ...(replySourceId ? { replySourceId: splitId(replySourceId).id } : {}),
  })
  const taggedDraft = (accountId: string, draft: GmailDraft): GmailDraft =>
    draft.replySourceId
      ? { ...draft, replySourceId: withAccount(accountId, draft.replySourceId) }
      : draft

  return {
    ...services,
    accounts,
    gmail: client,
    saved: saved && {
      ...saved,
      async search(_, query, position, limit) {
        const end = position + limit
        const lists = await Promise.all(
          members.map(async (accountId) => {
            const list = await saved.search(accountId, query, 0, end)
            return { ...list, emails: list.emails.map((message) => tagged(accountId, message)) }
          }),
        )
        return {
          position,
          total: lists.reduce((sum, { total }) => sum + (total ?? 0), 0),
          emails: mergeNewest(lists.map(({ emails }) => emails)).slice(position, end),
        }
      },
      async text(accountId, emailId) {
        const to = route(accountId, emailId)
        return saved.text(to.accountId, to.id)
      },
    },
    // These name a real account. Lists asked for before mail left must not come back after it.
    senders: senders && {
      ...senders,
      clear: (accountId, sender) => changing(accountId, () => senders.clear(accountId, sender)),
      tick: (accountId) => changing(accountId, () => senders.tick(accountId)),
    },
    // Each account keeps its own drafts, so these always name a real account.
    drafts: {
      ...drafts,
      async list(accountId) {
        const { accountId: owner } = route(accountId)
        const saved = await drafts.list(owner)
        return saved.map(({ id, draft }) => ({ id, draft: taggedDraft(owner, draft) }))
      },
      async load(accountId, draftId) {
        const { accountId: owner } = route(accountId)
        const draft = await drafts.load(owner, draftId)
        return draft && taggedDraft(owner, draft)
      },
      save: async (accountId, draftId, draft) =>
        drafts.save(route(accountId).accountId, draftId, rawDraft(draft)),
      clear: async (accountId, draftId, allowPending, expected) =>
        drafts.clear(
          route(accountId).accountId,
          draftId,
          allowPending,
          expected && rawDraft(expected),
        ),
    },
    schedule: {
      list: queue,
      async add(value) {
        const from = route(value.accountId, value.identityId)
        if (from.accountId !== value.accountId)
          throw new Error('That address belongs to another account.')
        await schedule.add({ ...value, identityId: from.id })
        return queue()
      },
      async cancel(accountId, id) {
        const to = route(accountId, id)
        await schedule.cancel(to.accountId, to.id)
        return queue()
      },
      async remove(accountId, id) {
        const to = route(accountId, id)
        await schedule.remove(to.accountId, to.id)
        return queue()
      },
      async tick() {
        // One account that can't send must not hold back what another has due.
        const sent = await Promise.allSettled(members.map((accountId) => schedule.tick(accountId)))
        const failure = sent.find((result) => result.status === 'rejected')
        if (failure && sent.every((result) => result.status === 'rejected')) throw failure.reason
        return queue()
      },
      async reconcile(accountId, id) {
        const to = route(accountId, id)
        await schedule.reconcile(to.accountId, to.id)
        return queue()
      },
    },
    followUp: {
      list: reminders,
      async add(accountId, emailId, days, mode) {
        const to = route(accountId, emailId)
        await followUp.add(to.accountId, to.id, days, mode)
        return reminders()
      },
      async dismiss(accountId, id) {
        const to = route(accountId, id)
        await followUp.dismiss(to.accountId, to.id)
        return reminders()
      },
      async resolve(accountId, id) {
        const to = route(accountId, id)
        return withAccount(to.accountId, await followUp.resolve(to.accountId, to.id))
      },
      async check(accountId, id) {
        const to = route(accountId, id)
        await followUp.check(to.accountId, to.id)
        return reminders()
      },
    },
    projects: {
      list: directory,
      async edit(accountId, edit) {
        if (edit.kind === 'create')
          // In every account, so mail from any of them can be linked to it.
          await Promise.all(members.map((id) => projects.edit(id, edit)))
        else if (edit.kind === 'unlink') {
          const to = route(accountId, edit.threadKey)
          await projects.edit(to.accountId, { ...edit, threadKey: to.id })
        } else
          await Promise.all((await holding(edit.projectId)).map((id) => projects.edit(id, edit)))
        return directory()
      },
      async link(accountId, projectId, emailId, subject) {
        const to = route(accountId, emailId)
        // Projects made before the accounts were combined are only in one of them.
        const { projects: own } = await projects.list(to.accountId)
        if (!own.some(({ id }) => id === projectId)) {
          const project = (await directory()).projects.find(({ id }) => id === projectId)
          if (!project) throw new Error('That project no longer exists.')
          await projects.edit(to.accountId, { kind: 'create', id: projectId, name: project.name })
        }
        await projects.link(to.accountId, projectId, to.id, subject)
        return directory()
      },
      async open(accountId, projectId, threadKey) {
        const to = route(accountId, threadKey)
        return withAccount(to.accountId, await projects.open(to.accountId, projectId, to.id))
      },
    },
    cleanup: async <T>(command: string, { account, ...args }: Record<string, unknown> = {}) => {
      if (command === 'gmail_cleanup_tick') {
        const moved = await Promise.allSettled(
          members.map((accountId) => cleanup<number>(command, { accountId })),
        )
        const count = moved.reduce(
          (sum, result) => sum + (result.status === 'fulfilled' ? result.value : 0),
          0,
        )
        const failure = moved.find((result) => result.status === 'rejected')
        if (failure && !count) throw failure.reason
        return count as T
      }
      if (command !== 'gmail_cleanup_list')
        await cleanup(command, { ...args, accountId: route(String(account)).accountId })
      return (await all<object>(async (accountId) =>
        (await cleanup<object[]>('gmail_cleanup_list', { accountId })).map((rule) => ({
          ...rule,
          accountId,
        })),
      )) as T
    },
  }
}
