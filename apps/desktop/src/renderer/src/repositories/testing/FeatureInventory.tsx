import { useRepositoryChecks } from './useRepositoryChecks'
import './qa.css'

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

/** The features the app is known to have, with how well each is covered. */
export function FeatureInventory({ repositoryId }: { repositoryId: string }) {
  const { environment } = useRepositoryChecks(repositoryId)
  if (!environment) return null
  return (
    <details className="qa-feature-drawer">
      <summary>
        Features · {environment.featureError ? 'unavailable' : environment.features.length}
      </summary>
      {environment.featureError ? (
        <p>{environment.featureError}</p>
      ) : environment.features.length ? (
        <ul>
          {environment.features.map((feature) => (
            <li key={feature.id}>
              <strong>{feature.name}</strong>
              <span>
                {count(feature.unit.length, 'unit test')} ·{' '}
                {count(feature.e2e.length, 'end-to-end test')} ·{' '}
                {count(feature.screens.length, 'screen')}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p>No features found yet. Try Find flows.</p>
      )}
    </details>
  )
}
