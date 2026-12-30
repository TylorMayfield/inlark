import { Select } from '@inlark/ui'
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react'
import type { JiraAccount } from '../jira/contracts'
import type { ZephyrFolder, ZephyrPicture } from './contracts'
import { parsed } from './forms'
import { places } from './library'
import { draft } from './runtime'
import { ZephyrText } from './ZephyrText'

export const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl '

/** A text field that is as tall as what is in it. */
export function Grow({
  value,
  pictures,
  ...props
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'> & {
  value: string
  /** Shown in the text when it can't be changed. */
  pictures?: ZephyrPicture[]
}) {
  const element = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    if (!element.current) return
    element.current.style.height = 'auto'
    element.current.style.height = `${element.current.scrollHeight + 2}px`
  }, [value])
  if (props.disabled && pictures?.length)
    return (
      <div className="zephyr-text zephyr-locked" title={props.title}>
        <ZephyrText text={value} pictures={pictures} />
      </div>
    )
  return <textarea ref={element} rows={1} maxLength={30_000} value={value} {...props} />
}

export function Field({
  label,
  note,
  children,
}: {
  label: string
  note?: ReactNode
  /** Gets the id its label points to. */
  children: (id: string) => ReactNode
}) {
  const id = useId()
  return (
    <div className="zephyr-field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {note && <p className="zephyr-note">{note}</p>}
    </div>
  )
}

export function FolderSelect({
  id,
  folders,
  value,
  disabled,
  choose,
}: {
  id: string
  folders: ZephyrFolder[]
  value: string
  disabled?: boolean
  choose: (value: string) => void
}) {
  return (
    <Select
      id={id}
      value={value}
      disabled={disabled}
      options={[
        { value: '0', label: 'No folder' },
        ...places(folders, []).map((place) => ({
          value: place.key.replace('folder:', ''),
          label: place.path,
        })),
      ]}
      onValueChange={choose}
    />
  )
}

/** Says where a form writes to, because colleagues see it at once. */
export function Destination({ project, account }: { project: string; account: JiraAccount }) {
  return (
    <p className="zephyr-note">
      Saves to {project} in Zephyr on {account.site}, where your team can see it.
    </p>
  )
}

/** A form that is kept on this device until it is saved or discarded. */
export function useKept<T extends object>(site: string, id: string, start: () => T) {
  const [value, setValue] = useState<T>(() => ({
    ...start(),
    ...parsed<T>(draft.read(site, id, 'form')),
  }))
  const change = useCallback(
    (part: Partial<T>) =>
      setValue((before) => {
        const next = { ...before, ...part }
        draft.write(site, id, 'form', JSON.stringify(next))
        return next
      }),
    [site, id],
  )
  const forget = useCallback(() => draft.write(site, id, 'form', null), [site, id])
  return [value, change, forget] as const
}
