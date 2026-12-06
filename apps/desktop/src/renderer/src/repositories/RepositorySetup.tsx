import type { Repository } from '@inlark/core'
import { Folder, Download } from '@inlark/ui/icons'
import { Select } from '@inlark/ui'
import { useState } from 'react'
import type { useLocalRepository } from './useLocalRepository'
import { repositoryButton, repositoryError } from './presentation'
import type { CloneProgress } from './contracts'
import { RepositoryCloneProgress } from './RepositoryCloneProgress'

export function RepositorySetup({
  repository,
  controller,
  attachOnly = false,
  opened,
}: {
  repository: Repository
  controller: ReturnType<typeof useLocalRepository>
  attachOnly?: boolean
  opened?: () => void
}) {
  const [mode, setMode] = useState<'clone' | 'attach'>(attachOnly ? 'attach' : 'clone')
  const [folder, setFolder] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState('')
  const [manual, setManual] = useState(false)
  const [cloneProgress, setCloneProgress] = useState<CloneProgress | null>(null)
  const cloning = controller.busy === 'Cloning repository…'
  const disabled = Boolean(controller.busy) || choosing
  async function open(mode: 'clone' | 'attach', path: string) {
    setCloneProgress(null)
    const success = await controller.run(
      mode === 'clone' ? 'Cloning repository…' : 'Opening local repository…',
      () =>
        mode === 'clone'
          ? controller.services.clone(repository, path, setCloneProgress)
          : controller.services.attach(repository, path),
      'Local repository connected.',
    )
    if (success) opened?.()
    else setManual(true)
  }
  async function choose(mode: 'clone' | 'attach') {
    if (disabled) return
    setMode(mode)
    setChoosing(true)
    setError('')
    try {
      const selected = await controller.services.chooseFolder()
      if (selected) {
        setFolder(selected)
        await open(mode, selected)
      }
    } catch (cause) {
      setManual(true)
      setError(
        repositoryError(cause, 'Could not open the folder chooser. Enter the folder path below.'),
      )
    } finally {
      setChoosing(false)
    }
  }
  return (
    <div className="mx-auto grid max-w-xl gap-5 px-6 py-8">
      <div className="flex size-12 items-center justify-center rounded-xl border border-border-strong bg-raised text-secondary">
        <Folder size={24} aria-hidden />
      </div>
      <div>
        <h3 className="text-[17px] font-semibold text-strong">
          {attachOnly ? 'Find your local repository' : 'Bring this repository to your desktop'}
        </h3>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">
          {attachOnly
            ? 'Choose the checkout folder to reconnect it. Its origin must match this repository.'
            : 'Work with files on disk, review changes, and keep your branch in sync with GitHub.'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2" aria-label="Local repository setup">
        {(
          [
            ['clone', 'Clone from GitHub…'],
            ['attach', 'Open existing folder…'],
          ] as const
        )
          .filter(([id]) => !attachOnly || id === 'attach')
          .map(([id, label]) => (
            <button
              key={id}
              type="button"
              disabled={disabled}
              className={
                repositoryButton +
                (id === 'clone' || attachOnly
                  ? ' bg-primary-solid text-white hover:bg-primary-solid/90'
                  : '')
              }
              onClick={() => void choose(id)}
            >
              {id === 'clone' ? (
                <Download size={14} aria-hidden />
              ) : (
                <Folder size={14} aria-hidden />
              )}
              {choosing && !controller.busy && mode === id ? 'Choosing folder…' : label}
            </button>
          ))}
      </div>
      {cloning && <RepositoryCloneProgress name={repository.name} progress={cloneProgress} />}
      {!attachOnly && (
        <p className="text-[11px] leading-relaxed text-muted">
          Cloning creates a new “{repository.name}” folder inside the folder you choose. Existing
          files and folders are kept.
        </p>
      )}
      <details
        open={manual}
        onToggle={(event) => setManual(event.currentTarget.open)}
        className="text-[12px] text-secondary"
      >
        <summary className="cursor-pointer rounded text-muted focus-visible:outline-2">
          Use a folder path
        </summary>
        <form
          className="mt-4 grid gap-4"
          onSubmit={async (event) => {
            event.preventDefault()
            if (!disabled) await open(mode, folder)
          }}
        >
          {!attachOnly && (
            <label className="grid gap-2">
              Action
              <Select
                aria-label="Repository setup action"
                value={mode}
                disabled={disabled}
                onValueChange={setMode}
                options={[
                  { value: 'clone', label: 'Clone from GitHub' },
                  { value: 'attach', label: 'Open existing checkout' },
                ]}
              />
            </label>
          )}
          <label className="grid gap-2 text-[12px] text-secondary">
            {mode === 'clone' ? 'Destination folder' : 'Existing checkout folder'}
            <span className="flex gap-2">
              <input
                className="repo-worktree-input min-w-0 flex-1"
                value={folder}
                onChange={(event) => setFolder(event.target.value)}
                placeholder={
                  mode === 'clone'
                    ? 'Choose the parent folder for your clone'
                    : 'Choose the root of your Git checkout'
                }
                required
                disabled={disabled}
              />
            </span>
          </label>
          <p className="text-[11px] leading-relaxed text-muted">
            {mode === 'clone'
              ? `Creates a new “${repository.name}” folder. Existing files and folders are kept.`
              : 'The folder’s origin must match this GitHub repository. Your existing files and staging are kept.'}
          </p>
          {repository.private && (
            <p className="text-[11px] text-muted">
              Private repositories need a GitHub token with Contents read permission.
            </p>
          )}
          {error && (
            <p role="alert" className="text-[12px] text-danger">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={disabled || !folder.trim()}
            className={
              repositoryButton +
              ' justify-self-start bg-primary-solid text-white hover:bg-primary-solid/90'
            }
          >
            <Download size={14} aria-hidden />{' '}
            {controller.busy || (mode === 'clone' ? 'Clone repository' : 'Open repository')}
          </button>
        </form>
      </details>
    </div>
  )
}
