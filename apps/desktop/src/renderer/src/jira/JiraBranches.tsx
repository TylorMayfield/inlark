import { IconButton } from '@inlark/ui'
import {
  Check,
  Copy,
  ExternalLink,
  GitBranch,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
} from '@inlark/ui/icons'
import { useEffect, useState } from 'react'
import type { JiraBranch } from './contracts'
import { jiraError } from './model'
import { useBranches } from './queries'

const FEW = 3
const pulls = {
  open: { Icon: GitPullRequest, label: 'open' },
  draft: { Icon: GitPullRequestDraft, label: 'draft' },
  merged: { Icon: GitMerge, label: 'merged' },
  closed: { Icon: GitPullRequestClosed, label: 'closed' },
}

/** The branches with a ticket's code, to open on GitHub or copy for checking out. */
export function JiraBranches({
  ticketId,
  open,
}: {
  ticketId: string
  open: (url: string) => void
}) {
  const { data, error, isPending, isFetching, refetch } = useBranches(ticketId)
  const [all, setAll] = useState(false)
  if (isPending) return <p className="jira-branches-note">Looking for branches…</p>
  if (!data)
    return (
      <p className="jira-branches-note">
        {jiraError(error).message}
        <button
          type="button"
          className="jira-text-button"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          Try again
        </button>
      </p>
    )
  if (!data.branches.length) return null
  const shown = all ? data.branches : data.branches.slice(0, FEW)
  const hidden = data.branches.length - shown.length
  return (
    <section aria-label="Branches" className="jira-branches">
      <div className="jira-related">
        {shown.map((branch, index) => (
          <BranchRow
            key={`${branch.repository}:${branch.name}`}
            branch={branch}
            first={index === 0}
            open={open}
          />
        ))}
      </div>
      {hidden > 0 && (
        <button type="button" className="jira-text-button" onClick={() => setAll(true)}>
          Show {hidden} more
        </button>
      )}
      {data.incomplete && (
        <p className="jira-branches-note">Some branches couldn’t be loaded from Jira.</p>
      )}
    </section>
  )
}

function BranchRow({
  branch,
  first,
  open,
}: {
  branch: JiraBranch
  first: boolean
  open: (url: string) => void
}) {
  const [copy, setCopy] = useState<'done' | 'failed'>()
  useEffect(() => {
    if (!copy) return
    const timer = setTimeout(() => setCopy(undefined), 1500)
    return () => clearTimeout(timer)
  }, [copy])
  const { pull } = branch
  const url = branch.url ?? pull?.url
  const pullLabel = pull && `Pull request ${pull.id}, ${pulls[pull.state].label}`
  const Mark = pull && pulls[pull.state].Icon
  return (
    <div className="jira-related-row">
      <button
        type="button"
        disabled={!url}
        data-jira-action={first ? 'branch' : undefined}
        title={`${branch.url ? 'Open branch' : 'Open pull request'}${first ? ' (B)' : ''}\n${branch.name}`}
        onClick={() => url && open(url)}
      >
        <GitBranch size={14} className="shrink-0 text-faint" aria-hidden />
        <span className="jira-branch-name">{branch.name}</span>
        <span className="jira-branch-repository">{branch.repository.split('/').at(-1)}</span>
        <ExternalLink size={12} className="jira-branch-open" aria-hidden />
      </button>
      {pull && Mark && (
        <button
          type="button"
          className="jira-pull"
          data-state={pull.state}
          aria-label={pullLabel!}
          title={`${pullLabel}\n${pull.title}`}
          onClick={() => open(pull.url)}
        >
          <Mark size={14} aria-hidden /> {pull.id}
        </button>
      )}
      <IconButton
        label={
          copy === 'done'
            ? 'Copied'
            : copy === 'failed'
              ? 'Couldn’t copy. Try again'
              : 'Copy branch name'
        }
        className="jira-branch-copy"
        onClick={() =>
          void navigator.clipboard.writeText(branch.name).then(
            () => setCopy('done'),
            () => setCopy('failed'),
          )
        }
      >
        {copy === 'done' ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
      </IconButton>
      <span role="status" className="sr-only">
        {copy === 'done' ? 'Branch name copied' : copy === 'failed' ? 'Couldn’t copy' : ''}
      </span>
    </div>
  )
}
