import { Box, Archive, Trash2 } from '@inlark/ui/icons'
import { DockerLoading } from './DockerLoading'
import type { CleanupItem, DockerResources } from './contracts'

export const dockerButton =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-raised px-3 py-1.5 text-[12px] font-medium text-secondary hover:bg-hover focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-40'

export function ResourceList({
  kind,
  resources,
  query,
  blocked,
  loading,
  remove,
}: {
  kind: 'image' | 'volume'
  resources?: DockerResources
  query: string
  blocked: boolean
  loading: boolean
  remove: (item: CleanupItem, opener: HTMLButtonElement) => void
}) {
  const text = query.trim().toLocaleLowerCase()
  const items =
    kind === 'image'
      ? resources?.images.map((item) => ({
          ...item,
          detail: item.id.replace('sha256:', '').slice(0, 12),
        }))
      : resources?.volumes.map((item) => ({ ...item, id: item.name, detail: item.driver }))
  const filtered = items?.filter((item) =>
    `${item.name} ${item.id}`.toLocaleLowerCase().includes(text),
  )
  const Icon = kind === 'image' ? Box : Archive
  if (loading) return <DockerLoading kind={kind} />
  return (
    <section
      aria-label={kind === 'image' ? 'Images' : 'Volumes'}
      className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
    >
      {!filtered?.length ? (
        <div className="px-5 py-10 text-center">
          <Icon size={24} className="mx-auto mb-3 text-faint" aria-hidden />
          <p className="text-[13px] font-medium text-secondary">
            {!items
              ? 'Storage information isn’t loaded'
              : text
                ? `No matching ${kind}s`
                : `No ${kind}s yet`}
          </p>
          <p className="mt-2 text-[12px] text-muted">
            {!items
              ? 'Refresh to read Docker storage.'
              : text
                ? 'Try another search.'
                : `Docker ${kind}s will appear here.`}
          </p>
        </div>
      ) : (
        filtered.map((item) => (
          <article
            key={item.id}
            aria-label={item.name}
            className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3.5 first:border-t-0"
          >
            <Icon size={16} className="shrink-0 text-muted" aria-hidden />
            <div className="min-w-36 flex-1">
              <h3 className="break-all text-[12px] font-medium text-strong">{item.name}</h3>
              <p className="mt-1 text-[11px] text-muted">
                <span className={kind === 'image' ? 'font-mono' : ''}>{item.detail}</span>
                <span className="mx-2 text-faint">·</span>
                {item.containers === null
                  ? 'Usage unavailable'
                  : item.containers === 0
                    ? 'Unused'
                    : `${item.containers} container${item.containers === 1 ? '' : 's'}`}
              </p>
            </div>
            <span className="text-[12px] tabular-nums text-secondary">
              {item.size === 'N/A' ? 'Size unavailable' : item.size}
            </span>
            <button
              type="button"
              className={dockerButton + ' text-danger'}
              disabled={blocked || item.containers !== 0}
              aria-label={`Delete ${kind} ${item.name}`}
              title={
                item.containers !== 0
                  ? 'Only unused items can be deleted. Remove referencing containers first.'
                  : `Delete ${kind}`
              }
              onClick={(event) =>
                remove(
                  { kind, id: item.id, name: item.name, detail: item.size },
                  event.currentTarget,
                )
              }
            >
              <Trash2 size={13} aria-hidden />
              <span>Delete</span>
            </button>
          </article>
        ))
      )}
    </section>
  )
}
