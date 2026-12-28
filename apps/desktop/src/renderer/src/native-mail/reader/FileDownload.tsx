import { ContextMenuTarget, Notice } from '@inlark/ui'
import { Download, Eye, LoaderCircle } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { attachmentIcon } from '../../attachment-icon'
import { copyContextText } from '../../ContextMenus'
import { safeAttachmentName } from '../../mail-actions'
import { attachmentData } from '../attachment-data'
import type { NativeAttachment } from '../contracts'
import { useAttachmentFetch } from './useAttachment'

/** A file on one compact chip. Its name opens a preview where there is one; the arrow fetches and then saves it. */
export function FileDownload({
  accountId,
  emailId,
  file,
  preview,
}: {
  accountId: string
  emailId: string
  file: NativeAttachment
  /** Left out for files the app cannot show. */
  preview?: (opener: HTMLElement | null) => void
}) {
  const fetchFile = useAttachmentFetch(accountId, emailId)
  const [download, setDownload] = useState<{ url: string; filename: string } | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const inFlight = useRef(false)
  const active = useRef(true)
  const currentUrl = useRef<string | undefined>(undefined)
  const nameButton = useRef<HTMLButtonElement>(null)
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
      const data = await fetchFile(file.id)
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
        ...(preview
          ? [
              {
                label: 'Preview',
                icon: <Eye size={14} />,
                onSelect: () => preview(nameButton.current),
              },
            ]
          : []),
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
        <div className={'message-file' + (download ? ' message-file-ready' : '')}>
          <button
            type="button"
            ref={nameButton}
            className="message-file-name"
            onClick={() => {
              if (preview) preview(nameButton.current)
              else if (download) saveLink.current?.click()
              else void prepare()
            }}
            title={`${preview ? 'Preview' : download ? 'Save' : 'Download'} ${label}`}
          >
            <Icon size={15} className="shrink-0 text-muted" aria-hidden />
            <span className="truncate">{label}</span>
          </button>
          {download ? (
            <a
              className="message-file-save"
              href={download.url}
              ref={saveLink}
              download={download.filename}
              aria-label={`Save ${label}`}
            >
              Save
            </a>
          ) : (
            <button
              type="button"
              className="message-file-action"
              onClick={() => void prepare()}
              aria-busy={status === 'loading'}
              title={`Download ${label}`}
              aria-label={`Prepare download for ${label}`}
            >
              {status === 'loading' ? (
                <LoaderCircle size={13} className="animate-spin" aria-hidden />
              ) : (
                <Download size={13} aria-hidden />
              )}
            </button>
          )}
        </div>
        {status === 'error' && (
          <Notice>{'Could not prepare this attachment. It may be over the 8 MB limit.'}</Notice>
        )}
      </li>
    </ContextMenuTarget>
  )
}
