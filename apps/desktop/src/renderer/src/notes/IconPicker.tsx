import { Popover } from '@base-ui/react/popover'
import { SmilePlus } from '@inlark/ui/icons'
import { useState } from 'react'

const choices =
  '📝 📌 ⭐ 💡 ✅ 📅 🗂️ 📚 📖 🔖 🏠 🛠️ ⚙️ 🚀 🎯 📈 💰 🧾 🛒 🍳 🥗 ☕ ✈️ 🗺️ 🏕️ 🚲 🏃 💪 🧠 ❤️ 👋 👥 💬 📣 🎉 🎁 🎵 🎬 📷 🎨 🎮 🧩 🔬 🧪 💻 📱 🔒 🔑 🐛 🌱 🌍 ☀️ 🌙 🔥 ⚡ ❓'.split(
    ' ',
  )

/** The first whole emoji or letter in what was typed. */
const firstOf = (text: string) =>
  [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text.trim())][0]?.segment

export function IconPicker({
  icon,
  disabled,
  choose,
}: {
  icon: string | null
  disabled: boolean
  choose: (icon: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const pick = (next: string | null) => {
    choose(next)
    setOpen(false)
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="note-icon"
        data-empty={!icon || undefined}
        disabled={disabled}
        aria-label={icon ? 'Change icon' : 'Add icon'}
      >
        {icon ?? (
          <>
            <SmilePlus size={14} aria-hidden /> Add icon
          </>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="z-120" sideOffset={6} align="start">
          <Popover.Popup className="note-icons" aria-label="Page icon">
            <div>
              {choices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  aria-label={choice}
                  aria-pressed={choice === icon}
                  onClick={() => pick(choice)}
                >
                  {choice}
                </button>
              ))}
            </div>
            <footer>
              <input
                type="text"
                aria-label="Another emoji"
                placeholder="Or type any emoji"
                onChange={(event) => {
                  const first = firstOf(event.currentTarget.value)
                  if (first && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(first))
                    pick(first)
                }}
              />
              {icon && (
                <button type="button" onClick={() => pick(null)}>
                  Remove
                </button>
              )}
            </footer>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
