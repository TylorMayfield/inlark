import { describe, expect, it } from 'vitest'
import { gmailDraftSummary } from '../apps/desktop/src/renderer/src/gmail-draft-summary'
import { blankGmailDraft } from '../apps/desktop/src/renderer/src/jmap-native'

describe('Gmail Drafts sidebar summary', () => {
  it('gives a partially written draft a useful label without exposing its body', () => {
    expect(
      gmailDraftSummary({ ...blankGmailDraft(), subject: '  ', body: 'private content' }),
    ).toEqual({
      title: '(No subject)',
      detail: 'No recipient yet',
      action: 'Resume',
    })
    expect(
      gmailDraftSummary({
        ...blankGmailDraft(),
        subject: ' Working draft  ',
        recipient: '  testing@example.test ',
      }),
    ).toEqual({
      title: 'Working draft',
      detail: 'To: testing@example.test',
      action: 'Resume',
    })
  })

  it('distinguishes review of an uncertain send from a resumable draft', () => {
    expect(gmailDraftSummary({ ...blankGmailDraft(), submissionPending: true })).toEqual({
      title: '(No subject)',
      detail: 'Send not confirmed. Check Gmail Sent before trying again.',
      action: 'Review',
    })
  })
})
