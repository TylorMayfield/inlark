import { describe, expect, it, vi } from 'vitest'
import type { RevenueOverview } from '../apps/desktop/src/renderer/src/revenuecat/contracts'
import {
  consolidatedMetrics,
  loadRevenuePortfolio,
  portfolioMetrics,
} from '../apps/desktop/src/renderer/src/revenuecat/portfolio'

function overview(multiplier = 1): RevenueOverview {
  return {
    currency: 'USD',
    metrics: portfolioMetrics.map((definition, index) => ({
      ...definition,
      value: (index + 1) * multiplier,
    })),
  }
}
const projects = [
  { id: 'one', name: 'One' },
  { id: 'two', name: 'Two' },
]

describe('RevenueCat portfolio', () => {
  it('sums matching additive metrics and retains the per-project breakdown', async () => {
    const rows = await loadRevenuePortfolio(projects, async (id) => overview(id === 'one' ? 1 : 2))
    const totals = consolidatedMetrics(rows)
    expect(totals.find((metric) => metric.definition.id === 'mrr')).toMatchObject({
      value: 3,
      reporting: 2,
      total: 2,
    })
    expect(totals.find((metric) => metric.definition.id === 'revenue')).toMatchObject({
      value: 6,
      reporting: 2,
      total: 2,
    })
    expect(totals.find((metric) => metric.definition.id === 'active_subscriptions')?.value).toBe(9)
    expect(rows.map((row) => row.project.id)).toEqual(['one', 'two'])
    expect(rows[1].overview?.metrics[0].value).toBe(2)
  })

  it('distinguishes real zero values, missing metrics, and failed projects', async () => {
    const rows = await loadRevenuePortfolio(projects, async (id) => {
      if (id === 'two') throw new Error('Permission denied')
      return overview(0)
    })
    expect(rows[1].error).toBe('Permission denied')
    expect(consolidatedMetrics(rows)[0]).toMatchObject({ value: 0, reporting: 1, total: 2 })
    rows[0].overview!.metrics = []
    expect(consolidatedMetrics(rows)[0]).toMatchObject({ value: null, reporting: 0, total: 2 })
  })

  it('rejects a different currency instead of combining incomparable money', async () => {
    const rows = await loadRevenuePortfolio(projects, async (id) => ({
      ...overview(),
      currency: id === 'one' ? 'USD' : 'EUR',
    }))
    expect(rows[1].overview).toBeUndefined()
    expect(rows[1].error).toContain('different currency')
    expect(consolidatedMetrics(rows)[0]).toMatchObject({ value: 1, reporting: 1, total: 2 })
  })

  it('excludes non-additive metrics and incompatible units, periods, or values', () => {
    const data = overview()
    data.metrics[0].unit = '%'
    data.metrics[1].period = 'P7D'
    data.metrics[2].value = NaN
    data.metrics.push({
      id: 'churn',
      name: 'Churn',
      value: 0.2,
      unit: '%',
      period: 'P28D',
      description: '',
    })
    const totals = consolidatedMetrics([{ project: projects[0], overview: data }])
    expect(totals.slice(0, 3).every((metric) => metric.value === null)).toBe(true)
    expect(totals.some((metric) => metric.definition.id === 'churn')).toBe(false)
  })

  it('shows all-failed results without reporting a false zero total', async () => {
    const rows = await loadRevenuePortfolio(projects, async () => {
      throw 'Offline'
    })
    expect(rows.every((row) => row.error === 'Offline')).toBe(true)
    expect(
      consolidatedMetrics(rows).every((metric) => metric.value === null && metric.reporting === 0),
    ).toBe(true)
  })

  it('loads each project once even when input project IDs overlap', async () => {
    const load = vi.fn(async () => overview())
    const rows = await loadRevenuePortfolio([projects[0], projects[0]], load)
    expect(load).toHaveBeenCalledTimes(1)
    expect(consolidatedMetrics(rows)[0].value).toBe(1)
  })

  it('limits in-flight requests and stops scheduling after cancellation', async () => {
    const controller = new AbortController()
    const waiting: (() => void)[] = []
    let active = 0
    let peak = 0
    const load = vi.fn(async () => {
      active++
      peak = Math.max(peak, active)
      await new Promise<void>((resolve) => waiting.push(resolve))
      active--
      return overview()
    })
    const many = Array.from({ length: 6 }, (_, i) => ({ id: String(i), name: String(i) }))
    const result = loadRevenuePortfolio(many, load, controller.signal)
    expect(load).toHaveBeenCalledTimes(3)
    controller.abort()
    waiting.splice(0).forEach((release) => release())
    await expect(result).rejects.toThrow('cancelled')
    expect(load).toHaveBeenCalledTimes(3)
    expect(peak).toBe(3)
  })
})
