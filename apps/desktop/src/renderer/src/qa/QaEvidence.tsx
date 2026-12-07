import { useEffect, useState } from 'react'
import { FileImage, Play } from '@inlark/ui/icons'
import { useRepositoryServices } from '../repositories/runtime'
import type { EvidenceRef } from '../repositories/testing/qa-hub-model'
import { repositoryError } from '../repositories/presentation'

function EvidenceItem({ repositoryId, evidence }: { repositoryId: string; evidence: EvidenceRef }) {
  const services = useRepositoryServices()
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const identity = JSON.stringify(evidence)
  useEffect(() => {
    let active = true
    setValue('')
    setError('')
    const request =
      'findingId' in evidence
        ? services.checks.evidence(
            repositoryId,
            evidence.source,
            evidence.entryId,
            evidence.findingId,
            evidence.index,
          )
        : evidence.source === 'screen'
          ? services.checks.image(repositoryId, evidence.entryId)
          : services.flows.video(
              repositoryId,
              evidence.source === 'flow' ? 'flow' : 'exploration',
              evidence.entryId,
            )
    void request.then(
      (source) => {
        if (active) setValue(source)
      },
      (cause) => {
        if (active) setError(repositoryError(cause, 'This evidence could not load. Try again.'))
      },
    )
    return () => {
      active = false
    }
  }, [repositoryId, services, identity, attempt])
  return (
    <figure className="qa-hub-evidence-item">
      {error ? (
        <div className="qa-hub-media-error" role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => retry((value) => value + 1)}>
            Retry evidence
          </button>
        </div>
      ) : !value ? (
        <div className="qa-hub-media-loading" role="status">
          {evidence.kind === 'video' ? (
            <Play size={20} aria-hidden />
          ) : (
            <FileImage size={20} aria-hidden />
          )}
          <span>Loading {evidence.kind === 'video' ? 'recording' : 'screenshot'}…</span>
        </div>
      ) : evidence.kind === 'video' ? (
        <video
          src={value}
          controls
          playsInline
          preload="metadata"
          aria-label={evidence.caption}
          onError={() =>
            setError(
              'This recording could not be played. Export it as H.264 MP4 or WebM and retry.',
            )
          }
        />
      ) : (
        <a href={value} target="_blank" rel="noreferrer" title="Open full-size screenshot">
          <img
            src={value}
            alt={evidence.caption}
            onError={() =>
              setError('This screenshot could not be displayed. Capture it again and retry.')
            }
          />
        </a>
      )}
      <figcaption>{evidence.caption}</figcaption>
    </figure>
  )
}
export function QaEvidence({
  repositoryId,
  items,
}: {
  repositoryId: string
  items: EvidenceRef[]
}) {
  const [selected, setSelected] = useState('')
  if (!items.length) return null
  const evidence = items.find((item) => JSON.stringify(item) === selected) ?? items[0]!
  return (
    <section className="qa-hub-evidence" aria-label="Recorded evidence">
      <h3>Evidence</h3>
      {items.length > 1 && (
        <nav className="qa-hub-evidence-picker" aria-label="Evidence attachments">
          {items.map((item, index) => (
            <button
              type="button"
              key={JSON.stringify(item)}
              title={item.caption}
              aria-pressed={JSON.stringify(item) === JSON.stringify(evidence)}
              onClick={() => setSelected(JSON.stringify(item))}
            >
              {item.kind === 'video' ? 'Video' : 'Screenshot'} {index + 1}
            </button>
          ))}
        </nav>
      )}
      <EvidenceItem
        key={JSON.stringify(evidence)}
        repositoryId={repositoryId}
        evidence={evidence}
      />
    </section>
  )
}
