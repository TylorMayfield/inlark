import type { RepositoryTaskImage } from '@inlark/core'
import { Modal } from '@inlark/ui'
import { FileImage, LoaderCircle, X } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { useRepositoryServices } from './runtime'

function TaskImage({
  image,
  repositoryId,
  taskId,
  remove,
}: {
  image: RepositoryTaskImage
  repositoryId: string
  taskId: string
  remove?: (id: string) => void
}) {
  const service = useRepositoryServices().tasks
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const tile = useRef<HTMLElement>(null)
  const [visible, setVisible] = useState(false)
  const load = visible || open
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting), {
      rootMargin: '160px',
    })
    if (tile.current) observer.observe(tile.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    let active = true
    setUrl('')
    setFailed(false)
    if (!load) return
    service
      .image(repositoryId, taskId, image.id)
      .then((data) => {
        if (!active) return
        if (/^data:image\/(png|jpeg|webp|gif);base64,/.test(data)) setUrl(data)
        else setFailed(true)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [service, repositoryId, taskId, image.id, load])
  return (
    <figure className="repo-codex-image" ref={tile}>
      <button
        type="button"
        className="repo-codex-image-open"
        disabled={!url || failed}
        onClick={() => setOpen(true)}
        aria-label={`Preview ${image.name}`}
      >
        {url && !failed ? (
          <img src={url} alt={image.name} loading="lazy" onError={() => setFailed(true)} />
        ) : failed ? (
          <FileImage size={20} aria-hidden />
        ) : (
          <LoaderCircle size={16} className="repo-codex-spinner" aria-hidden />
        )}
        <span>{failed ? 'Image unavailable' : image.name}</span>
      </button>
      {remove && (
        <button
          type="button"
          className="repo-codex-image-remove"
          onClick={() => remove(image.id)}
          aria-label={`Remove ${image.name}`}
        >
          <X size={12} aria-hidden />
        </button>
      )}
      <Modal open={open} onOpenChange={setOpen} title={image.name}>
        <div className="repo-codex-image-expanded">
          <img src={url} alt={image.name} />
        </div>
      </Modal>
    </figure>
  )
}

export function TaskImages({
  images,
  repositoryId,
  taskId,
  remove,
}: {
  images: RepositoryTaskImage[]
  repositoryId: string
  taskId: string
  remove?: (id: string) => void
}) {
  if (!images.length) return null
  return (
    <div className="repo-codex-images" aria-label={remove ? 'Attached images' : 'Message images'}>
      {images.map((image) => (
        <TaskImage
          key={image.id}
          image={image}
          repositoryId={repositoryId}
          taskId={taskId}
          remove={remove}
        />
      ))}
    </div>
  )
}
