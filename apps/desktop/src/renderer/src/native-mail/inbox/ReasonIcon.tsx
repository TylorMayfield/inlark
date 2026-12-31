import {
  AlertCircle,
  Key,
  LabelImportant,
  MessageReceived,
  Package,
  Pin,
  Receipt,
  Reply,
  Star,
  UserCheck,
  type IconComponent,
} from '@inlark/ui/icons'
import type { ImportanceReason } from './importance'

const reasonIcons: Record<ImportanceReason, [icon: IconComponent, className: string]> = {
  'Always important': [Pin, 'text-success'],
  Starred: [Star, 'fill-current text-star'],
  'Replied to you': [MessageReceived, 'text-success'],
  'You replied': [Reply, 'text-success'],
  'Sign-in code': [Key, 'text-star'],
  'Needs action': [AlertCircle, 'text-star'],
  Parcel: [Package, 'text-success'],
  'Parcel problem': [Package, 'text-star'],
  'Bill due': [Receipt, 'text-star'],
  'You’ve emailed before': [UserCheck, 'text-success'],
  'Important in Gmail': [LabelImportant, 'fill-current text-star'],
}

/** Why a message comes first. The words stay as the tooltip and the accessible name. */
export function ReasonIcon({ reason }: { reason: ImportanceReason }) {
  const [Icon, className] = reasonIcons[reason]
  return (
    <span
      role="img"
      aria-label={reason}
      title={reason}
      data-reason={reason}
      className="shrink-0 self-center"
    >
      <Icon size={15} strokeWidth={2} className={className} aria-hidden />
    </span>
  )
}
