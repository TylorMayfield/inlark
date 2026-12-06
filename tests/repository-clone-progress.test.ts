import { createElement } from '../apps/desktop/node_modules/react'
import { renderToStaticMarkup } from '../apps/desktop/node_modules/react-dom/server'
import { describe, expect, it } from 'vitest'
import { RepositoryCloneProgress } from '../apps/desktop/src/renderer/src/repositories/RepositoryCloneProgress'

describe('repository clone progress', () => {
  it('shows an indeterminate bar while connecting, with no invented percentage', () => {
    const html = renderToStaticMarkup(
      createElement(RepositoryCloneProgress, { name: 'repo', progress: null }),
    )
    expect(html).toContain('Connecting to GitHub')
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('is-indeterminate')
    expect(html).not.toContain('aria-valuenow')
  })

  it('shows real counters, transfer size and accessible progress for the active stage', () => {
    const html = renderToStaticMarkup(
      createElement(RepositoryCloneProgress, {
        name: 'repo',
        progress: { stage: 'receiving', completed: 64, total: 100, receivedBytes: 1572864 },
      }),
    )
    expect(html).toContain('Downloading objects')
    expect(html).toContain('aria-valuenow="64"')
    expect(html).toContain('64 of 100 objects · 1.5 MB received')
    expect(html).toContain('width:64%')
  })

  it('labels checkout separately and returns to indeterminate progress when finalizing', () => {
    const checkout = renderToStaticMarkup(
      createElement(RepositoryCloneProgress, {
        name: 'repo',
        progress: { stage: 'checkout', completed: 5, total: 10, receivedBytes: 0 },
      }),
    )
    expect(checkout).toContain('Writing files to disk')
    expect(checkout).toContain('5 of 10 files')
    expect(checkout).toContain('aria-valuenow="50"')
    const finalizing = renderToStaticMarkup(
      createElement(RepositoryCloneProgress, {
        name: 'repo',
        progress: { stage: 'finalizing', completed: 0, total: 0, receivedBytes: 0 },
      }),
    )
    expect(finalizing).toContain('Finishing setup')
    expect(finalizing).not.toContain('aria-valuenow')
  })
})
