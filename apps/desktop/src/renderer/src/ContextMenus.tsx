import { useCallback, useEffect, type ReactNode } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { invoke } from './event-log/invoke'
import { ContextMenuProvider, useContextMenu, type ContextMenuEntry } from '@inlark/ui'
import {
  Copy,
  ExternalLink,
  X as Scissors,
  FileText as Clipboard,
  Undo2,
  List as TextSelect,
} from '@inlark/ui/icons'
import { contextWebLink } from './context-menu-actions'
import { linkActions } from './link-actions'

export async function copyContextText(text: string) {
  await navigator.clipboard.writeText(text)
}

export function openContextLink(url: string) {
  const safe = contextWebLink(url)
  if (!safe) return Promise.reject(new Error('Unsupported link'))
  // The browser sample's API carries its sample mail, so the desktop app never loads it.
  return isTauri()
    ? invoke('open_mail_link', { url: safe })
    : import('./api').then(({ api }) => api.openExternal(safe))
}

function textField(element: Element) {
  const field = element.closest('input, textarea') as HTMLInputElement | HTMLTextAreaElement | null
  // Non-text controls have no selection and keep their platform behavior.
  return field &&
    (field.tagName === 'TEXTAREA' ||
      ['text', 'search', 'email', 'url', 'tel', 'password', ''].includes(field.type))
    ? field
    : null
}

type DocumentOptions = {
  frame?: HTMLIFrameElement
  link?: (element: Element) => string | null | undefined
}

/** Frames cannot bubble DOM events to the app. Route only trusted parent-owned actions. */
export function useDocumentContextMenu() {
  const controller = useContextMenu()
  return useCallback(
    (event: MouseEvent, doc: Document, options: DocumentOptions = {}) => {
      if (!controller || event.defaultPrevented) return
      const target = event.target as Element | null
      if (!target?.closest || target.closest('[data-context-menu-popup]')) return
      const field = textField(target)
      const editable = target.closest<HTMLElement>(
        '[contenteditable]:not([contenteditable="false"])',
      )
      const selection = doc.getSelection()
      let range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
      if (editable && (!range || !editable.contains(range.commonAncestorContainer))) {
        range = doc.createRange()
        range.selectNodeContents(editable)
        range.collapse(false)
      }
      const selected =
        field && field.type !== 'password'
          ? field.selectionStart === null
            ? (selection?.toString() ?? '')
            : field.value.slice(field.selectionStart, field.selectionEnd ?? field.selectionStart)
          : field?.type === 'password'
            ? ''
            : editable
              ? (range?.toString() ?? '')
              : (selection?.toString() ?? '')
      const items: ContextMenuEntry[] = []
      const restore = () => {
        if (field?.isConnected) field.focus({ preventScroll: true })
        else if (range?.commonAncestorContainer.isConnected) {
          editable?.focus({ preventScroll: true })
          selection?.removeAllRanges()
          selection?.addRange(range)
        }
      }
      if (field || editable) {
        if (field?.disabled) return
        const start = field?.selectionStart
        const end = field?.selectionEnd
        const value = field?.value
        const markup = editable?.innerHTML
        const readOnly = field?.readOnly ?? false
        const restoreEditing = () => {
          restore()
          if (field && typeof start === 'number' && typeof end === 'number')
            field.setSelectionRange(start, end)
        }
        const command = (name: string) => {
          restoreEditing()
          doc.execCommand(name)
        }
        const replace = (text: string) => {
          if (field && (!field.isConnected || field.value !== value))
            throw new Error('The field changed')
          if (
            editable &&
            (!editable.isConnected ||
              editable.innerHTML !== markup ||
              !range?.commonAncestorContainer.isConnected)
          )
            throw new Error('The editor changed')
          restoreEditing()
          if (doc.execCommand('insertText', false, text)) return
          if (!field || typeof start !== 'number' || typeof end !== 'number')
            throw new Error('Editing unavailable')
          const next = field.value.slice(0, start) + text + field.value.slice(end)
          const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set
          if (!setter) throw new Error('Editing unavailable')
          setter.call(field, next)
          field.setSelectionRange(start + text.length, start + text.length)
          field.dispatchEvent(new Event('input', { bubbles: true }))
        }
        if (!readOnly)
          items.push(
            {
              label: 'Undo',
              icon: <Undo2 size={14} />,
              onSelect: () => command('undo'),
              disabled: !doc.queryCommandEnabled('undo'),
            },
            {
              label: 'Redo',
              icon: <Undo2 size={14} className="-scale-x-100" />,
              onSelect: () => command('redo'),
              disabled: !doc.queryCommandEnabled('redo'),
            },
            { separator: true },
            {
              label: 'Cut',
              icon: <Scissors size={14} />,
              disabled: !selected,
              onSelect: async () => {
                await copyContextText(selected)
                replace('')
              },
            },
          )
        items.push({
          label: 'Copy',
          icon: <Copy size={14} />,
          disabled: !selected,
          onSelect: () => copyContextText(selected),
        })
        if (!readOnly)
          items.push({
            label: 'Paste',
            icon: <Clipboard size={14} />,
            onSelect: async () => replace(await navigator.clipboard.readText()),
          })
        items.push(
          { separator: true },
          {
            label: 'Select all',
            icon: <TextSelect size={14} />,
            onSelect: () => {
              restore()
              if (field) field.select()
              else if (editable) {
                const all = doc.createRange()
                all.selectNodeContents(editable)
                selection?.removeAllRanges()
                selection?.addRange(all)
              }
            },
          },
        )
      } else {
        const link = target.closest('a')
        const href = contextWebLink(options.link?.(target) ?? link?.getAttribute('href'))
        if (href)
          items.push(
            {
              label: 'Open link in browser',
              icon: <ExternalLink size={14} />,
              onSelect: () => openContextLink(href),
            },
            {
              label: 'Copy link address',
              icon: <Copy size={14} />,
              onSelect: () => copyContextText(href),
            },
            ...linkActions(href),
          )
        const mailto = link?.getAttribute('href')
        if (!href && mailto?.toLowerCase().startsWith('mailto:')) {
          const address = mailto.slice(7).split('?')[0]
          items.push({
            label: 'Copy email address',
            icon: <Copy size={14} />,
            onSelect: () => copyContextText(address),
          })
        }
        if (selected) {
          if (items.length) items.push({ separator: true })
          items.push({
            label: 'Copy',
            icon: <Copy size={14} />,
            onSelect: () => copyContextText(selected),
          })
        }
        if (options.frame && !items.length) {
          const rect = options.frame.getBoundingClientRect()
          const forwarded = new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: rect.left + event.clientX,
            clientY: rect.top + event.clientY,
          })
          options.frame.dispatchEvent(forwarded)
          if (forwarded.defaultPrevented) {
            event.preventDefault()
            event.stopPropagation()
            return
          }
        }
        if (options.frame)
          items.push({
            label: 'Select all',
            icon: <TextSelect size={14} />,
            onSelect: () => {
              const all = doc.createRange()
              all.selectNodeContents(doc.body)
              selection?.removeAllRanges()
              selection?.addRange(all)
            },
          })
      }
      if (!items.length) return
      event.preventDefault()
      event.stopPropagation()
      const rect = options.frame?.getBoundingClientRect()
      const keyboard = !event.clientX && !event.clientY
      const bounds = target.getBoundingClientRect()
      controller.show({
        x: (rect?.left ?? 0) + (keyboard ? bounds.left + 12 : event.clientX),
        y: (rect?.top ?? 0) + (keyboard ? bounds.top + 12 : event.clientY),
        items,
        label: field || editable ? 'Editing actions' : 'Text and link actions',
        origin:
          options.frame ??
          field ??
          editable ??
          target.closest<HTMLElement>('button, [tabindex], a') ??
          null,
      })
    },
    [controller],
  )
}

function StandardMenus() {
  const show = useDocumentContextMenu()
  useEffect(() => {
    const listener = (event: MouseEvent) => show(event, document)
    const keyboard = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu')
      )
        return
      const target = event.target as HTMLElement | null
      const mouse = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      target?.dispatchEvent(mouse)
      if (mouse.defaultPrevented) event.preventDefault()
    }
    document.addEventListener('contextmenu', listener)
    document.addEventListener('keydown', keyboard)
    return () => {
      document.removeEventListener('contextmenu', listener)
      document.removeEventListener('keydown', keyboard)
    }
  }, [show])
  return null
}

export function AppContextMenus({ children }: { children: ReactNode }) {
  return (
    <ContextMenuProvider>
      <StandardMenus />
      {children}
    </ContextMenuProvider>
  )
}
