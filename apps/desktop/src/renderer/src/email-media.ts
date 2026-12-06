/** Freeze only height-dependent features; width and preference queries stay responsive. */
export function stableEmailMedia(condition: string, matches: (feature: string) => boolean): string {
  let result = ''
  for (let i = 0; i < condition.length; i++) {
    if (condition[i] !== '(') {
      result += condition[i]
      continue
    }
    const start = i
    let depth = 1
    while (++i < condition.length && depth) {
      if (condition[i] === '(') depth++
      else if (condition[i] === ')') depth--
    }
    if (depth) return condition
    const inner = condition.slice(start + 1, i - 1)
    const feature = condition.slice(start, i)
    // Parenthesized boolean groups need their individual features rewritten.
    if (/\b(?:height|aspect-ratio|orientation)\b/i.test(inner) && !/^\s*(?:\(|not\b)/i.test(inner))
      result += matches(feature) ? '(min-width:0px)' : '(inlark-never)'
    else result += '(' + stableEmailMedia(inner, matches) + ')'
    i--
  }
  return result
}

/** Express ratio/orientation against frame width and a fixed reading viewport height. */
export function emailMediaWidthQuery(feature: string, height: number): string | null {
  const orientation = feature.match(/^\(\s*orientation\s*:\s*(portrait|landscape)\s*\)$/i)
  if (orientation)
    return `(width ${orientation[1].toLowerCase() === 'portrait' ? '<=' : '>'} ${height}px)`
  if (!/\baspect-ratio\b/i.test(feature)) return null
  return feature
    .replace(/\baspect-ratio\b/gi, 'width')
    .replace(/\d*\.?\d+(?:\s*\/\s*\d*\.?\d+)?/g, (ratio) => {
      const [numerator, denominator = '1'] = ratio.split('/')
      return `${(height * Number(numerator)) / Number(denominator)}px`
    })
}
