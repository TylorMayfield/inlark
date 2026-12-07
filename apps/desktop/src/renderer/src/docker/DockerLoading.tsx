import { LoadingState } from '../LoadingStates'
import './docker-loading.css'

/** Match the resource rows so the first result has a place to land. */
export function DockerLoading({
  kind = 'container',
  shell = false,
}: {
  kind?: 'container' | 'image' | 'volume'
  shell?: boolean
}) {
  return (
    <LoadingState
      label={shell ? 'Loading Docker' : `Loading Docker ${kind}s`}
      className="docker-loading"
    >
      {shell && (
        <>
          <div className="docker-loading-tabs">
            <i className="loading-line" />
            <i className="loading-line" />
            <i className="loading-line" />
          </div>
          <div className="docker-loading-summary">
            <i className="loading-line" />
          </div>
          <div className="docker-loading-search">
            <i className="loading-line" />
          </div>
        </>
      )}
      <div className="docker-loading-list">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className={`docker-loading-row ${kind === 'container' ? 'docker-loading-container' : ''}`}
          >
            <i className="loading-line docker-loading-icon" />
            <div className="docker-loading-copy">
              <i className="loading-line" style={{ width: `${58 - index * 9}%` }} />
              <i className="loading-line" style={{ width: `${36 + index * 8}%` }} />
            </div>
            <div className="docker-loading-actions">
              <i className="loading-line" />
              <i className="loading-line" />
              {kind === 'container' && <i className="loading-line" />}
            </div>
          </div>
        ))}
      </div>
    </LoadingState>
  )
}
