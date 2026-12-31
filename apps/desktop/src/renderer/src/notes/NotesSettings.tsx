import { Button, Notice } from '@inlark/ui'
import { LockKeyhole, Notebook } from '@inlark/ui/icons'
import { useId, useState } from 'react'
import { copyContextText } from '../ContextMenus'
import { shortDate } from '../mail-date'
import { input, label } from '../native-mail/controls'
import type { NotesBucket } from './contracts'
import { notesError } from './model'
import { useNotes } from './runtime'
import '../jira/jira.css'
import './notes.css'

/** Everything sync does, and nothing else. */
const policy = (bucket: string, folder: string) => {
  const name = bucket || 'YOUR-BUCKET'
  const inside = folder ? `${folder}/*` : '*'
  return JSON.stringify(
    {
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Action: ['s3:ListBucket'],
          Resource: `arn:aws:s3:::${name}`,
          ...(folder ? { Condition: { StringLike: { 's3:prefix': inside } } } : {}),
        },
        {
          Effect: 'Allow',
          Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
          Resource: `arn:aws:s3:::${name}/${inside}`,
        },
      ],
    },
    null,
    2,
  )
}

const tones = {
  ready: ['bg-success/10 text-success', 'bg-success'],
  problem: ['bg-danger/10 text-danger', 'bg-danger'],
  neutral: ['bg-raised text-muted', 'bg-faint'],
} as const

/** Where notes are kept and synced, in Settings → Integrations. */
export function NotesSettings() {
  const id = useId()
  const notes = useNotes()
  const { bucket, bucketFailure, sync, services } = notes
  const [editing, setEditing] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [problem, setProblem] = useState('')
  const failure = bucketFailure ?? sync.problem
  const [tone, state] = failure
    ? (['problem', failure.kind === 'network' ? 'Offline' : 'Needs attention'] as const)
    : bucket
      ? (['ready', sync.running ? 'Syncing…' : 'Connected'] as const)
      : (['neutral', bucket === null ? 'Not connected' : 'Checking…'] as const)
  const [pill, dot] = tones[tone]
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
    >
      <header className="flex items-start gap-3 px-5 pt-5 pb-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-strong bg-raised text-secondary">
          <Notebook size={18} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-title`} className="text-[13px] font-semibold text-strong">
            Notes sync
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Your notes are plain files on this computer. Connect a private S3 bucket to back them up
            and have them on your other computers too.{' '}
            <button
              type="button"
              className="jira-text-button"
              onClick={() =>
                void services
                  .openFolder()
                  .catch((cause: unknown) => setProblem(notesError(cause).message))
              }
            >
              Open the folder
            </button>
          </p>
        </div>
        <span
          role="status"
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${pill}`}
        >
          <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />
          {state}
        </span>
      </header>
      <div className="border-t border-border px-5 py-4">
        {bucket && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-strong">
                {bucket.bucket}
                {bucket.folder && ` / ${bucket.folder}`}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-muted">
                {bucket.endpoint ?? `Amazon S3, ${bucket.region}`}
                {bucket.finished && ` · Synced ${shortDate(bucket.finished)}`}
              </p>
            </div>
            {!editing && (
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setLeaving(true)}>
                  Disconnect
                </Button>
                <Button onClick={() => setEditing(true)}>Change</Button>
                <Button disabled={sync.running} onClick={() => void notes.syncNow()}>
                  Sync now
                </Button>
              </div>
            )}
          </div>
        )}
        {leaving && (
          <Notice
            tone="info"
            className="mt-3"
            title="Stop syncing?"
            actions={
              <>
                <Button
                  size="small"
                  onClick={() => {
                    setLeaving(false)
                    notes
                      .disconnect()
                      .catch((cause: unknown) => setProblem(notesError(cause).message))
                  }}
                >
                  Disconnect
                </Button>
                <Button size="small" variant="ghost" onClick={() => setLeaving(false)}>
                  Cancel
                </Button>
              </>
            }
          >
            Your notes stay on this computer and in the bucket. inlark forgets the keys.
          </Notice>
        )}
        {(problem || (failure && !editing)) && (
          <Notice
            className={bucket ? 'mt-3' : undefined}
            action={
              problem
                ? undefined
                : {
                    label: 'Try again',
                    run: () => void (bucketFailure ? notes.loadBucket() : notes.syncNow()),
                  }
            }
            onDismiss={problem ? () => setProblem('') : undefined}
          >
            {problem || failure!.message}
          </Notice>
        )}
        {bucket === null && !editing && (
          <Button variant="primary" onClick={() => setEditing(true)}>
            Connect a bucket
          </Button>
        )}
        {editing && <BucketForm previous={bucket ?? undefined} close={() => setEditing(false)} />}
      </div>
    </section>
  )
}

/** The keys go once to the native credential store and are never read back. */
function BucketForm({ previous, close }: { previous?: NotesBucket; close: () => void }) {
  const { connect } = useNotes()
  const [form, setForm] = useState({
    bucket: previous?.bucket ?? '',
    folder: previous?.folder ?? '',
    keyId: '',
    secret: '',
    endpoint: previous?.endpoint ?? '',
    region: previous?.endpoint ? previous.region : '',
  })
  const [other, setOther] = useState(!!previous?.endpoint)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [copied, setCopied] = useState(false)
  const field = (
    name: keyof typeof form,
    title: string,
    options: React.InputHTMLAttributes<HTMLInputElement> & { note?: string } = {},
  ) => {
    const { note, ...rest } = options
    return (
      <label className={label}>
        {title}
        <input
          className={input}
          value={form[name]}
          onChange={(event) => setForm({ ...form, [name]: event.currentTarget.value })}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          {...rest}
        />
        {note && <span className="text-[11px] font-normal text-muted">{note}</span>}
      </label>
    )
  }
  async function submit() {
    setBusy(true)
    setProblem('')
    try {
      await connect(other ? form : { ...form, endpoint: '', region: '' })
      close()
    } catch (cause) {
      setProblem(notesError(cause).message)
      setBusy(false)
    }
  }
  const folder = form.folder.trim().replace(/^\/+|\/+$/g, '')
  return (
    <form
      aria-label="Connect a bucket"
      className={`jira-settings-form ${previous ? 'mt-4' : ''}`}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy) void submit()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        if (!busy) close()
      }}
    >
      {field('bucket', 'Bucket name', { required: true, autoFocus: true })}
      {field('keyId', 'Access key ID', { required: true })}
      {field('secret', 'Secret access key', { required: true, type: 'password' })}
      {field('folder', 'Folder in the bucket (optional)', {
        placeholder: 'notes',
        note: 'Only needed when other things are in the bucket too.',
      })}
      <label className="flex items-center gap-2 text-xs text-secondary">
        <input
          type="checkbox"
          className="size-3.5 accent-(--accent-solid)"
          checked={other}
          disabled={busy}
          onChange={(event) => setOther(event.currentTarget.checked)}
        />
        The bucket isn’t on Amazon (Cloudflare R2, Backblaze B2, MinIO…)
      </label>
      {other && (
        <>
          {field('endpoint', 'Endpoint', { required: true, placeholder: 'https://s3.example.com' })}
          {field('region', 'Region (optional)', { placeholder: 'auto' })}
        </>
      )}
      {!other && (
        <details className="note-help">
          <summary>Which permissions does the key need?</summary>
          <p>
            Make a user in IAM just for this, with the policy below and an access key. Keep “Block
            all public access” on for the bucket.
          </p>
          <pre>{policy(form.bucket.trim(), folder)}</pre>
          <Button
            size="small"
            onClick={() => {
              void copyContextText(policy(form.bucket.trim(), folder))
              setCopied(true)
            }}
          >
            {copied ? 'Copied' : 'Copy policy'}
          </Button>
        </details>
      )}
      {problem && (
        <p role="alert" className="jira-problem">
          {problem}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Connecting…' : 'Connect'}
        </Button>
        <Button variant="ghost" onClick={close} disabled={busy}>
          Cancel
        </Button>
      </div>
      <p className="jira-connect-note">
        <LockKeyhole size={12} aria-hidden /> Saved in your system’s credential store and only sent
        to the bucket.
      </p>
    </form>
  )
}
