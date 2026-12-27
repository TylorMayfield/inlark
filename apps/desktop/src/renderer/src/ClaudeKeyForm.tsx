import { LockKeyhole } from '@inlark/ui/icons'
import { useState } from 'react'

const button =
  'inline-flex min-h-7 items-center rounded-md border border-border-strong bg-raised px-2.5 text-[11px] font-medium text-secondary hover:bg-hover hover:text-strong focus-visible:outline-2 disabled:opacity-40'

/** The key is sent once to the native credential store and never read back. */
export function ClaudeKeyForm({
  saved,
  disabled,
  onChange,
  close,
}: {
  saved: boolean
  disabled: boolean
  onChange: (key: string | null) => Promise<boolean>
  close: () => void
}) {
  const [key, setKey] = useState('')
  return (
    <form
      className="mt-3 ml-4.5 grid gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (!key.trim() || disabled) return
        void onChange(key.trim()).then((ok) => {
          if (!ok) return
          setKey('')
          close()
        })
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        close()
      }}
    >
      <label htmlFor="claude-api-key" className="sr-only">
        Anthropic API key
      </label>
      <input
        id="claude-api-key"
        type="password"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        maxLength={512}
        value={key}
        placeholder={saved ? 'Paste a new key to replace the saved one' : 'sk-ant-…'}
        disabled={disabled}
        onChange={(event) => setKey(event.currentTarget.value)}
        className="min-w-0 rounded-md border border-border-strong bg-field px-2.5 py-1.5 text-xs focus-visible:outline-2 disabled:opacity-40"
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto inline-flex items-center gap-1.5 text-[11px] text-faint">
          <LockKeyhole size={12} aria-hidden /> Saved in your system credential store. Usage is
          billed to your Anthropic account.
        </span>
        {saved && (
          <button
            type="button"
            className={button}
            disabled={disabled}
            onClick={() => void onChange(null).then((ok) => ok && close())}
          >
            Remove key
          </button>
        )}
        <button type="button" className={button} disabled={disabled} onClick={close}>
          Cancel
        </button>
        <button
          type="submit"
          className={`${button} border-transparent bg-accent-solid text-white hover:bg-accent-solid hover:text-white hover:opacity-90`}
          disabled={disabled || !key.trim()}
        >
          Save key
        </button>
      </div>
    </form>
  )
}
