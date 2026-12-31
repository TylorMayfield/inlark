import type {
  FollowUp,
  FollowUpMode,
  GmailDraft,
  GmailSendOptions,
  Invoke,
  NativeAddress,
  NativeAttachmentBytes,
  NativeBody,
  NativeConnect,
  NativeConversation,
  UndoReceipt,
  NativeDraftStore,
  NativeFolder,
  NativeFollowUpStore,
  NativeGmailClient,
  NativeIdentity,
  NativeList,
  NativeMailClient,
  NativeSavedMail,
  NativeScheduleStore,
  NativeSenderStore,
  NativeSend,
  NativeSession,
  SavedMailStatus,
  ScheduledEntry,
  ScheduledMessage,
  StoredDraft,
} from './native-mail/contracts'

// Existing consumers can migrate independently; contracts and pure logic live below the UI.
export type * from './native-mail/contracts'
export {
  blankGmailDraft,
  chooseFolder,
  messageGroups,
  normalizeGmailPassword,
  parseGmailRecipients,
  parseRecipients,
  sendStatus,
} from './native-mail/model'

export function nativeJmap(invoke: Invoke): NativeMailClient {
  return {
    connect: (args: NativeConnect) => invoke<NativeSession>('jmap_connect', args),
    disconnect: (accountId?: string) =>
      invoke<void>('jmap_disconnect', accountId ? { accountId } : undefined),
    mailboxes: (accountId: string) =>
      invoke<{ state: string; mailboxes: NativeFolder[] }>('jmap_mailboxes', { accountId }),
    query: (
      accountId: string,
      mailboxId: string,
      position: number,
      limit: number,
      searchText?: string,
    ) =>
      invoke<NativeList>('jmap_email_query', {
        accountId,
        mailboxId,
        position,
        limit,
        ...(searchText ? { searchText } : {}),
      }),
    message: (accountId: string, emailId: string) =>
      invoke<NativeBody>('jmap_email_get', { accountId, emailId }),
    identities: (accountId: string) => invoke<NativeIdentity[]>('jmap_identities', { accountId }),
    send: (
      accountId: string,
      identityId: string,
      to: NativeAddress[],
      subject: string,
      textBody: string,
      _options?: GmailSendOptions,
    ) => invoke<NativeSend>('jmap_send', { accountId, identityId, to, subject, textBody }),
  }
}

function sendGmail(invoke: Invoke) {
  return (
    accountId: string,
    identityId: string,
    to: NativeAddress[],
    subject: string,
    textBody: string,
    options?: GmailSendOptions,
  ) =>
    invoke<NativeSend>('gmail_send', { accountId, identityId, to, subject, textBody, ...options })
}

export function nativeGmail(invoke: Invoke): NativeGmailClient {
  const client = nativeJmap((command, args) =>
    command === 'jmap_connect'
      ? invoke('gmail_connect', {
          username: args?.username,
          password: args?.password,
          ...(args?.remember === undefined ? {} : { remember: args.remember }),
        })
      : invoke(command.replace(/^jmap_/, 'gmail_'), args),
  )
  return {
    ...client,
    openAppPasswordSettings: () =>
      invoke<void>('open_mail_link', { url: 'https://myaccount.google.com/apppasswords' }),
    restore: () => invoke<NativeSession | null>('gmail_restore'),
    send: sendGmail(invoke),
    conversation: (accountId: string, emailId: string) =>
      invoke<NativeConversation>('gmail_conversation_get', { accountId, emailId }),
    findConversation: (accountId: string, threadKey: string) =>
      invoke<string>('gmail_conversation_find', { accountId, threadKey }),
    attachment: (accountId: string, emailId: string, partId: string) =>
      invoke<NativeAttachmentBytes>('gmail_attachment_get', { accountId, emailId, partId }),
    answerInvite: (accountId, to, subject, textBody, calendar) =>
      invoke<NativeSend>('gmail_invite_answer', { accountId, to, subject, textBody, calendar }),
    setRead: (accountId: string, emailId: string, read: boolean, conversation = false) =>
      invoke<void>('gmail_set_read', {
        accountId,
        emailId,
        read,
        ...(conversation ? { conversation } : {}),
      }),
    setStarred: (accountId: string, emailId: string, starred: boolean, conversation = false) =>
      invoke<void>('gmail_set_starred', {
        accountId,
        emailId,
        starred,
        ...(conversation ? { conversation } : {}),
      }),
    archive: (accountId: string, emailId: string, conversation = false) =>
      invoke<UndoReceipt | null>('gmail_archive', {
        accountId,
        emailId,
        ...(conversation ? { conversation } : {}),
      }),
    trash: (accountId: string, emailId: string, conversation = false) =>
      invoke<UndoReceipt | null>('gmail_trash', {
        accountId,
        emailId,
        ...(conversation ? { conversation } : {}),
      }),
    undo: (accountId: string, receipt: UndoReceipt) =>
      invoke<void>('gmail_undo_move', { accountId, receipt }),
    unsubscribe: (accountId: string, emailId: string, expectedHost: string) =>
      invoke<void>('gmail_unsubscribe', { accountId, emailId, expectedHost }),
  }
}

export function nativeSavedMail(invoke: Invoke): NativeSavedMail {
  return {
    status: () => invoke<SavedMailStatus>('gmail_saved_status'),
    setEnabled: (enabled) => invoke<void>('gmail_saved_enable', { enabled }),
    search: (accountId, search, position, limit) =>
      invoke<NativeList>('gmail_saved_search', { accountId, search, position, limit }),
    text: (accountId, emailId) => invoke<string | null>('gmail_saved_text', { accountId, emailId }),
  }
}

export function nativeGmailFollowUp(invoke: Invoke): NativeFollowUpStore {
  return {
    list: (accountId: string) => invoke<FollowUp[]>('gmail_followup_list', { accountId }),
    add: (accountId: string, emailId: string, days: number, mode: FollowUpMode) =>
      invoke<FollowUp[]>('gmail_followup_add', { accountId, emailId, days, mode }),
    dismiss: (accountId: string, id: string) =>
      invoke<FollowUp[]>('gmail_followup_dismiss', { accountId, id }),
    resolve: (accountId: string, id: string) =>
      invoke<string>('gmail_followup_resolve', { accountId, id }),
    check: (accountId: string, id: string) =>
      invoke<FollowUp[]>('gmail_followup_check', { accountId, id }),
  }
}

export function nativeGmailSenders(invoke: Invoke): NativeSenderStore {
  return {
    scan: (accountId, sender) =>
      invoke('gmail_senders_scan', { accountId, ...(sender ? { sender } : {}) }),
    clear: (accountId, sender) => invoke('gmail_senders_clear', { accountId, sender }),
    keptOut: (accountId) => invoke('gmail_senders_kept_out', { accountId }),
    keepOut: (accountId, sender) => invoke('gmail_senders_keep_out', { accountId, sender }),
    letIn: (accountId, sender) => invoke('gmail_senders_let_in', { accountId, sender }),
    tick: (accountId) => invoke('gmail_senders_tick', { accountId }),
  }
}

export function nativeGmailSchedule(invoke: Invoke): NativeScheduleStore {
  return {
    list: (accountId: string) => invoke<ScheduledEntry[]>('gmail_schedule_list', { accountId }),
    add: (value: ScheduledMessage) => invoke<ScheduledEntry[]>('gmail_schedule_add', value),
    cancel: (accountId: string, id: string) =>
      invoke<ScheduledEntry[]>('gmail_schedule_cancel', { accountId, id }),
    remove: (accountId: string, id: string) =>
      invoke<ScheduledEntry[]>('gmail_schedule_remove', { accountId, id }),
    tick: (accountId: string) => invoke<ScheduledEntry[]>('gmail_schedule_tick', { accountId }),
    reconcile: (accountId: string, id: string) =>
      invoke<ScheduledEntry[]>('gmail_schedule_reconcile', { accountId, id }),
  }
}

export function nativeGmailDrafts(invoke: Invoke): NativeDraftStore {
  return {
    supported: () => invoke<boolean>('gmail_drafts_supported'),
    list: (accountId) => invoke<StoredDraft[]>('gmail_draft_list', { accountId }),
    load: (accountId, draftId) =>
      invoke<GmailDraft | null>('gmail_draft_load', { accountId, draftId }),
    save: (accountId, draftId, draft) =>
      invoke<void>('gmail_draft_save', { accountId, draftId, draft }),
    clear: (accountId, draftId, allowPending, expectedDraft) =>
      invoke<void>('gmail_draft_clear', {
        accountId,
        draftId,
        allowPending,
        ...(expectedDraft ? { expectedDraft } : {}),
      }),
  }
}
