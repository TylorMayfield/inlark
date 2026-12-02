import type { GmailDraft } from './jmap-native'

export function gmailDraftSummary(draft: GmailDraft) {
  return {
    title: draft.subject.trim() || '(No subject)',
    detail: draft.submissionPending
      ? 'Send not confirmed. Check Gmail Sent before trying again.'
      : draft.recipient.trim()
        ? 'To: ' + draft.recipient.trim()
        : 'No recipient yet',
    action: draft.submissionPending ? 'Review' : 'Resume',
  }
}
