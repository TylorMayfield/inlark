import { ContextMenuTarget } from '@inlark/ui'
import { Download, Paperclip } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { copyContextText } from '../../ContextMenus'
import { safeAttachmentName } from '../../mail-actions'
import { attachmentData } from '../attachment-data'
import type { NativeAttachment } from '../contracts'
import { button } from '../controls'
import { useNativeMailServices } from '../runtime'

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
      <li className="flex flex-wrap items-center gap-2 rounded-md border border-border-strong px-2.5 py-2 text-xs">
        <Paperclip size={15} className="shrink-0 text-muted" aria-hidden />
        <span className="min-w-0 flex-1 break-all">{label}</span>
        {download ? (
          <a
            className={button + ' text-xs'}
            href={download.url}
            ref={saveLink}
            download={download.filename}
            aria-label={`Save ${label}`}
          >
            <Download size={13} className="mr-1 inline-block" aria-hidden /> Save file
          </a>
        ) : (
          <button
            type="button"
            className={button + ' text-xs'}
            onClick={() => void prepare()}
            disabled={status === 'loading'}
            aria-label={`Prepare download for ${label}`}
          >
            {status === 'loading' ? 'Preparing…' : 'Download'}
          </button>
        )}
        {status === 'error' && (
          <p className="basis-full text-muted" role="alert">
            Could not prepare this attachment. It may be over the 8 MB limit.
          </p>
        )}
      </li>
    </ContextMenuTarget>
  )
}
