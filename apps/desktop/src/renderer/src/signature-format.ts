import DOMPurify from 'dompurify'
import { emailSanitizeOptions } from './email-html'
import { htmlText } from './message-text'

export const textSignatureMarker = 'data-inlark-signature-text'

/** Marks an HTML signature in a draft, so it reopens as one block instead of loose markup. */
export const signatureMarker = 'data-inlark-signature'

/** Remembers the latest result: the composer serializes its signature on every keystroke. */
const lastResult = (compute: (html: string) => string) => {
  let input: string | undefined
  let output = ''
  return (html: string) => {
    if (html !== input) [input, output] = [html, compute(html)]
    return output
  }
}

export const sanitizeSignature = lastResult(
  (html) => DOMPurify.sanitize(html, emailSanitizeOptions) as string,
)

/**
 * The plain-text alternative of an HTML signature. Whitespace in the code isn't layout, and
 * table cells, usually separate blocks of contact details, each end a line.
 */
export const signatureText = lastResult((html) =>
  htmlText(
    sanitizeSignature(html)
      .replace(/\s+/g, ' ')
      .replace(/<\/t[dh]>/gi, '$&<br>'),
  )
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n'),
)

/** An HTML signature as the composer's starting markup. */
export const signatureBlock = (html: string) =>
  '<div ' + signatureMarker + '="">' + sanitizeSignature(html) + '</div>'
