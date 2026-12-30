import { Fragment, type ReactNode } from 'react'
import type { JiraNode } from './contracts'

const maxDepth = 40
const string = (value: unknown) => (typeof value === 'string' ? value : '')

/** Jira draws these links as cards. A ticket is known by its key, anything else by its address. */
const cardLabel = (url: string) =>
  /^https:\/\/[^/]+\.atlassian\.net\/browse\/([A-Z][A-Z0-9_]+-\d+)\/?$/.exec(url)?.[1] ??
  url.replace(/^https?:\/\//i, '')

/**
 * Shows text written in Jira. Every node becomes a React element, so nothing in a ticket can
 * bring its own markup, styles or remote content.
 */
export function JiraDocument({
  body,
  open,
  media,
}: {
  body: JiraNode | null
  open: (url: string) => void
  /** Draws an attached picture or file. `width` is what the author resized it to. */
  media: (attrs: Record<string, unknown>, place: { inline: boolean; width?: unknown }) => ReactNode
}) {
  const link = (href: string, children: ReactNode) =>
    /^https?:\/\//i.test(href) ? (
      <a
        href={href}
        title={href}
        onClick={(event) => {
          event.preventDefault()
          open(href)
        }}
      >
        {children}
      </a>
    ) : (
      children
    )

  function text(node: JiraNode): ReactNode {
    let result: ReactNode = node.text
    for (const mark of node.marks ?? []) {
      if (mark.type === 'strong') result = <strong>{result}</strong>
      else if (mark.type === 'em') result = <em>{result}</em>
      else if (mark.type === 'code') result = <code>{result}</code>
      else if (mark.type === 'strike') result = <s>{result}</s>
      else if (mark.type === 'underline') result = <u>{result}</u>
      else if (mark.type === 'subsup')
        result = mark.attrs?.type === 'sub' ? <sub>{result}</sub> : <sup>{result}</sup>
      else if (mark.type === 'link') result = link(string(mark.attrs?.href), result)
    }
    return result
  }

  function render(node: JiraNode, depth: number, width?: unknown): ReactNode {
    if (depth > maxDepth) return null
    const attrs = node.attrs ?? {}
    const children = () =>
      node.content?.map((child, index) => (
        <Fragment key={index}>{render(child, depth + 1, width)}</Fragment>
      ))
    switch (node.type) {
      case 'text':
        return text(node)
      case 'hardBreak':
        return <br />
      case 'paragraph':
        return <p>{children()}</p>
      case 'heading':
        return <h4 data-level={Number(attrs.level) || 3}>{children()}</h4>
      case 'bulletList':
        return <ul>{children()}</ul>
      case 'orderedList':
        return <ol start={Number(attrs.order) || 1}>{children()}</ol>
      case 'listItem':
        return <li>{children()}</li>
      case 'taskList':
      case 'decisionList':
        return <div className="jira-tasks">{children()}</div>
      case 'taskItem':
      case 'decisionItem': {
        const done = attrs.state === 'DONE'
        return (
          <p className="jira-task">
            <input type="checkbox" checked={done} readOnly disabled aria-label="Done" />
            <span>{children()}</span>
          </p>
        )
      }
      case 'codeBlock':
        return (
          <pre>
            <code>{children()}</code>
          </pre>
        )
      case 'blockquote':
        return <blockquote>{children()}</blockquote>
      case 'panel':
        return (
          <div className="jira-panel" data-tone={string(attrs.panelType)}>
            {children()}
          </div>
        )
      case 'rule':
        return <hr />
      case 'expand':
      case 'nestedExpand':
        return (
          <details>
            <summary>{string(attrs.title) || 'Details'}</summary>
            {children()}
          </details>
        )
      case 'table':
        return (
          <div className="jira-table">
            <table>
              <tbody>{children()}</tbody>
            </table>
          </div>
        )
      case 'tableRow':
        return <tr>{children()}</tr>
      case 'tableHeader':
        return <th>{children()}</th>
      case 'tableCell':
        return <td>{children()}</td>
      case 'mention':
        return <span className="jira-mention">{string(attrs.text) || '@someone'}</span>
      case 'emoji':
        return string(attrs.text) || string(attrs.shortName)
      case 'date': {
        const date = new Date(Number(attrs.timestamp))
        return Number.isFinite(date.valueOf())
          ? date.toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
              timeZone: 'UTC',
            })
          : null
      }
      case 'status':
        return <span className="jira-lozenge">{string(attrs.text)}</span>
      case 'inlineCard':
        return link(string(attrs.url), cardLabel(string(attrs.url)))
      case 'blockCard':
      case 'embedCard':
        return <p>{link(string(attrs.url), cardLabel(string(attrs.url)))}</p>
      case 'mediaSingle':
        width = attrs.widthType === 'pixel' ? attrs.width : undefined
        return <figure className="jira-figure">{children()}</figure>
      case 'mediaGroup':
        return <div className="jira-media-group">{children()}</div>
      case 'caption':
        return <figcaption>{children()}</figcaption>
      case 'media':
        // A picture hosted elsewhere would tell that server it was seen, so it stays a link.
        if (attrs.type === 'external')
          return link(string(attrs.url), string(attrs.alt) || string(attrs.url))
        return media(attrs, { inline: false, width })
      case 'mediaInline':
        return media(attrs, { inline: true })
      default:
        return children()
    }
  }
  return <div className="jira-document">{body && render(body, 0)}</div>
}

export function hasContent(node: JiraNode | null): boolean {
  if (!node) return false
  if (node.type === 'text') return !!node.text?.trim()
  return node.content?.length
    ? node.content.some(hasContent)
    : !!node.attrs && node.type !== 'paragraph' && node.type !== 'heading'
}
