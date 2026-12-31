export interface AppUpdateServices {
  /** The build that is ready to install, or null. */
  waiting(): Promise<string | null>
  /** Installs it and restarts inlark. */
  install(): Promise<void>
}
