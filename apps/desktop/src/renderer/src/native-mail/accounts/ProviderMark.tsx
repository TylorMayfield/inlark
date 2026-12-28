import { Mail } from '@inlark/ui/icons'
import type { NativeMailProvider } from '../contracts'

export function GmailMark({ width = 23 }: { width?: number }) {
  return (
    <svg
      width={width}
      height={(width * 19) / 23}
      viewBox="0 0 24 20"
      fill="none"
      aria-hidden="true"
    >
      <path d="M2 18V4l10 8L22 4v14" stroke="#4285F4" strokeWidth="4" strokeLinejoin="round" />
      <path d="M2 4l10 8L22 4" stroke="#EA4335" strokeWidth="4" strokeLinejoin="round" />
      <path d="M2 10V4" stroke="#C5221F" strokeWidth="4" />
      <path d="M22 10V4" stroke="#FBBC04" strokeWidth="4" />
      <path d="M22 10v8" stroke="#34A853" strokeWidth="4" />
    </svg>
  )
}

/** The mail service's mark, sized for settings rows. */
export function ProviderMark({ provider }: { provider: NativeMailProvider }) {
  return (
    <span className="native-provider-mark" aria-hidden>
      {provider === 'gmail' ? <GmailMark width={17} /> : <Mail size={18} strokeWidth={1.6} />}
    </span>
  )
}
