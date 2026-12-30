import type { ZephyrStatus } from './contracts'

/** Each result has its own shape, so it reads without color too. */
export function OutcomeMark({ status, size = 15 }: { status: ZephyrStatus | null; size?: number }) {
  const outcome = status?.outcome ?? 'todo'
  return (
    <svg
      viewBox="0 0 14 14"
      width={size}
      height={size}
      className="zephyr-mark"
      data-outcome={outcome}
      role="img"
      aria-label={status?.name ?? 'No result yet'}
    >
      {outcome === 'todo' || outcome === 'active' ? (
        <>
          <circle cx="7" cy="7" r="5.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
          {outcome === 'active' && <path d="M7 3.5a3.5 3.5 0 0 1 0 7Z" fill="currentColor" />}
        </>
      ) : (
        <>
          <circle cx="7" cy="7" r="6.5" fill="currentColor" />
          {outcome === 'other' ? (
            <circle cx="7" cy="7" r="1.75" className="zephyr-mark-dot" />
          ) : (
            <path
              d={
                outcome === 'pass'
                  ? 'M4.3 7.2 6.2 9l3.6-3.9'
                  : outcome === 'fail'
                    ? 'm4.8 4.8 4.4 4.4m0-4.4L4.8 9.2'
                    : 'M4.2 7h5.6'
              }
              className="zephyr-mark-line"
            />
          )}
        </>
      )}
    </svg>
  )
}
