import type { CheckConfiguration } from '@inlark/core'
import { Plus, Trash2 } from '@inlark/ui/icons'
import { useRepositoryPreference, stringPreference } from '../useRepositoryPreference'
import { customProfile, configurationPreference } from './model'
import { repositoryButton } from '../presentation'

export function TestConfiguration({
  repositoryId,
  value,
  busy,
  save,
  close,
  closeLabel = 'Back to tests',
}: {
  repositoryId: string
  value: CheckConfiguration
  busy: boolean
  save: (value: CheckConfiguration) => Promise<unknown>
  close: () => void
  closeLabel?: string
}) {
  const [draft, setDraft] = useRepositoryPreference<CheckConfiguration>(
    repositoryId,
    'test-settings-draft',
    structuredClone(value),
    configurationPreference,
  )
  const [selected, setSelected] = useRepositoryPreference(
    repositoryId,
    'test-settings-profile',
    draft.profiles[0]?.id ?? '',
    stringPreference,
  )
  const profile = draft.profiles.find((p) => p.id === selected)
  function update(patch: Partial<NonNullable<typeof profile>>) {
    setDraft((d) => ({
      ...d,
      profiles: d.profiles.map((p) => (p.id === selected ? { ...p, ...patch } : p)),
    }))
  }
  return (
    <form
      className="checks-settings"
      onSubmit={async (event) => {
        event.preventDefault()
        if (await save(draft)) close()
      }}
    >
      <header className="checks-section-heading">
        <div>
          <h2>Test settings</h2>
          <p>
            Commands run inside the test container. Files on this device are never mounted into it.
          </p>
        </div>
        <button type="button" className={repositoryButton} onClick={close}>
          {closeLabel}
        </button>
      </header>
      <div className="checks-setting-basics">
        <label>
          Dockerfile
          <input
            required
            className="repo-worktree-input"
            value={draft.dockerfile}
            onChange={(e) => setDraft({ ...draft, dockerfile: e.target.value })}
          />
        </label>
        <label>
          Timeout (seconds)
          <input
            type="number"
            min={30}
            max={3600}
            required
            className="repo-worktree-input"
            value={draft.timeoutSeconds}
            onChange={(e) => setDraft({ ...draft, timeoutSeconds: e.target.valueAsNumber })}
          />
        </label>
        <label className="checks-network">
          <input
            type="checkbox"
            checked={draft.allowNetwork}
            onChange={(e) => setDraft({ ...draft, allowNetwork: e.target.checked })}
          />
          Allow network access during checks
          <small>
            Needed for diagnostics that download packages. Image builds also need access to their
            package registries.
          </small>
        </label>
      </div>
      <div className="checks-profile-editor">
        <aside aria-label="Check profiles">
          {draft.profiles.map((p) => (
            <button
              type="button"
              key={p.id}
              aria-pressed={p.id === selected}
              onClick={() => setSelected(p.id)}
            >
              {p.name || 'Untitled check'}
            </button>
          ))}
          <button
            type="button"
            disabled={draft.profiles.length >= 40}
            onClick={() => {
              const p = customProfile()
              setDraft({ ...draft, profiles: [...draft.profiles, p] })
              setSelected(p.id)
            }}
          >
            <Plus size={13} aria-hidden /> Add check
          </button>
        </aside>
        {profile && (
          <div className="checks-profile-fields">
            <div className="checks-field-pair">
              <label>
                Check name
                <input
                  required
                  maxLength={100}
                  className="repo-worktree-input"
                  value={profile.name}
                  onChange={(e) => update({ name: e.target.value })}
                />
              </label>
              <label>
                Type
                <select
                  className="repo-worktree-input"
                  value={profile.kind}
                  onChange={(e) => update({ kind: e.target.value as typeof profile.kind })}
                >
                  <option value="unit">Unit tests</option>
                  <option value="e2e">E2E tests</option>
                  <option value="diagnostic">Diagnostic</option>
                  <option value="custom">Custom check</option>
                </select>
              </label>
            </div>
            <label>
              Container command
              <textarea
                required
                rows={4}
                className="repo-worktree-input checks-command"
                value={profile.command}
                onChange={(e) => update({ command: e.target.value })}
              />
            </label>
            <label>
              Working directory
              <input
                required
                className="repo-worktree-input"
                value={profile.directory}
                onChange={(e) => update({ directory: e.target.value })}
              />
              <small>Relative to /workspace. Use . for the repository root.</small>
            </label>
            <div className="checks-field-pair">
              <label>
                JSON test report
                <input
                  className="repo-worktree-input"
                  value={profile.reportPath}
                  placeholder=".inlark-results/unit.json"
                  onChange={(e) => update({ reportPath: e.target.value })}
                />
              </label>
              <label>
                JSON coverage summary
                <input
                  className="repo-worktree-input"
                  value={profile.coveragePath}
                  placeholder="coverage/coverage-summary.json"
                  onChange={(e) => update({ coveragePath: e.target.value })}
                />
              </label>
            </div>
            <p className="checks-help">
              Report paths are relative to this check’s working directory. Jest, Vitest, Playwright
              JSON and Istanbul coverage-summary reports are supported.
            </p>
            <button
              type="button"
              className={repositoryButton}
              disabled={draft.profiles.length <= 1}
              onClick={() => {
                const profiles = draft.profiles.filter((p) => p.id !== selected)
                setDraft({ ...draft, profiles })
                setSelected(profiles[0]?.id)
              }}
            >
              <Trash2 size={13} aria-hidden />
              Remove check
            </button>
          </div>
        )}
      </div>
      <footer className="checks-settings-footer">
        <span>Settings and run history stay on this device.</span>
        <button
          type="submit"
          className={repositoryButton + ' bg-primary-solid text-white'}
          disabled={busy}
        >
          {busy ? 'Saving…' : 'Save settings'}
        </button>
      </footer>
    </form>
  )
}
