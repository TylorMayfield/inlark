import { createElement } from '../apps/desktop/node_modules/react'
import { renderToStaticMarkup } from '../apps/desktop/node_modules/react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CheckRun } from '@inlark/core'
import { RunResults } from '../apps/desktop/src/renderer/src/repositories/testing/RunResults'

const run: CheckRun = {
  id: 'failed',
  repositoryId: 'repo',
  profile: {
    id: 'react-doctor',
    name: 'React Doctor',
    kind: 'diagnostic',
    command: 'npx react-doctor',
    directory: '.',
    reportPath: '',
    coveragePath: '',
  },
  branch: 'main',
  commit: '1157d07',
  state: 'failed',
  startedAt: 1,
  finishedAt: 2,
  exitCode: null,
  log: '',
  message: 'A repository file is larger than the 32 MB test snapshot limit.',
  tests: [],
  coverage: null,
}
afterEach(() => vi.unstubAllGlobals())
describe('check preparation failures', () => {
  it.each(['results', 'output', 'coverage'])('keeps the failure reason visible on %s', (tab) => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (key.endsWith(':result-tab') ? JSON.stringify(tab) : null),
    })
    const html = renderToStaticMarkup(
      createElement(RunResults, { run, runs: [run], features: [], prepareTask: vi.fn() }),
    )
    expect(html).toContain('role="alert">' + run.message)
    expect(html.indexOf(run.message!)).toBeLessThan(
      html.indexOf(
        tab === 'output'
          ? 'Container output'
          : tab === 'coverage'
            ? 'checks-coverage'
            : 'Check could not start',
      ),
    )
    if (tab === 'results') expect(html).not.toContain('Diagnostic finished')
  })
})
