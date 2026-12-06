export const repositoryError = (cause: unknown, fallback: string) =>
  typeof cause === 'string' && cause.length < 300 ? cause : fallback

export const repositoryButton =
  'inline-flex items-center justify-center gap-2 rounded-md border border-border-strong px-3 py-2 text-[12px] font-medium text-secondary hover:bg-hover focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-40'
