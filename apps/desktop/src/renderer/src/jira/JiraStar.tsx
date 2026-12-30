import { cn, IconButton } from '@inlark/ui'
import { Star } from '@inlark/ui/icons'
import type { JiraAccount, JiraPlace } from './contracts'
import { samePlace } from './model'
import { useJira } from './runtime'

/** Keeps a board, team or release in the sidebar. */
export function JiraStar({ account, place }: { account: JiraAccount; place: Required<JiraPlace> }) {
  const jira = useJira()
  const starred = jira.placesFor(account).starred.some((other) => samePlace(other, place))
  return (
    <IconButton
      label={starred ? 'Remove from sidebar' : 'Keep in sidebar'}
      aria-pressed={starred}
      onClick={() => jira.star(account, place)}
    >
      <Star size={15} className={cn(starred && '[&:is(svg)]:fill-current text-star')} aria-hidden />
    </IconButton>
  )
}
