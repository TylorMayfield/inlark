import type { RepositoryImageDiff, RepositoryImageVersion } from '@inlark/core'
import { useState } from 'react'
import { FileImage } from '@inlark/ui/icons'

function ImageVersion({
  image,
  label,
  path,
}: {
  image: RepositoryImageVersion
  label: string
  path: string
}) {
  const [dimensions, setDimensions] = useState('')
  const [failed, setFailed] = useState(false)
  const size =
    image.bytes === null
      ? ''
      : image.bytes < 1024
        ? `${image.bytes} B`
        : image.bytes < 1024 * 1024
          ? `${(image.bytes / 1024).toFixed(1)} KB`
          : `${(image.bytes / (1024 * 1024)).toFixed(1)} MB`
  return (
    <figure className="repo-image-version">
      <figcaption>
        <span>{label}</span>
        <span>{[dimensions, size].filter(Boolean).join(' · ')}</span>
      </figcaption>
      <div className="repo-image-canvas" tabIndex={0} aria-label={`${label} image preview`}>
        {image.dataUrl && !failed ? (
          <img
            src={image.dataUrl}
            alt={`${label}: ${path}`}
            onLoad={(event) => {
              const image = event.currentTarget
              setDimensions(`${image.naturalWidth} × ${image.naturalHeight}`)
            }}
            onError={() => setFailed(true)}
          />
        ) : (
          <div className="repo-image-unavailable" role="status">
            <FileImage size={22} aria-hidden />
            <p>
              {failed
                ? 'This image could not be displayed.'
                : image.message || 'Image preview unavailable.'}
            </p>
          </div>
        )}
      </div>
    </figure>
  )
}

export function RepositoryImagePreview({
  images,
  path,
  staged,
}: {
  images: RepositoryImageDiff
  path: string
  staged: boolean
}) {
  const [actualSize, setActualSize] = useState(false)
  return (
    <div className="repo-image-preview" data-actual-size={actualSize}>
      <div className="repo-image-toolbar">
        <span>
          <FileImage size={13} aria-hidden /> Image preview
        </span>
        <div role="group" aria-label="Image scale">
          <button type="button" aria-pressed={!actualSize} onClick={() => setActualSize(false)}>
            Fit
          </button>
          <button type="button" aria-pressed={actualSize} onClick={() => setActualSize(true)}>
            100%
          </button>
        </div>
      </div>
      <div className="repo-image-versions">
        {images.before && (
          <ImageVersion
            key={`before:${images.before.dataUrl}`}
            image={images.before}
            label="Before"
            path={path}
          />
        )}
        {images.after && (
          <ImageVersion
            key={`after:${images.after.dataUrl}`}
            image={images.after}
            label={images.before ? 'After' : staged ? 'Staged image' : 'New image'}
            path={path}
          />
        )}
      </div>
    </div>
  )
}
