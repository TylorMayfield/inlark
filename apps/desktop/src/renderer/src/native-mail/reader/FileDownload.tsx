import { ContextMenuTarget, Notice } from '@inlark/ui'
import { Download, LoaderCircle } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { attachmentIcon } from '../../attachment-icon'
import { copyContextText } from '../../ContextMenus'
import { safeAttachmentName } from '../../mail-actions'
import { attachmentData } from '../attachment-data'
import type { NativeAttachment } from '../contracts'
import { useNativeMailServices } from '../runtime'

/** A file on one compact button: the first press fetches it, the next saves it. */
export function FileDownload({
  accountId,
  emailId,
  file,
}: {
  accountId: string
  emailId: string
  file: NativeAttachment
}) {
  const { gmail } = useNativeMailServices()
  const [download, setDownload] = useState<{ url: string; filename: string } | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const inFlight = useRef(false)
  const active = useRef(true)
  const currentUrl = useRef<string | undefined>(undefined)
  const saveLink = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current)
    }
  }, [])
  async function prepare() {
    if (inFlight.current) return
    inFlight.current = true
    setStatus('loading')
    try {
      const data = await gmail.attachment(accountId, emailId, file.id)
      if (!active.current) return
      const bytes = attachmentData(data)
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current)
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
      currentUrl.current = url
      setDownload({ url, filename: safeAttachmentName(data.filename || file.filename) })
      setStatus('idle')
    } catch {
      if (active.current) setStatus('error')
    } finally {
      inFlight.current = false
    }
  }
  const label = safeAttachmentName(file.filename)
  const Icon = attachmentIcon(file.contentType.toLowerCase(), label)
  return (
    <ContextMenuTarget
      label="Attachment actions"
      items={[
        {
          label: download ? 'Save file' : 'Prepare download',
          icon: <Download size={14} />,
          disabled: status === 'loading',
          onSelect: () => (download ? saveLink.current?.click() : prepare()),
        },
        { label: 'Copy filename', onSelect: () => copyContextText(label) },
      ]}
    >
      <li className="message-file-item">
        {download ? (
          <a
            className="message-file message-file-ready"
            href={download.url}
            ref={saveLink}
            download={download.filename}
            title={`Save ${label}`}
            aria-label={`Save ${label}`}
          >
            <Icon size={15} className="shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
            <span className="message-file-save">Save</span>
          </a>
        ) : (
          <button
            type="button"
            className="message-file"
            onClick={() => void prepare()}
            aria-busy={status === 'loading'}
            title={`Download ${label}`}
            aria-label={`Prepare download for ${label}`}
          >
            <Icon size={15} className="shrink-0 text-muted" aria-hidden />
            <span className="truncate">{label}</span>
            {status === 'loading' ? (
              <LoaderCircle size={13} className="shrink-0 animate-spin text-muted" aria-hidden />
            ) : (
              <Download size={13} className="message-file-action" aria-hidden />
            )}
          </button>
        )}
        {status === 'error' && (
          <Notice>{'Could not prepare this attachment. It may be over the 8 MB limit.'}</Notice>
        )}
      </li>
    </ContextMenuTarget>
  )
}
