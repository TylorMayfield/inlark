import type { ContainerAction, DockerContainer } from './contracts'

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
