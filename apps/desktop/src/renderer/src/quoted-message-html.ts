import { sanitizeSignature } from './signature-format'

/** Quoted mail cannot refer to MIME parts that aren't attached to the outgoing draft. */
export function sanitizeQuotedHtml(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = sanitizeSignature(html)
  for (const image of template.content.querySelectorAll('img')) {
    if (/^cid:/i.test(image.getAttribute('src') || '')) {
      image.replaceWith(document.createTextNode(image.alt || ''))
    }
  }
  for (const element of template.content.querySelectorAll<HTMLElement>('[background], [style]')) {
    if (/^cid:/i.test(element.getAttribute('background') || ''))
      element.removeAttribute('background')
    if (/url\(\s*['"]?cid:/i.test(element.style.cssText)) {
      for (const property of Array.from(element.style)) {
        if (/url\(\s*['"]?cid:/i.test(element.style.getPropertyValue(property)))
          element.style.removeProperty(property)
      }
    }
  }
  return template.innerHTML
}
