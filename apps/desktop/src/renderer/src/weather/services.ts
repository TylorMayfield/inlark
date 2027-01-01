import type { WeatherServices } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createWeatherServices(invoke: Invoke): WeatherServices {
  return {
    forecast: (latitude, longitude) => invoke('weather_forecast', { latitude, longitude }),
    towns: (name) => invoke('weather_towns', { name }),
    locate: () => invoke('location_find'),
    permissions: () => invoke('location_permissions'),
  }
}
