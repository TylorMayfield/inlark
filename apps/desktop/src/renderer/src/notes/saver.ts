import type { NoteChange, NotePage, NotesServices } from './contracts'

/**
 * Saves an open page shortly after each change, one save at a time. What was written stays here
 * until it is on disk, also when saving fails.
 */
export class NoteSaver {
  private pending: (() => NoteChange | null) | null = null
  private running: Promise<boolean> | null = null
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    public id: string,
    public rev: string,
    private readonly save: NotesServices['save'],
    private readonly told: {
      saved: (page: NotePage, copied: boolean, change: NoteChange) => void
      /** Null once it works again. */
      failed: (cause: unknown) => void
    },
    private readonly delay = 400,
    private readonly retryDelay = 5000,
  ) {}

  /** Nothing is waiting to be saved. */
  get settled() {
    return !this.pending && !this.running
  }

  /** More was written since the last save began. */
  get waiting() {
    return !!this.pending
  }

  /**
   * `read` is called when it is time to save, so a long page isn't written out on each key. It
   * returns null when nothing is different after all.
   */
  change(read: () => NoteChange | null) {
    this.pending = read
    this.schedule(this.delay)
  }

  private schedule(delay: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), delay)
  }

  /** Saves what is waiting now. Resolves to whether everything is on disk. */
  flush(): Promise<boolean> {
    clearTimeout(this.timer)
    this.running ??= this.run().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async run() {
    while (this.pending) {
      const read = this.pending
      this.pending = null
      try {
        const change = read()
        if (!change) {
          this.told.failed(null)
          continue
        }
        const saved = await this.save(this.id, this.rev, change)
        this.id = saved.page.id
        this.rev = saved.rev
        this.told.failed(null)
        this.told.saved(saved.page, saved.copied, change)
      } catch (cause) {
        this.pending ??= read
        this.told.failed(cause)
        this.schedule(this.retryDelay)
        return false
      }
    }
    return true
  }
}
