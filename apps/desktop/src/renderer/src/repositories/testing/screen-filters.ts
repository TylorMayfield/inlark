import type { RepositoryScreen } from '@inlark/core'

export const screenDeviceLabels = {
  desktop: 'Desktop',
  phone: 'Phone',
  ipad: 'iPad',
  tablet: 'Tablet',
  unspecified: 'Unspecified device',
}
export const screenOrientationLabels = {
  portrait: 'Portrait',
  landscape: 'Landscape',
  square: 'Square',
}
export const screenDevice = (screen: RepositoryScreen) => screen.deviceType ?? 'unspecified'
export const screenOrientation = (screen: RepositoryScreen) =>
  screen.width === screen.height
    ? 'square'
    : screen.width > screen.height
      ? 'landscape'
      : 'portrait'

export function filterScreens(
  screens: RepositoryScreen[],
  filters: { device: string; orientation: string; theme: string; query: string },
) {
  return screens.filter(
    (screen) =>
      (filters.device === 'all' || screenDevice(screen) === filters.device) &&
      (filters.orientation === 'all' || screenOrientation(screen) === filters.orientation) &&
      (filters.theme === 'all' || screen.theme === filters.theme) &&
      `${screen.title} ${screen.route} ${screen.features.join(' ')} ${screenDeviceLabels[screenDevice(screen)]} ${screenOrientationLabels[screenOrientation(screen)]}`
        .toLowerCase()
        .includes(filters.query.trim().toLowerCase()),
  )
}

export function availableScreenFilters(screens: RepositoryScreen[], device: string) {
  return {
    devices: Object.keys(screenDeviceLabels).filter((value) =>
      screens.some((screen) => screenDevice(screen) === value),
    ) as (keyof typeof screenDeviceLabels)[],
    orientations: Object.keys(screenOrientationLabels).filter((value) =>
      screens.some(
        (screen) =>
          (device === 'all' || screenDevice(screen) === device) &&
          screenOrientation(screen) === value,
      ),
    ) as (keyof typeof screenOrientationLabels)[],
  }
}
