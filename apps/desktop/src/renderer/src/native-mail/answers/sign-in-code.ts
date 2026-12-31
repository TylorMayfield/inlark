import { detectAuth } from '../../../../shared/auth-detection'
import type { NativeBody, NativeMessage } from '../contracts'

/** Codes stop working within minutes, so an older one is an ordinary email again. */
export const signInCodeAge = 3_600_000

const wording =
  /\b(?:codes?|passcode|pin|otp|2fa|verif(?:y|ication)|authenticat(?:e|ion)|one[- ]time|(?:sign|log)(?:ing)?[- ]?in|two[- ](?:step|factor)|security)\b|(?:bestätigung|verifizierung|sicherheit|anmelde|einmal)/i

/** Whether a subject reads like one that comes with a code. The email itself decides. */
export const mayHaveSignInCode = (message: Pick<NativeMessage, 'subject'>) =>
  !/^\s*(?:\[|(?:re|fwd?|aw|wg):)/i.test(message.subject ?? '') &&
  wording.test(message.subject ?? '')

export function isRecentSignInCode(message: Pick<NativeMessage, 'receivedAt'>, now: number) {
  const received = Date.parse(message.receivedAt ?? '')
  return Number.isFinite(received) && now - received <= signInCodeAge
}

/**
 * The one code an email is about, ready to paste. Reads only the text it is given, and answers
 * nothing when the email holds several likely codes. Without the body, a subject can be enough.
 */
export function signInCode(
  message: Pick<NativeMessage, 'subject'> & Pick<NativeBody, 'textBody' | 'htmlBody'>,
): string | undefined {
  if (!mayHaveSignInCode(message)) return undefined
  const found = detectAuth({
    subject: message.subject ?? undefined,
    text: message.textBody ?? undefined,
    html: message.htmlBody ?? undefined,
  })
  return found?.type === 'code' ? found.value : undefined
}
