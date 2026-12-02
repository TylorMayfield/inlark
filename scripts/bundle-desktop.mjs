import { spawnSync } from 'node:child_process'

const targets = { linux: 'deb', darwin: 'dmg', win32: 'nsis' }
const target = targets[process.platform]
if (!target) {
  console.error(`No desktop bundle target is configured for ${process.platform}.`)
  process.exit(1)
}

// The workspace's pnpm runner already places the local Tauri CLI on PATH.
// Windows needs cmd.exe for npm/pnpm's .cmd shim. All arguments here are fixed.
const result = spawnSync('tauri', ['build', '--bundles', target, '--', '--locked'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
})
if (result.error) console.error(result.error.message)
process.exit(result.status ?? 1)
