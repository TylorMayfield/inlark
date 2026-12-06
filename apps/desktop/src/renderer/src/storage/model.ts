import type { StorageFolder } from './contracts'

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), units.length - 1)
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: index > 0 ? 1 : 0 }).format(bytes / 1000 ** index)} ${units[index]}`
}

export const storageColors = [
  '#9989ed',
  '#6b9de8',
  '#60b9ad',
  '#d4ae64',
  '#dd8d80',
  '#b47fbd',
  '#7ba6b6',
  '#a9b67a',
  '#ae8b70',
  '#838fd0',
  '#68a58b',
  '#b49cae',
]

function point(radius: number, angle: number) {
  return [200 + radius * Math.cos(angle), 200 + radius * Math.sin(angle)]
}

/** A closed annular sector; SVG arcs need two halves for a complete circle. */
export function ringPath(inner: number, outer: number, start: number, end: number) {
  const sweep = Math.min(end - start, Math.PI * 2 - 0.00001)
  if (sweep <= 0 || inner <= 0 || outer <= inner) return ''
  const finish = start + sweep
  const a = point(outer, start)
  const b = point(outer, finish)
  const c = point(inner, finish)
  const d = point(inner, start)
  const large = sweep > Math.PI ? 1 : 0
  return `M ${a.join(' ')} A ${outer} ${outer} 0 ${large} 1 ${b.join(' ')} L ${c.join(' ')} A ${inner} ${inner} 0 ${large} 0 ${d.join(' ')} Z`
}

export function mapSegments(folder: StorageFolder) {
  let angle = -Math.PI / 2
  const total = folder.entry.bytes
  if (!total) return []
  return folder.segments
    .filter(({ entry }) => entry.bytes > 0)
    .map(({ entry, children }, index) => {
      const start = angle
      angle += Math.min(entry.bytes / total, 1) * Math.PI * 2
      let childAngle = start
      const descendants = children
        .filter((child) => child.bytes > 0)
        .map((child) => {
          const childStart = childAngle
          childAngle = Math.min(angle, childAngle + (child.bytes / total) * Math.PI * 2)
          return { entry: child, start: childStart, end: childAngle }
        })
      return {
        entry,
        start,
        end: angle,
        color: storageColors[index % storageColors.length],
        children: descendants,
      }
    })
}
