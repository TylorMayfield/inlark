import { Fragment } from 'react'
import { Select as BaseSelect } from '@base-ui/react/select'
import { cn } from '../lib/utils'
import { menuItemClassName, menuPopupClassName } from '../lib/menu-styles'
import { Check, ChevronDown, type IconComponent } from '../icons'

export type SelectOption<Value extends string> = {
  value: Value
  label: string
  disabled?: boolean
  icon?: IconComponent
  /** Consecutive options with the same group are listed together under this heading. */
  group?: string
}

/** Splits options into runs that share a group, keeping their order. */
function runs<Option extends { group?: string }>(options: readonly Option[]) {
  const result: { group?: string; options: Option[] }[] = []
  for (const option of options) {
    const last = result.at(-1)
    if (last && last.group === option.group) last.options.push(option)
    else result.push({ group: option.group, options: [option] })
  }
  return result
}

/** A single-choice picker that opens a menu styled like the app's dropdowns. */
export function Select<Value extends string>({
  value,
  options,
  onValueChange,
  disabled,
  id,
  required,
  title,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: {
  value: Value
  options: readonly SelectOption<Value>[]
  onValueChange: (value: Value) => void
  disabled?: boolean
  id?: string
  required?: boolean
  title?: string
  className?: string
  'aria-label'?: string
  'aria-labelledby'?: string
}) {
  const SelectedIcon = options.find((option) => option.value === value)?.icon
  const item = (option: SelectOption<Value>) => (
    <BaseSelect.Item
      key={option.value}
      value={option.value}
      disabled={option.disabled}
      className={cn(
        menuItemClassName,
        'select-item [&>svg:first-child]:shrink-0 [&>svg:first-child]:text-muted',
      )}
    >
      {option.icon && <option.icon size={14} />}
      <BaseSelect.ItemText className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
        {option.label}
      </BaseSelect.ItemText>
      <BaseSelect.ItemIndicator className="select-item-indicator flex ml-auto text-primary">
        <Check size={13} />
      </BaseSelect.ItemIndicator>
    </BaseSelect.Item>
  )
  return (
    <BaseSelect.Root
      value={value}
      items={options}
      disabled={disabled}
      required={required}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next)
      }}
    >
      <BaseSelect.Trigger
        id={id}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        title={title}
        className={cn(
          'select-trigger flex items-center gap-2 w-full min-w-0 h-9 py-0 pr-2.5 pl-2.75 text-foreground bg-field border',
          'border-solid border-border-strong rounded-md text-[12px] text-left transition-[border-color,background]',
          'duration-120 ease-[ease] [&:hover:not([data-disabled])]:bg-field-hover data-popup-open:border-primary-solid',
          'data-popup-open:outline-none focus-visible:border-primary-solid focus-visible:outline-none',
          'data-disabled:opacity-50 data-disabled:cursor-default',
          className,
        )}
      >
        {SelectedIcon && <SelectedIcon size={14} className="shrink-0 text-muted" />}
        <BaseSelect.Value className="select-value flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap [&.placeholder]:text-muted" />
        <BaseSelect.Icon className="select-icon flex text-muted">
          <ChevronDown size={13} />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner
          className="select-positioner z-120"
          sideOffset={6}
          alignItemWithTrigger={false}
        >
          <BaseSelect.Popup
            className={cn(
              menuPopupClassName,
              'select-popup z-120 min-w-[var(--anchor-width)] max-w-[calc(100vw-16px)]',
              'max-h-[min(320px,_var(--available-height))] overflow-y-auto',
            )}
          >
            <BaseSelect.List>
              {runs(options).map((run, index) => (
                <Fragment key={index + ':' + (run.group || '')}>
                  {index > 0 && (
                    <BaseSelect.Separator className="select-separator h-[1px] m-1.25 bg-border" />
                  )}
                  {run.group ? (
                    <BaseSelect.Group>
                      <BaseSelect.GroupLabel className="select-group-label pt-1.5 pb-1 px-2.5 text-[11px] text-muted overflow-hidden text-ellipsis whitespace-nowrap">
                        {run.group}
                      </BaseSelect.GroupLabel>
                      {run.options.map(item)}
                    </BaseSelect.Group>
                  ) : (
                    run.options.map(item)
                  )}
                </Fragment>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  )
}
