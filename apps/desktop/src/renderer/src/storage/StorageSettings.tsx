import { useEffect, useState } from 'react'
import { ContextMenuTarget, Dropdown, MenuItem, Modal, type ContextMenuEntry } from '@inlark/ui'
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Copy,
  File,
  Folder,
  LoaderCircle,
  Monitor,
  MoreHorizontal,
  RefreshCw,
  Search,
  Trash2,
  X,
} from '@inlark/ui/icons'
import type { StorageEntry } from './contracts'
import { formatBytes, storageColors } from './model'
import { useStorage } from './runtime'
import { StorageMap } from './StorageMap'
import './storage.css'

export function StorageSettings() {
  const controller = useStorage()
  const {
    available,
    locations,
    progress,
    folder,
    loading,
    starting,
    trashing,
    error,
    notice,
    pendingTrash,
  } = controller
  const [path, setPath] = useState('')
  const [selected, setSelected] = useState<StorageEntry>()
  const scanning = progress?.status === 'scanning'
  const busy = starting || scanning || trashing
  const trashName = locations?.platform === 'windows' ? 'Recycle Bin' : 'Trash'
  const revealName =
    locations?.platform === 'macos'
      ? 'Show in Finder'
      : locations?.platform === 'windows'
        ? 'Show in Explorer'
        : 'Show in file manager'
  const parent = folder?.breadcrumbs.at(-2)
  const currentVolume = locations?.volumes
    .filter((volume) => (progress?.rootPath ?? locations.homePath).startsWith(volume.path))
    .sort((a, b) => b.path.length - a.path.length)[0]

  useEffect(() => {
    void controller.loadLocations()
  }, [controller.loadLocations])
  useEffect(() => {
    setSelected(undefined)
  }, [folder?.entry.id, progress?.id, folder])

  function open(entry: StorageEntry) {
    if (busy || loading) return
    if (entry.kind === 'folder') void controller.browse(entry.id)
    else setSelected(entry)
  }
  function actions(entry: StorageEntry): ContextMenuEntry[] {
    return [
      ...(entry.kind === 'folder'
        ? [
            {
              label: 'Explore folder',
              icon: <Folder size={14} />,
              onSelect: () => open(entry),
              disabled: busy || loading,
            },
          ]
        : []),
      {
        label: revealName,
        icon: <ArrowUpRight size={14} />,
        onSelect: () => controller.reveal(entry),
        disabled: busy,
      },
      {
        label: 'Copy path',
        icon: <Copy size={14} />,
        onSelect: () => navigator.clipboard.writeText(entry.path),
      },
      { separator: true },
      {
        label: `Move to ${trashName}…`,
        icon: <Trash2 size={14} />,
        danger: true,
        disabled: busy || loading || !entry.canTrash,
        onSelect: () => controller.requestTrash(entry),
      },
    ]
  }

  return (
    <section className="storage-settings" aria-label="Local storage">
      <div className="storage-toolbar">
        <div>
          <h3>Storage explorer</h3>
          <p>Find the big things. Make a little room.</p>
        </div>
        {progress && (
          <button
            type="button"
            className="storage-button"
            disabled={busy || !available}
            onClick={() => void controller.scan(progress.rootPath)}
          >
            <RefreshCw size={13} aria-hidden /> Scan again
          </button>
        )}
      </div>

      {!available && (
        <div className="storage-message">
          Open the desktop app to scan your drives and manage local files.
        </div>
      )}

      <div className="storage-locations">
        <button
          type="button"
          className="storage-location storage-home"
          disabled={busy || !locations}
          onClick={() => locations && void controller.scan(locations.homePath)}
        >
          <span className="storage-location-icon">
            <Folder size={18} aria-hidden />
          </span>
          <span>
            <strong>Home folder</strong>
            <small>Your files, downloads & apps</small>
          </span>
          <Search size={14} className="storage-location-arrow" aria-hidden />
        </button>
        {locations?.volumes.map((volume) => (
          <button
            key={volume.path}
            type="button"
            className="storage-location"
            disabled={busy}
            onClick={() => void controller.scan(volume.path)}
            title={volume.path}
          >
            <span className="storage-location-icon">
              <Monitor size={18} aria-hidden />
            </span>
            <span className="storage-volume-info">
              <strong>{volume.name || volume.path}</strong>
              <small>
                {formatBytes(volume.availableBytes)} available of {formatBytes(volume.totalBytes)}
              </small>
              <span className="storage-capacity-track">
                <span
                  style={{
                    width: `${Math.min(100, Math.max(0, 1 - volume.availableBytes / volume.totalBytes) * 100)}%`,
                  }}
                />
              </span>
            </span>
            <Search size={14} className="storage-location-arrow" aria-hidden />
          </button>
        ))}
      </div>

      <form
        className="storage-path-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (path.trim()) void controller.scan(path.trim())
        }}
      >
        <label htmlFor="storage-path">Or scan a folder</label>
        <div className="input-group">
          <Folder size={14} aria-hidden />
          <input
            id="storage-path"
            value={path}
            onChange={(event) => setPath(event.target.value)}
            placeholder={
              locations?.platform === 'windows' ? 'C:\\Users\\you\\Downloads' : '/path/to/folder'
            }
            autoComplete="off"
            spellCheck={false}
            disabled={busy || !available}
          />
          <button className="storage-button" disabled={busy || !available || !path.trim()}>
            {starting ? 'Starting…' : 'Scan folder'}
            <ArrowUpRight size={13} aria-hidden />
          </button>
        </div>
      </form>

      <div className="storage-feedback" aria-live="polite" aria-atomic="true">
        {error && (
          <div role="alert" className="storage-error">
            {error}
            {!locations && available && (
              <button type="button" onClick={() => void controller.loadLocations()}>
                Try again
              </button>
            )}
          </div>
        )}
        {notice && <p className="storage-notice">{notice}</p>}
      </div>

      {scanning || starting ? (
        <div className="storage-scanning" role="status">
          <div className="storage-scan-orbit">
            <LoaderCircle
              size={32}
              className="animate-spin motion-reduce:animate-none"
              aria-hidden
            />
          </div>
          <h4>Getting the lay of your disk</h4>
          <p>
            {formatBytes(progress?.bytes ?? 0)} found <span>·</span>{' '}
            {(progress?.files ?? 0).toLocaleString()} files
          </p>
          <div className="storage-progress-track">
            <span />
          </div>
          <p className="storage-scan-path" title={progress?.currentPath}>
            {progress?.currentPath || 'Preparing your scan…'}
          </p>
          {scanning && (
            <button
              type="button"
              className="storage-button"
              onClick={() => void controller.cancel()}
            >
              <X size={13} aria-hidden /> Stop scan
            </button>
          )}
          <small>You can keep using inlark while this runs.</small>
        </div>
      ) : folder ? (
        <>
          <div className="storage-results-toolbar">
            <nav aria-label="Storage folder path">
              {folder.breadcrumbs.map((entry, index) => (
                <span key={entry.id}>
                  {index > 0 && <ChevronRight size={12} aria-hidden />}
                  <button
                    type="button"
                    onClick={() => void controller.browse(entry.id)}
                    disabled={busy || loading || entry.id === folder.entry.id}
                    title={entry.path}
                  >
                    {index === 0 ? (
                      <>
                        <Folder size={13} aria-hidden /> {entry.name}
                      </>
                    ) : (
                      entry.name
                    )}
                  </button>
                </span>
              ))}
            </nav>
            <span>
              {progress?.status === 'cancelled'
                ? 'Stopped · partial results'
                : progress?.limited
                  ? 'Partial scan'
                  : 'Scan complete'}
            </span>
          </div>
          {progress?.skipped || progress?.limited ? (
            <p className="storage-scan-note">
              {progress.skipped
                ? `${progress.skipped.toLocaleString()} items couldn’t be measured, including protected folders, links, or other volumes. `
                : ''}
              {progress.limited
                ? 'This scan reached its limit. Scan a smaller folder for the full picture. '
                : ''}
              Sizes shown cover the files in this scan.
            </p>
          ) : null}

          <div
            className={`storage-explorer ${loading || trashing ? 'is-loading' : ''}`}
            aria-busy={loading || trashing}
          >
            <div className="storage-visual">
              <StorageMap
                key={`${progress?.id}-${folder.entry.id}`}
                folder={folder}
                open={open}
                actions={actions}
              />
              <p>
                Click to explore <span>·</span> Right-click for actions
              </p>
              {currentVolume && (
                <div className="storage-volume-summary">
                  <span className="storage-free-dot" />
                  {formatBytes(currentVolume.availableBytes)} available on this drive
                </div>
              )}
            </div>
            <div className="storage-list">
              <div className="storage-list-heading">
                <h4>{folder.entry.name}</h4>
                <span>Largest first</span>
              </div>
              {parent && (
                <button
                  className="storage-parent"
                  type="button"
                  disabled={busy || loading}
                  onClick={() => void controller.browse(parent.id)}
                >
                  <ArrowLeft size={13} aria-hidden /> Up to {parent.name}
                </button>
              )}
              {folder.children.length ? (
                <ul aria-label="Files and folders by size">
                  {folder.children.map((entry, index) => {
                    const color = storageColors[(folder.offset + index) % storageColors.length]
                    const percentage = folder.entry.bytes
                      ? (entry.bytes / folder.entry.bytes) * 100
                      : 0
                    return (
                      <ContextMenuTarget
                        key={entry.id}
                        items={actions(entry)}
                        label={`Actions for ${entry.name}`}
                      >
                        <li
                          className={`storage-row ${selected?.id === entry.id ? 'is-selected' : ''}`}
                        >
                          <button
                            type="button"
                            className="storage-row-main"
                            disabled={busy || loading}
                            onClick={() => open(entry)}
                            title={entry.path}
                          >
                            <span className="storage-row-dot" style={{ background: color }} />
                            {entry.kind === 'folder' ? (
                              <Folder size={14} aria-hidden />
                            ) : (
                              <File size={14} aria-hidden />
                            )}
                            <span className="storage-row-name">
                              <strong>{entry.name}</strong>
                              <small>
                                {entry.kind === 'folder'
                                  ? `${entry.files.toLocaleString()} files`
                                  : entry.kind === 'skipped'
                                    ? 'Not measured'
                                    : 'File'}
                                {entry.skipped ? ' · incomplete' : ''}
                              </small>
                            </span>
                            <span className="storage-row-size">
                              <strong>{formatBytes(entry.bytes)}</strong>
                              <small>
                                {percentage < 0.1 && percentage > 0
                                  ? '<0.1'
                                  : percentage.toFixed(1)}
                                %
                              </small>
                            </span>
                            {entry.kind === 'folder' && <ChevronRight size={12} aria-hidden />}
                          </button>
                          <Dropdown
                            trigger={
                              <button
                                type="button"
                                className="storage-row-more"
                                aria-label={`Actions for ${entry.name}`}
                                disabled={busy}
                              >
                                <MoreHorizontal size={15} aria-hidden />
                              </button>
                            }
                          >
                            {actions(entry).map((action, i) =>
                              'separator' in action ? (
                                <div key={i} className="my-1 h-px bg-border" role="separator" />
                              ) : (
                                <MenuItem
                                  key={action.label}
                                  disabled={action.disabled}
                                  danger={action.danger}
                                  onClick={() => void action.onSelect()}
                                >
                                  {action.icon}
                                  {action.label}
                                </MenuItem>
                              ),
                            )}
                          </Dropdown>
                        </li>
                      </ContextMenuTarget>
                    )
                  })}
                </ul>
              ) : (
                <div className="storage-empty-folder">
                  <Folder size={24} aria-hidden />
                  <p>
                    {folder.entry.skipped
                      ? 'No readable items in this folder.'
                      : 'A little breathing room. This folder is empty.'}
                  </p>
                </div>
              )}
              {folder.totalChildren > 100 && (
                <div className="storage-pagination">
                  <button
                    type="button"
                    className="storage-button"
                    disabled={loading || busy || folder.offset === 0}
                    onClick={() =>
                      void controller.browse(folder.entry.id, Math.max(0, folder.offset - 100))
                    }
                  >
                    Previous
                  </button>
                  <span>
                    {folder.offset + 1}–{Math.min(folder.offset + 100, folder.totalChildren)} of{' '}
                    {folder.totalChildren.toLocaleString()}
                  </span>
                  <button
                    type="button"
                    className="storage-button"
                    disabled={loading || busy || folder.offset + 100 >= folder.totalChildren}
                    onClick={() => void controller.browse(folder.entry.id, folder.offset + 100)}
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          </div>
          {selected && (
            <div className="storage-selection">
              <File size={16} aria-hidden />
              <span>
                <strong>{selected.name}</strong>
                <small>{selected.path}</small>
              </span>
              <b>{formatBytes(selected.bytes)}</b>
              <button
                type="button"
                className="storage-button"
                disabled={busy}
                onClick={() => void controller.reveal(selected)}
              >
                {revealName}
              </button>
              <button
                type="button"
                className="storage-button storage-danger"
                disabled={busy || !selected.canTrash}
                onClick={() => controller.requestTrash(selected)}
              >
                <Trash2 size={13} aria-hidden /> Move to {trashName}
              </button>
            </div>
          )}
          <p className="storage-footnote">
            {locations?.platform === 'windows'
              ? 'Sizes reflect file lengths.'
              : 'Sizes reflect space allocated on disk; hard links count once.'}{' '}
            Protected system folders can be inspected in your file manager. Items in {trashName}{' '}
            still use disk space.
          </p>
        </>
      ) : (
        !scanning &&
        !starting && (
          <div className="storage-welcome">
            <div className="storage-welcome-rings">
              <span />
              <span />
              <span />
              <Folder size={28} aria-hidden />
            </div>
            <h4>A clearer picture of your space</h4>
            <p>Choose your home folder, a drive, or any folder to see where its space goes.</p>
            <small>Scans stay on your device. Nothing is uploaded.</small>
          </div>
        )
      )}

      <Modal
        open={Boolean(pendingTrash)}
        onOpenChange={(open) => {
          if (!open) controller.dismissTrash()
        }}
        title={`Move ${pendingTrash?.entry.kind === 'folder' ? 'folder' : 'file'} to ${trashName}?`}
        description={`You can restore this item from ${trashName} in your file manager.`}
      >
        {pendingTrash && (
          <>
            <div className="storage-trash-detail">
              <strong>{pendingTrash.entry.name}</strong>
              <span>
                {formatBytes(pendingTrash.entry.bytes)}
                {pendingTrash.entry.kind === 'folder'
                  ? ` · ${pendingTrash.entry.files.toLocaleString()} files inside`
                  : ''}
              </span>
              <p>{pendingTrash.entry.path}</p>
            </div>
            {pendingTrash.entry.skipped > 0 && (
              <p className="storage-trash-hint">
                Some contents couldn’t be measured. This moves the entire folder, including those
                items.
              </p>
            )}
            <p className="storage-trash-hint">
              Space becomes available after you empty {trashName}.
            </p>
            <div className="storage-dialog-actions">
              <button
                type="button"
                className="storage-button"
                disabled={trashing}
                onClick={controller.dismissTrash}
              >
                Keep item
              </button>
              <button
                type="button"
                className="storage-button storage-danger"
                disabled={trashing}
                onClick={() => void controller.confirmTrash()}
              >
                <Trash2 size={13} aria-hidden />
                {trashing ? 'Moving…' : `Move to ${trashName}`}
              </button>
            </div>
          </>
        )}
      </Modal>
    </section>
  )
}
