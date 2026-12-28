import { MailOpen } from '@inlark/ui/icons'

const keys = [
  ['J', 'K', 'Move through mail'],
  ['Enter', '', 'Open'],
  ['/', '', 'Search'],
] as const

/** The reading side while no email is open. */
export function ReaderPlaceholder() {
  return (
    <div className="grid place-items-center overflow-hidden p-8">
      <div className="grid justify-items-center gap-5 text-center">
        <MailOpen size={26} strokeWidth={1.4} className="text-faint" aria-hidden />
        <p className="text-[13px] text-muted">Choose an email to read it here.</p>
        <dl className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-[11px] text-muted">
          {keys.map(([first, second, label]) => (
            <div key={label} className="flex items-center gap-1.5">
              <dt className="flex gap-1">
                {[first, second].filter(Boolean).map((key) => (
                  <kbd key={key} className="rounded border border-border-strong px-1.5 py-0.5">
                    {key}
                  </kbd>
                ))}
              </dt>
              <dd>{label}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}
