import type { CleanupItem, ContainerAction, DockerContainer, DockerResources } from './contracts'

export function containerActions(state: string): ContainerAction[] {
  if (state === 'running' || state === 'restarting') return ['stop', 'restart']
  if (state === 'created' || state === 'exited') return ['start']
  return []
}

export function filterContainers(
  containers: DockerContainer[],
  query: string,
  filter: 'all' | 'running' | 'stopped',
) {
  const text = query.trim().toLocaleLowerCase()
  return containers.filter(
    (item) =>
      (filter === 'all' ||
        (filter === 'running' ? item.state === 'running' : item.state !== 'running')) &&
      (!text ||
        [item.name, item.image, item.id, item.ports].some((field) =>
          field.toLocaleLowerCase().includes(text),
        )),
  )
}

export function canDeleteContainer(state: string) {
  return ['created', 'exited', 'dead'].includes(state)
}

/** Freeze the exact candidates offered for review; never expand a cleanup after confirmation. */
export function cleanupCandidates(
  containers: DockerContainer[],
  resources?: DockerResources,
): CleanupItem[] {
  return [
    ...containers
      .filter((item) => canDeleteContainer(item.state))
      .map((item) => ({
        kind: 'container' as const,
        id: item.id,
        name: item.name,
        detail: item.image,
      })),
    ...(resources?.images || [])
      .filter((item) => item.containers === 0)
      .map((item) => ({
        kind: 'image' as const,
        id: item.id,
        name: item.name,
        detail: item.size,
      })),
    ...(resources?.volumes || [])
      .filter((item) => item.containers === 0)
      .map((item) => ({
        kind: 'volume' as const,
        id: item.name,
        name: item.name,
        detail: item.size,
      })),
  ]
}
