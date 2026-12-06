import DOMPurify from 'dompurify'
import { emailFrameSizingStyles } from './email-frame-sizing'

const maxSource = 1024 * 1024
const maxInlineImage = 300_000
const rasterData = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z\d+/]+={0,2}$/i
const http = /^https?:\/\//i

export function mailLink(value: string): string | null {
  if (value.length > 8192 || !http.test(value) || /[\u0000-\u0020\u007f\\]/.test(value)) return null
  try {
    const url = new URL(value)
    if (!url.hostname || url.username || url.password) return null
    return url.href
  } catch {
    return null
  }
}

const cssProperties = new Set(
  (
    'background background-color border border-bottom border-bottom-color border-bottom-style ' +
    'border-bottom-width border-collapse border-color border-left border-left-color border-left-style ' +
    'border-left-width border-radius border-top-left-radius border-top-right-radius ' +
    'border-bottom-left-radius border-bottom-right-radius border-right border-right-color ' +
    'border-right-style border-right-width border-spacing border-style border-top border-top-color ' +
    'border-top-style border-top-width border-width box-sizing color display flex flex-basis ' +
    'flex-direction flex-grow flex-shrink flex-wrap font font-family font-size font-style ' +
    'font-weight gap height justify-content align-items letter-spacing line-height list-style-type ' +
    'margin margin-bottom margin-left margin-right margin-top max-height max-width min-height ' +
    'min-width opacity padding padding-bottom padding-left padding-right padding-top table-layout ' +
    'text-align text-decoration text-decoration-color text-decoration-line text-indent ' +
    'text-transform vertical-align visibility white-space width word-break overflow-wrap'
  ).split(' '),
)

function safeDeclarations(style: CSSStyleDeclaration): string {
  const safe: string[] = []
  for (const name of Array.from(style)) {
    if (!cssProperties.has(name)) continue
    const value = style.getPropertyValue(name)
    // No resource-loading functions, escapes, custom variables or syntax that can leave a rule.
    if (
      !value ||
      /[\\<>{}@]|(?:url|image(?:-set)?|cross-fade|element|paint|expression|var|attr)\s*\(/i.test(
        value,
      )
    )
      continue
    safe.push(
      name + ':' + value + (style.getPropertyPriority(name) === 'important' ? '!important' : ''),
    )
  }
  return safe.join(';')
}

function safeStyles(css: string): string {
  if (css.length > 100_000 || typeof CSSStyleSheet === 'undefined') return ''
  try {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    let budget = 300
    const rules = (list: CSSRuleList, allowMedia: boolean): string => {
      const result: string[] = []
      for (const rule of Array.from(list)) {
        if (--budget < 0) break
        if (rule.type === CSSRule.STYLE_RULE) {
          const r = rule as CSSStyleRule
          if (!r.selectorText || /[<{}@]/.test(r.selectorText)) continue
          const declarations = safeDeclarations(r.style)
          if (declarations) result.push(r.selectorText + '{' + declarations + '}')
        } else if (allowMedia && rule.type === CSSRule.MEDIA_RULE) {
          const r = rule as CSSMediaRule
          if (!r.conditionText || /[<{}@]/.test(r.conditionText)) continue
          const inner = rules(r.cssRules, false)
          if (inner) result.push('@media ' + r.conditionText + '{' + inner + '}')
        }
      }
      return result.join('\n')
    }
    return rules(sheet.cssRules, true)
  } catch {
    // An older webview without constructable stylesheets can still show inline styling.
    return ''
  }
}

const tags = (
  'a abbr address b blockquote br caption center cite code col colgroup dd del div dl dt em font h1 ' +
  'h2 h3 h4 h5 h6 hr i img li ol p pre q s small span strike strong sub sup table tbody td tfoot th thead tr u ul'
).split(' ')
const attrs = (
  'align alt bgcolor border cellpadding cellspacing class color colspan dir face height href lang ' +
  'nowrap role rowspan size span src style title valign width'
).split(' ')

export type SafeMail = { source: string; links: string[]; remoteImages: boolean }

/** Never mounts the raw email. The cleaned document is then isolated by a sandbox and CSP. */
export function prepareNativeMailHtml(
  raw: string,
  dark: boolean,
  allowRemoteImages = false,
): SafeMail | null {
  if (!raw.trim() || raw.length > maxSource) return null
  const inert = document.createElement('template')
  inert.innerHTML = raw
  const senderCss = safeStyles(
    Array.from(inert.content.querySelectorAll('style'), (el) => el.textContent || '').join('\n'),
  )
  const cleanedDocument = DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: [...tags, 'html', 'head', 'body'],
    ALLOWED_ATTR: attrs,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    FORBID_CONTENTS: [
      'script',
      'style',
      'iframe',
      'object',
      'embed',
      'form',
      'svg',
      'math',
      'template',
      'noscript',
    ],
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
  })
  if (!(cleanedDocument instanceof Element)) return null
  const clean = cleanedDocument.querySelector<HTMLElement>('body')
  if (!clean) return null
  const links: string[] = []
  let remoteImages = false
  let ownColor = false
  for (const el of [clean, ...clean.querySelectorAll<HTMLElement>('*')]) {
    const style = safeDeclarations(el.style)
    if (style) el.setAttribute('style', style)
    else el.removeAttribute('style')
    if (el.hasAttribute('bgcolor') || el.style.backgroundColor) ownColor = true
    if (el.tagName === 'A') {
      const link = mailLink(el.getAttribute('href') ?? '')
      el.removeAttribute('href')
      el.removeAttribute('title')
      if (link) {
        el.setAttribute('href', '#mail-link-' + links.length)
        el.dataset.mailLink = String(links.length)
        el.title = new URL(link).hostname
        links.push(link)
      }
    }
    if (el.tagName === 'IMG') {
      const image = el as HTMLImageElement
      const src = image.getAttribute('src') ?? ''
      if (src.length <= maxInlineImage && rasterData.test(src)) continue
      if (http.test(src) || src.startsWith('//')) {
        remoteImages = true
        const url = mailLink(src.startsWith('//') ? 'https:' + src : src)
        if (allowRemoteImages && url) {
          image.setAttribute('src', url)
          image.setAttribute('referrerpolicy', 'no-referrer')
          continue
        }
      }
      if (image.alt.trim()) {
        const placeholder = document.createElement('span')
        placeholder.className = 'inlark-image-placeholder'
        placeholder.textContent = image.alt
        image.replaceWith(placeholder)
      } else image.remove()
    }
  }
  if (!clean.textContent?.trim() && !clean.querySelector('img')) {
    if (!remoteImages) return null
    clean.textContent = 'This email contains only blocked remote images.'
  }
  // Designed newsletters get a neutral paper background so hard-coded sender colors stay readable.
  const paper = !dark || ownColor || !!senderCss
  const base =
    'html{color-scheme:' +
    (paper ? 'light' : 'dark') +
    ';background:' +
    (paper ? '#fff;color:#17212d' : '#1d1e21;color:#e6e8ee') +
    '}body{font:14px/1.48 system-ui,sans-serif;margin:0;padding:12px 14px;overflow-wrap:anywhere}' +
    ':where(a[href]){color:inherit;text-decoration:underline;cursor:pointer}' +
    '.inlark-image-placeholder{display:inline-block;font:12px/1.4 system-ui,sans-serif;opacity:.72;padding:6px}' +
    'pre{white-space:pre-wrap}'
  const constraints =
    'img{max-width:100%!important;height:auto}table{max-width:100%!important}body{min-width:0!important}'
  const csp =
    "default-src 'none'; img-src data:" +
    (allowRemoteImages ? ' https: http:' : '') +
    "; style-src 'unsafe-inline'; script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'"
  return {
    source:
      '<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">' +
      '<meta http-equiv="Content-Security-Policy" content="' +
      csp +
      '">' +
      '<style>' +
      base +
      '\n' +
      senderCss +
      '\n' +
      constraints +
      emailFrameSizingStyles +
      '</style></head>' +
      clean.outerHTML +
      '</html>',
    links,
    remoteImages,
  }
}
