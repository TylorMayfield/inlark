/** Shared by action menus and single-choice pickers so interaction states stay consistent. */
export const menuItemClassName =
  'menu-item flex items-center gap-2.25 rounded-xs px-2.5 py-1.75 text-[12px] text-foreground outline-none cursor-default [&[data-checked]:not([data-highlighted])]:bg-primary-tint [&[data-selected]:not([data-highlighted])]:bg-primary-tint data-highlighted:bg-foreground/10 data-highlighted:text-strong data-disabled:opacity-40 [&_kbd]:ml-auto'

export const menuPopupClassName =
  'dropdown bg-raised text-foreground border border-solid border-border-strong rounded-lg shadow-popup p-1.25 outline-none origin-[var(--transform-origin)] transition-[opacity,transform] duration-100 ease-[ease] data-starting-style:opacity-0 data-starting-style:transform-[scale(0.98)] data-ending-style:opacity-0 data-ending-style:transform-[scale(0.98)]'
