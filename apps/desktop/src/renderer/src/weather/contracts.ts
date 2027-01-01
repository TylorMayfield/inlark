export interface WeatherHour {
  /** Local to the place, such as `2026-12-31T21:00`. */
  time: string
  /** Celsius. */
  temperature: number
  /** WMO weather code. */
  code: number
  day: boolean
}

export interface Weather {
  now: WeatherHour
  high: number
  low: number
  hours: WeatherHour[]
}

export interface Town {
  name: string
  area: string
  latitude: number
  longitude: number
}

/** `here` follows this Mac. Places are rounded to about 10 km. */
export type WeatherPlace = {
  kind: 'here' | 'town'
  name: string
  latitude: number
  longitude: number
}

export type FoundLocation =
  { state: 'denied' } | { state: 'found'; latitude: number; longitude: number }

export interface WeatherServices {
  forecast(latitude: number, longitude: number): Promise<Weather>
  towns(name: string): Promise<Town[]>
  locate(): Promise<FoundLocation>
  /** Opens the macOS setting that shares the location. */
  permissions(): Promise<void>
}
