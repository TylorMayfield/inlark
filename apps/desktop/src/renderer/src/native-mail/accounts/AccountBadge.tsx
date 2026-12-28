import { useMemo } from 'react'
import type { NativeAddress } from '../contracts'
import { useNativeMailServices } from '../runtime'
import { accountLetters, accountOf } from '../combined-ids'

const colors = [
  'bg-violet-500/20 text-violet-300 light:text-violet-700',
  'bg-emerald-500/20 text-emerald-300 light:text-emerald-700',
  'bg-orange-500/20 text-orange-300 light:text-orange-700',
  'bg-blue-500/20 text-blue-300 light:text-blue-700',
]

/** Which account an email is in. Nothing while there is only one it could be. */
export function AccountBadge({
  of,
  accountId = accountOf(of ?? ''),
  size = 'small',
}: {
  /** An email's id. */
  of?: string
  accountId?: string
  size?: 'small' | 'large'
}) {
  const { accounts } = useNativeMailServices()
  const letters = useMemo(() => accountLetters(accounts ?? []), [accounts])
  const index = accounts?.findIndex(({ id }) => id === accountId) ?? -1
  if (index < 0) return null
  const name = accounts![index].name
  return (
    <span
      role="img"
      aria-label={`In ${name}`}
      title={name}
      className={`grid shrink-0 place-items-center font-semibold leading-none ${size === 'small' ? 'size-3.5 min-w-3.5 rounded-[4px] text-[8.5px]' : 'size-[18px] rounded-[5px] text-[10px]'} ${colors[index % colors.length]}`}
    >
      {letters[index]}
    </span>
  )
}

/** The account an open email is in, unless its own To line already says so. */
export function AccountLine({ of, to }: { of: string; to?: readonly NativeAddress[] | null }) {
  const { accounts } = useNativeMailServices()
  const account = accounts?.find(({ id }) => id === accountOf(of))
  const named = to?.some(({ email }) => email?.toLowerCase() === account?.name.toLowerCase())
  return account && !named ? (
    <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
      <AccountBadge accountId={account.id} />
      <span className="truncate">{account.name}</span>
    </p>
  ) : null
}
