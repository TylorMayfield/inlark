import { Select } from '@inlark/ui'
import { stringPreference, useRepositoryPreference } from '../repositories/useRepositoryPreference'
import {
  availableScreenFilters,
  filterScreens,
  screenDevice,
  screenDeviceLabels,
  screenOrientation,
  screenOrientationLabels,
} from '../repositories/testing/screen-filters'
import type { QaEntry } from '../repositories/testing/qa-hub-model'

export function QaScreens({
  accountId,
  entries,
  query,
  appName,
  select,
}: {
  accountId: string
  entries: QaEntry[]
  query: string
  appName: (id: string) => string
  select: (entry: QaEntry) => void
}) {
  const [device, setDevice] = useRepositoryPreference(
    accountId,
    'qa-screen-device',
    'all',
    stringPreference,
  )
  const [orientation, setOrientation] = useRepositoryPreference(
    accountId,
    'qa-screen-orientation',
    'all',
    stringPreference,
  )
  const [theme, setTheme] = useRepositoryPreference(
    accountId,
    'qa-screen-theme',
    'all',
    stringPreference,
  )
  const captures = entries.filter(
    (entry): entry is Extract<QaEntry, { kind: 'screen' }> => entry.kind === 'screen',
  )
  const screens = captures.map((entry) => entry.value)
  const available = availableScreenFilters(screens, device)
  const visible = captures.filter(
    (entry) => filterScreens([entry.value], { device, orientation, theme, query }).length,
  )
  return (
    <>
      <div className="qa-hub-screen-filters">
        <Select
          aria-label="Capture device"
          value={device}
          options={[
            { value: 'all', label: 'All devices' },
            ...available.devices.map((value) => ({ value, label: screenDeviceLabels[value] })),
          ]}
          onValueChange={(value) => {
            setDevice(value)
            setOrientation('all')
          }}
        />
        <Select
          aria-label="Capture orientation"
          value={orientation}
          options={[
            { value: 'all', label: 'All orientations' },
            ...available.orientations.map((value) => ({
              value,
              label: screenOrientationLabels[value],
            })),
          ]}
          onValueChange={setOrientation}
        />
        <Select
          aria-label="Capture theme"
          value={theme}
          options={[
            { value: 'all', label: 'All themes' },
            ...new Set(screens.map((screen) => screen.theme)),
          ].map((item) => (typeof item === 'string' ? { value: item, label: item } : item))}
          onValueChange={setTheme}
        />
        {(device !== 'all' || orientation !== 'all' || theme !== 'all') && (
          <button
            type="button"
            onClick={() => {
              setDevice('all')
              setOrientation('all')
              setTheme('all')
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      {visible.length ? (
        <table className="qa-hub-table">
          <thead>
            <tr>
              <th>Capture</th>
              <th>App</th>
              <th>Device</th>
              <th>Orientation</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((entry) => (
              <tr key={entry.key}>
                <td>
                  <button type="button" className="qa-hub-row-title" onClick={() => select(entry)}>
                    <span>{entry.title}</span>
                    <small>
                      {entry.value.theme} · {entry.value.width} × {entry.value.height}
                    </small>
                  </button>
                </td>
                <td>{appName(entry.appId)}</td>
                <td>{screenDeviceLabels[screenDevice(entry.value)]}</td>
                <td>{screenOrientationLabels[screenOrientation(entry.value)]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="qa-hub-help">No captures match these filters.</p>
      )}
    </>
  )
}
