import type { ContextMenuEntry } from '@inlark/ui'
import { AlertCircle, Check, Copy } from '@inlark/ui/icons'
import { useEffect, useState } from 'react'
import { copyContextText } from '../../ContextMenus'
import { describeAnswer } from '../answers/answers'
import type { BillAnswer } from '../answers/bills'
import type { ParcelAnswer } from '../answers/parcels'

/** A parcel's news or what a bill asks for, in a few words. */
export function AnswerText({
  answer,
  at,
}: {
  answer: ParcelAnswer | BillAnswer
  at?: string | number | null
}) {
  const line = describeAnswer(answer, new Date(at ?? '').getTime() || 0, Date.now())
  if (!line) return null
  return (
    <span data-answer={answer.kind} className="min-w-0 truncate tabular-nums">
      {line.lead && <span className="font-semibold text-strong">{line.lead} </span>}
      <span className={line.lead && !line.soon ? 'text-muted' : 'text-foreground'}>
        {line.text}
      </span>
    </span>
  )
}

export const copyCodeMenu = (code: string): ContextMenuEntry[] => [
  { label: 'Copy code', icon: <Copy size={14} />, onSelect: () => copyContextText(code) },
  { separator: true },
]

/** The code itself is the button. It copies without opening the email or marking it as read. */
export function CopyCode({ code }: { code: string }) {
  const [result, setResult] = useState<'copied' | 'failed'>()
  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(undefined), 1800)
    return () => clearTimeout(timer)
  }, [result])
  return (
    <>
      <button
        type="button"
        className="mail-code"
        aria-label={`Copy code ${code}`}
        title="Copy code"
        onClick={() =>
          void copyContextText(code).then(
            () => setResult('copied'),
            () => setResult('failed'),
          )
        }
      >
        <span className="select-text">{code}</span>
        {result === 'copied' ? (
          <Check size={13} className="text-success" aria-hidden />
        ) : result === 'failed' ? (
          <AlertCircle size={13} className="text-danger" aria-hidden />
        ) : (
          <Copy size={13} aria-hidden />
        )}
      </button>
      <span role="status" className="sr-only">
        {result === 'copied' ? 'Code copied' : result === 'failed' ? 'The code wasn’t copied' : ''}
      </span>
    </>
  )
}
