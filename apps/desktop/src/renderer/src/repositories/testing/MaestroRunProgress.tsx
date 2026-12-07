import type { CheckRun } from '@inlark/core'
import { maestroProgress } from './maestro-progress'

export function MaestroRunProgress({ run }: { run: CheckRun }) {
  const progress = maestroProgress(run)
  if (!progress) return null
  return (
    <section className="qa-maestro-progress" aria-label="Android test progress">
      <ol>
        {progress.steps.map((step) => (
          <li
            key={step.title}
            data-state={step.state}
            aria-current={step.state === 'active' ? 'step' : undefined}
          >
            <span aria-hidden />
            {step.title}
          </li>
        ))}
      </ol>
      <p role="status">{progress.label}</p>
    </section>
  )
}
