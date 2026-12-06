import type { OutgoingMessage } from '@inlark/core'
import { mkdir, open, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { SubmissionJournal } from './submission-state'

/** Durable evidence for one send attempt. Saving must finish before network submission. */
export interface SubmissionStorage {
  load: () => Promise<SubmissionJournal[]>
  save: (journals: SubmissionJournal[]) => Promise<void>
  writeMime: (draftId: string, mime: Uint8Array) => Promise<void>
  removeMime: (draftId: string) => Promise<void>
  outgoingMessage: (journal: SubmissionJournal) => Promise<OutgoingMessage>
}

interface SubmissionRecordStore {
  readonly directory: string
  read: <T>(name: string, fallback: T) => Promise<T>
  write: (name: string, journals: SubmissionJournal[]) => Promise<void>
}

export class FileSubmissionStorage implements SubmissionStorage {
  constructor(private store: SubmissionRecordStore) {}

  load = () => this.store.read<SubmissionJournal[]>('submissions', [])
  save = (journals: SubmissionJournal[]) => this.store.write('submissions', journals)
  private mimePath(draftId: string) {
    return join(this.store.directory, 'outgoing', draftId + '.eml')
  }
  async writeMime(draftId: string, mime: Uint8Array) {
    await mkdir(join(this.store.directory, 'outgoing'), { recursive: true, mode: 0o700 })
    const file = await open(this.mimePath(draftId), 'w', 0o600)
    try {
      await file.writeFile(mime)
      await file.sync()
    } finally {
      await file.close()
    }
  }
  removeMime = (draftId: string) => rm(this.mimePath(draftId), { force: true })
  async outgoingMessage(journal: SubmissionJournal): Promise<OutgoingMessage> {
    return {
      messageId: journal.messageId || journal.draftId + '@inlark.local',
      emailId: journal.emailId,
      envelope: journal.envelope || { from: '', to: [] },
      mime: journal.mime ? await readFile(this.mimePath(journal.draftId)) : undefined,
    }
  }
}
