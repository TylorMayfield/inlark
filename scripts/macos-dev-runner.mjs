#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { basename, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const identifier = 'com.inlark.tauripreview'

export function signingIdentity(output, preferred) {
  const identities = new Map()
  for (const match of output.matchAll(/^\s*\d+\)\s+([A-Fa-f0-9]{40})\s+"([^"]+)"/gm)) {
    identities.set(match[1].toUpperCase(), match[2])
  }
  if (preferred) {
    const matches = [...identities].filter(
      ([hash, name]) => hash === preferred.toUpperCase() || name === preferred,
    )
    if (matches.length === 1) return matches[0][0]
    throw new Error(
      'INLARK_DEV_SIGNING_IDENTITY (or APPLE_SIGNING_IDENTITY) must name one available code signing certificate. Ad hoc signing cannot preserve Keychain approval across rebuilds.',
    )
  }
  for (const prefix of ['Apple Development:', 'Mac Developer:', 'Developer ID Application:']) {
    const matches = [...identities].filter(([, name]) => name.startsWith(prefix))
    if (matches.length === 1) return matches[0][0]
    if (matches.length > 1) {
      throw new Error(
        'Several macOS signing certificates are available. Set INLARK_DEV_SIGNING_IDENTITY to the certificate name or SHA-1 hash to keep Keychain approval stable.',
      )
    }
  }
  return undefined
}

export function signMacosApp(binary, env = process.env, run = spawnSync) {
  const options = { encoding: 'utf8', timeout: 30_000 }
  const identities = run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], options)
  if (identities.error || identities.status !== 0) {
    throw new Error(
      'Could not list macOS signing certificates. Unlock your login keychain and retry.',
    )
  }
  const identity = signingIdentity(
    identities.stdout,
    (env.INLARK_DEV_SIGNING_IDENTITY ?? env.APPLE_SIGNING_IDENTITY)?.trim(),
  )
  if (!identity) {
    console.warn(
      'No macOS development signing certificate is available. Keychain may ask for approval again after Rust rebuilds. See docs/tauri-migration.md for local signing setup.',
    )
    return false
  }
  const signed = run(
    '/usr/bin/codesign',
    [
      '--force',
      '--sign',
      identity,
      '--identifier',
      identifier,
      '--timestamp=none',
      '--preserve-metadata=entitlements',
      binary,
    ],
    options,
  )
  if (signed.error || signed.status !== 0) {
    throw new Error(`Could not sign the inlark preview: ${signed.error?.message ?? signed.stderr}`)
  }
  const verified = run('/usr/bin/codesign', ['--verify', '--strict', binary], options)
  if (verified.error || verified.status !== 0) {
    throw new Error('The inlark preview signature could not be verified. The app was not launched.')
  }
  return true
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [executable, ...args] = process.argv.slice(2)
    if (!executable) throw new Error('The macOS development runner needs an executable.')
    const binary = resolve(executable)
    // Cargo also uses its runner for test harnesses and utility binaries. Their
    // execution must not require a signing certificate or access to Keychain.
    if (basename(binary) === 'inlark-tauri-preview') signMacosApp(binary)
    // Node 24 replaces the runner rather than leaving a child app behind when
    // Tauri stops a development process or restarts after a Rust edit.
    process.execve(binary, [binary, ...args], process.env)
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
