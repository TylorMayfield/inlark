import { useState } from 'react'

/** The key is sent once to the native credential store and never read back. */
export function ClaudeKeyForm({
  saved,
  disabled,
  onChange,
}: {
  saved: boolean
  disabled: boolean
  onChange: (key: string | null) => Promise<boolean>
}) {
  const [key, setKey] = useState('')
  const button =
    'rounded-md border border-border-strong bg-raised px-3 py-2 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
  return (
    <form
      className="mt-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!key.trim() || disabled) return
        void onChange(key.trim()).then((ok) => ok && setKey(''))
      }}
    >
      <label htmlFor="claude-api-key" className="block text-xs text-muted">
        API key
      </label>
      <div className="mt-1.5 flex flex-wrap gap-2">
        <input
          id="claude-api-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={512}
          value={key}
          placeholder={saved ? 'Enter a new key to replace it' : 'sk-ant-…'}
          disabled={disabled}
          onChange={(event) => setKey(event.currentTarget.value)}
          className="min-w-0 flex-1 rounded-md border border-border-strong bg-raised px-3 py-2 text-xs focus-visible:outline-2 disabled:opacity-40"
        />
        <button type="submit" className={button} disabled={disabled || !key.trim()}>
          Save key
        </button>
        {saved && (
          <button
            type="button"
            className={button}
            disabled={disabled}
            onClick={() => void onChange(null)}
          >
            Remove
          </button>
        )}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        Create a key in the Anthropic Console. It is stored in your system credential store, and
        usage is billed to your Anthropic account.
      </p>
    </form>
  )
}
