#!/usr/bin/env node
// Builds inlark for this Mac and hands it to the installed app, which then offers
// "Restart to update". The first time, it installs inlark in Applications instead.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const tauri = resolve(root, 'apps/desktop/src-tauri')

/** The certificate to sign with. It has to stay the same, or Keychain asks for every sign-in again. */
export function updateIdentity(output, preferred) {
  const found = new Map(
    [...output.matchAll(/^\s*\d+\)\s+([A-Fa-f0-9]{40})\s+"([^"]+)"/gm)].map((match) => [
      match[1].toUpperCase(),
      match[2],
    ]),
  )
  const matches = [...found].filter(([hash, name]) =>
    preferred
      ? hash === preferred.toUpperCase() || name === preferred
      : name.startsWith('Developer ID Application:'),
  )
  if (matches.length === 1) return matches[0][0]
  throw new Error(
    matches.length
      ? 'Several Developer ID certificates are available. Set APPLE_SIGNING_IDENTITY to one of them.'
      : 'No Developer ID Application certificate was found. inlark only updates to signed builds.',
  )
}

/** Three numbers that grow with time, which is what macOS allows for a build. */
export function buildNumber(now) {
  return [
    now.getUTCFullYear(),
    (now.getUTCMonth() + 1) * 100 + now.getUTCDate(),
    now.getUTCHours() * 100 + now.getUTCMinutes(),
  ].join('.')
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr?.trim() || `${command} failed.`)
  return result.stdout
}

function main() {
  if (process.platform !== 'darwin') throw new Error('This only works on a Mac.')
  const changed = run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root })
  if (changed && !process.argv.includes('--uncommitted'))
    throw new Error('Commit your changes first, or pass --uncommitted to build them anyway.')
  const identity = updateIdentity(
    run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning']),
    process.env.APPLE_SIGNING_IDENTITY?.trim(),
  )
  const { identifier } = JSON.parse(readFileSync(resolve(tauri, 'tauri.conf.json'), 'utf8'))
  const build = buildNumber(new Date())
  const config = JSON.stringify({ bundle: { macOS: { bundleVersion: build } } })
  // Someone is working on this Mac, so the build stays out of the way.
  run(
    'nice',
    ['-n', '15', 'pnpm', '--filter', '@inlark/desktop', 'exec', 'tauri', 'build'].concat([
      '--bundles',
      'app',
      '--config',
      config,
      '--',
      '--locked',
    ]),
    {
      cwd: root,
      stdio: 'inherit',
      env: { CARGO_BUILD_JOBS: '2', ...process.env, APPLE_SIGNING_IDENTITY: identity },
    },
  )
  const built = resolve(tauri, 'target/release/bundle/macos/inlark.app')
  run('/usr/bin/codesign', ['--verify', '--strict', '--deep', built])

  const installed = '/Applications/inlark.app'
  const first = !existsSync(installed)
  const target = first
    ? installed
    : resolve(homedir(), 'Library/Application Support', identifier, 'update/ready')
  mkdirSync(dirname(target), { recursive: true })
  if (!first) rmSync(target, { recursive: true, force: true })
  // Moved rather than copied, so no second inlark is left behind to open by mistake.
  renameSync(built, target)
  console.log(
    first
      ? `inlark ${build} is in Applications.`
      : `inlark ${build} is ready. The open app offers "Restart to update" within a minute.`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main()
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
