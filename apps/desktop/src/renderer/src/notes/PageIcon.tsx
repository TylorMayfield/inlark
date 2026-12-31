import { FileText } from '@inlark/ui/icons'

export function PageIcon({ icon, size = 16 }: { icon: string | null | undefined; size?: number }) {
  return icon ? (
    <span className="note-emoji" style={{ width: size, fontSize: size * 0.9 }} aria-hidden>
      {icon}
    </span>
  ) : (
    <FileText size={size} strokeWidth={1.65} className="shrink-0" aria-hidden />
  )
}
