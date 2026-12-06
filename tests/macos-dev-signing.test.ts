import { afterEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { signingIdentity, signMacosApp } from '../scripts/macos-dev-runner.mjs'

const development = 'A'.repeat(40)
const distribution = 'B'.repeat(40)
const another = 'C'.repeat(40)
const certificates = `
  1) ${development} "Apple Development: Example (TEAM)"
  2) ${distribution} "Developer ID Application: Example (TEAM)"
  3) ${distribution} "Developer ID Application: Example (TEAM)"
  4) ${another} "iPhone Distribution: Example (TEAM)"
     4 valid identities found
`
const success = { status: 0, stdout: '', stderr: '' }

afterEach(() => vi.restoreAllMocks())

describe('macOS development signing', () => {
  it('prefers a development identity and deduplicates keychain search results', () => {
    expect(signingIdentity(certificates)).toBe(development)
    expect(signingIdentity(certificates.split('\n').reverse().join('\n'))).toBe(development)
    expect(signingIdentity(`1) ${development} "Apple Development: Example (TEAM)"`)).toBe(
      development,
    )
    expect(
      signingIdentity(
        `1) ${distribution} "Developer ID Application: Example (TEAM)"\n2) ${distribution} "Developer ID Application: Example (TEAM)"`,
      ),
    ).toBe(distribution)
  })

  it('respects an explicit identity by full name or hash', () => {
    expect(signingIdentity(certificates, 'Apple Development: Example (TEAM)')).toBe(development)
    expect(signingIdentity(certificates, distribution.toLowerCase())).toBe(distribution)
    expect(() => signingIdentity(certificates, '-')).toThrow('Ad hoc')
    expect(() => signingIdentity(certificates, 'missing')).toThrow('available')
  })

  it('requires a choice when multiple identities of the preferred type exist', () => {
    const multiple = `${certificates}\n5) ${another} "Apple Development: Another (OTHER)"`
    expect(() => signingIdentity(multiple)).toThrow('INLARK_DEV_SIGNING_IDENTITY')
    expect(signingIdentity(multiple, distribution)).toBe(distribution)
  })

  it('signs and verifies with a stable identifier before every launch', () => {
    const run = vi.fn(() => success).mockReturnValueOnce({ ...success, stdout: certificates })
    const binary = '/checkout with spaces/target/debug/inlark-tauri-preview'
    expect(signMacosApp(binary, {}, run)).toBe(true)
    expect(run.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning']],
      [
        '/usr/bin/codesign',
        [
          '--force',
          '--sign',
          development,
          '--identifier',
          'com.inlark.tauripreview',
          '--timestamp=none',
          '--preserve-metadata=entitlements',
          binary,
        ],
      ],
      ['/usr/bin/codesign', ['--verify', '--strict', binary]],
    ])
  })

  it('uses the development override before the installer signing identity', () => {
    const run = vi.fn(() => success).mockReturnValueOnce({ ...success, stdout: certificates })
    signMacosApp(
      '/app',
      { INLARK_DEV_SIGNING_IDENTITY: distribution, APPLE_SIGNING_IDENTITY: development },
      run,
    )
    expect(run.mock.calls[1][1]).toContain(distribution)
  })

  it('stops on discovery, signing, or verification failures', () => {
    const discovery = vi.fn(() => ({ ...success, status: 1 }))
    expect(() => signMacosApp('/app', {}, discovery)).toThrow('Unlock')
    expect(discovery).toHaveBeenCalledTimes(1)

    const signing = vi
      .fn(() => ({ ...success, status: 1, stderr: 'Signing denied' }))
      .mockReturnValueOnce({ ...success, stdout: certificates })
    expect(() => signMacosApp('/app', {}, signing)).toThrow('Signing denied')
    expect(signing).toHaveBeenCalledTimes(2)

    const verification = vi
      .fn(() => ({ ...success, status: 1 }))
      .mockReturnValueOnce({ ...success, stdout: certificates })
      .mockReturnValueOnce(success)
    expect(() => signMacosApp('/app', {}, verification)).toThrow('not launched')
  })

  it('keeps development usable without a certificate and explains the limitation', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const run = vi.fn(() => ({ ...success, stdout: '0 valid identities found' }))
    expect(signMacosApp('/app', {}, run)).toBe(false)
    expect(run).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Keychain may ask'))
  })
})

describe('Cargo development launch configuration', () => {
  it('resolves the runner from nested directories and paths with spaces without signing test binaries', () => {
    const root = mkdtempSync(join(tmpdir(), 'inlark cargo runner '))
    const native = join(root, 'apps/desktop/src-tauri')
    try {
      mkdirSync(join(root, '.cargo'))
      mkdirSync(join(root, 'scripts'))
      mkdirSync(join(native, 'src'), { recursive: true })
      copyFileSync(
        fileURLToPath(new URL('../.cargo/config.toml', import.meta.url)),
        join(root, '.cargo/config.toml'),
      )
      const runner = join(root, 'scripts/macos-dev-runner.mjs')
      copyFileSync(
        fileURLToPath(new URL('../scripts/macos-dev-runner.mjs', import.meta.url)),
        runner,
      )
      chmodSync(runner, 0o755)
      writeFileSync(
        join(native, 'Cargo.toml'),
        '[package]\nname = "inlark-runner-fixture"\nversion = "0.0.0"\nedition = "2021"\n',
      )
      writeFileSync(
        join(native, 'src/main.rs'),
        'fn main() { println!("fixture|{}", std::env::args().nth(1).unwrap()); }\n',
      )
      for (const cwd of [native, root]) {
        const result = spawnSync(
          'cargo',
          [
            'run',
            '--manifest-path',
            join(native, 'Cargo.toml'),
            '--offline',
            '--',
            'argument with spaces',
          ],
          {
            cwd,
            encoding: 'utf8',
            timeout: 15_000,
            // This invalid override would fail if unrelated binaries tried to sign.
            env: { ...process.env, INLARK_DEV_SIGNING_IDENTITY: 'missing-test-certificate' },
          },
        )
        expect(result.error).toBeUndefined()
        expect(result.status, result.stderr).toBe(0)
        expect(result.stdout.trim()).toBe('fixture|argument with spaces')
        if (process.platform === 'darwin') expect(result.stderr).toContain('macos-dev-runner.mjs')
        else expect(result.stderr).not.toContain('macos-dev-runner.mjs')
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
