import { attachmentBytes } from '../mail-actions'
import type { NativeAttachmentBytes } from './contracts'

export function attachmentData(value: Pick<NativeAttachmentBytes, 'base64'>) {
  if (value.base64.length > 4 * Math.ceil(attachmentBytes / 3))
    throw new Error('File exceeds limit')
  const binary = atob(value.base64)
  if (binary.length > attachmentBytes) throw new Error('File exceeds limit')
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}
