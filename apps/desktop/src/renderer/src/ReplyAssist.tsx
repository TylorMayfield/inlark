import { useContext, useEffect, useId, useRef, useState } from 'react'
import { Button, IconButton } from '@inlark/ui'
import { RefreshCw, Sparkles, X } from '@inlark/ui/icons'
import { CodexEmailBridge, type CodexEmailContext } from './codex-email'
import { useCodexControls } from './CodexControls'
import { replyGistLimit } from './codex-reply'

/** Generating never changes the draft. Only an explicit application edits it. */
export function ReplyAssist({
  context,
  body,
  onApply,
  disabled = false,
  contextPending = false,
}: {
  context: CodexEmailContext
  body: string
  onApply: (text: string) => void
  disabled?: boolean
  contextPending?: boolean
}) {
  const bridge = useContext(CodexEmailBridge)
  const controls = useCodexControls()
  const [open, setOpen] = useState(false)
  const [gist, setGist] = useState('')
  const [working, setWorking] = useState(false)
  const [result, setResult] = useState<{ text: string; original: string }>()
  const [error, setError] = useState('')
  const mounted = useRef(false)
  const generation = useRef(0)
  const lock = useRef(false)
  const prompt = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      generation.current++
    }
  }, [])
  if (!bridge) return null
  const bytes = new TextEncoder().encode(gist.trim()).length
  const changed = result && result.original !== body

  async function generate() {
    if (
      !bridge?.enabled ||
      disabled ||
      contextPending ||
      lock.current ||
      !bytes ||
      bytes > replyGistLimit
    )
      return
    lock.current = true
    const current = ++generation.current
    const original = body
    setWorking(true)
    setError('')
    try {
      const text = await bridge.draftReply(gist, context)
      if (mounted.current && current === generation.current) setResult({ text, original })
    } catch (error) {
      if (mounted.current && current === generation.current)
        setError(
          error instanceof Error
            ? error.message
            : typeof error === 'string'
              ? error
              : 'Could not draft your reply. Try again.',
        )
    } finally {
      lock.current = false
      if (mounted.current && current === generation.current) setWorking(false)
    }
  }

  return (
    <section className="reply-assist" aria-label="Draft a reply with Codex">
      {!open ? (
        <Button
          type="button"
          variant="ghost"
          size="small"
          disabled={disabled}
          aria-expanded={false}
          aria-controls={id}
          onClick={() => {
            setOpen(true)
            requestAnimationFrame(() => prompt.current?.focus())
          }}
        >
          <Sparkles size={14} aria-hidden /> Draft with Codex
        </Button>
      ) : (
        <div id={id} className="reply-assist-panel">
          <header>
            <span>
              <Sparkles size={14} aria-hidden /> Draft with Codex
            </span>
            <IconButton label="Close Codex drafting" onClick={() => setOpen(false)}>
              <X size={14} aria-hidden />
            </IconButton>
          </header>
          <label htmlFor={id + '-gist'}>What would you like to say?</label>
          <textarea
            ref={prompt}
            id={id + '-gist'}
            value={gist}
            rows={2}
            maxLength={3000}
            placeholder="Thank them for the update, say Friday works, and ask for the agenda…"
            disabled={disabled || working}
            onChange={(event) => setGist(event.target.value)}
            onKeyDown={(event) => {
              if (
                (event.metaKey || event.ctrlKey) &&
                event.key === 'Enter' &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault()
                event.stopPropagation()
                void generate()
              }
            }}
          />
          <div className="reply-assist-actions">
            <span className="reply-assist-note">
              {contextPending
                ? 'Loading conversation…'
                : context.truncated
                  ? 'Uses available conversation text'
                  : 'Uses this conversation’s text'}
            </span>
            {!bridge.enabled ? (
              <Button type="button" size="small" disabled={disabled} onClick={controls?.open}>
                Set up Codex
              </Button>
            ) : (
              <Button
                type="button"
                size="small"
                disabled={disabled || working || contextPending || !bytes || bytes > replyGistLimit}
                onClick={() => void generate()}
              >
                {working && (
                  <RefreshCw size={13} aria-hidden className="motion-safe:animate-spin" />
                )}
                {working ? 'Writing…' : result ? 'Try again' : 'Generate reply'}
              </Button>
            )}
          </div>
          {bytes > replyGistLimit && <p role="alert">Keep your gist under 3,000 bytes.</p>}
          {error && <p role="alert">{error}</p>}
          {result && (
            <div className="reply-assist-result">
              <p className="reply-assist-preview" role="status">
                {result.text}
              </p>
              {changed && (
                <p className="reply-assist-note">
                  Your reply changed. Generate again before replacing it.
                </p>
              )}
              <div className="reply-assist-actions">
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  disabled={working}
                  onClick={() => setResult(undefined)}
                >
                  Dismiss
                </Button>
                <Button
                  type="button"
                  size="small"
                  disabled={disabled || working || !!changed}
                  onClick={() => {
                    onApply(result.text)
                    setResult(undefined)
                    setOpen(false)
                  }}
                >
                  {body.trim() ? 'Replace reply' : 'Use draft'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
