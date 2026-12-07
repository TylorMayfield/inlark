import { describe, expect, it } from 'vitest'
import type { CheckRun } from '@inlark/core'
import { maestroProgress } from '../apps/desktop/src/renderer/src/repositories/testing/maestro-progress'

const run = (
  phase: NonNullable<CheckRun['maestro']>['phase'],
  state: CheckRun['state'] = 'building',
) =>
  ({
    state,
    maestro: { phase, platform: 'android' },
  }) as CheckRun

describe('automatic Android test preparation', () => {
  it('shows building, installing, and testing as one run without inventing passing tests', () => {
    expect(maestroProgress(run('building'))?.steps.map((step) => step.state)).toEqual([
      'active',
      'pending',
      'pending',
    ])
    expect(maestroProgress(run('installing'))?.steps.map((step) => step.state)).toEqual([
      'done',
      'active',
      'pending',
    ])
    expect(maestroProgress(run('testing', 'running'))?.steps.map((step) => step.state)).toEqual([
      'done',
      'done',
      'active',
    ])
    expect(maestroProgress(run('building', 'failed'))?.label).toBe('Build failed')
    expect(maestroProgress(run('installing', 'failed'))?.steps.map((step) => step.state)).toEqual([
      'done',
      'failed',
      'pending',
    ])
    expect(maestroProgress(run('installing', 'cancelling'))?.label).toBe('Stopping…')
    expect(maestroProgress(run('building', 'cancelled'))?.steps.map((step) => step.state)).toEqual([
      'stopped',
      'pending',
      'pending',
    ])
    expect(
      maestroProgress(run('testing', 'passed'))?.steps.every((step) => step.state === 'done'),
    ).toBe(true)
  })
})
