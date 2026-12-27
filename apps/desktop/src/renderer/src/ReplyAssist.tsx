import { friendlyError } from '@inlark/core'
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button, IconButton, Notice } from '@inlark/ui'
import { ArrowUp, RefreshCw, Sparkles, X } from '@inlark/ui/icons'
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
  const name = controls?.name ?? 'Codex'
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
  useLayoutEffect(() => {
    const field = prompt.current
    if (!field || !open) return
    field.style.height = '0px'
    field.style.height = Math.min(104, Math.max(24, field.scrollHeight)) + 'px'
  }, [gist, open])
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
        setError(friendlyError(error, 'Could not draft your reply. Try again.'))
    } finally {
      lock.current = false
      if (mounted.current && current === generation.current) setWorking(false)
    }
  }

  return (
    <section className="reply-assist" aria-label={`Draft a reply with ${name}`}>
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
          <Sparkles size={14} aria-hidden /> Draft with {name}
        </Button>
      ) : (
        <div id={id} className="reply-assist-panel" data-working={working || undefined}>
          <div className="reply-assist-prompt">
            <Sparkles className="reply-assist-mark" size={14} aria-hidden />
            <label className="sr-only" htmlFor={id + '-gist'}>
              What would you like to say?
            </label>
            <textarea
              ref={prompt}
              id={id + '-gist'}
              value={gist}
              rows={1}
              maxLength={3000}
              placeholder="Describe your reply…"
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
            {!bridge.enabled ? (
              <Button type="button" size="small" disabled={disabled} onClick={controls?.open}>
                Set up {name}
              </Button>
            ) : (
              <IconButton
                label={working ? 'Drafting reply' : result ? 'Regenerate reply' : 'Generate reply'}
                className="reply-assist-generate"
                disabled={disabled || working || contextPending || !bytes || bytes > replyGistLimit}
                onClick={() => void generate()}
              >
                <ArrowUp size={15} aria-hidden />
              </IconButton>
            )}
            <IconButton label={`Close ${name} drafting`} onClick={() => setOpen(false)}>
              <X size={13} aria-hidden />
            </IconButton>
          </div>
          {(working || contextPending) && (
            <div className="reply-assist-progress" role="status">
              <span className="reply-assist-thinking">
                <span className="reply-assist-dots" aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
                {working ? 'Thinking…' : 'Loading conversation…'}
              </span>
              {working && (
                <div className="reply-assist-strokes" aria-hidden>
                  <i />
                  <i />
                  <i />
                </div>
              )}
            </div>
          )}
          {bytes > replyGistLimit && (
            <Notice tone="warning" layout="bar" role="alert" className="border-t border-b-0 px-3">
              Keep your gist under 3,000 bytes.
            </Notice>
          )}
          {error && (
            <Notice layout="bar" className="border-t border-b-0 px-3">
              {error}
            </Notice>
          )}
          {result && !working && (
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
                  variant="ghost"
                  size="small"
                  disabled={disabled || contextPending || !bytes || bytes > replyGistLimit}
                  onClick={() => void generate()}
                >
                  <RefreshCw size={12} aria-hidden /> Try again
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
