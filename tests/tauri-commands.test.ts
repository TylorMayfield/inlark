import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

function nativeFile(path: string) {
  return readFileSync(new URL(`../apps/desktop/src-tauri/${path}`, import.meta.url), 'utf8')
}

describe('desktop command permissions', () => {
  const handlers = nativeFile('src/main.rs')
    .match(/tauri::generate_handler!\[([\s\S]*?)\]/)![1]
    .split(',')
    .map((handler) => handler.trim().split('::').at(-1)!)
    .filter(Boolean)
    .sort()
  const manifest = nativeFile('build.rs').match(/\.commands\(&\[([\s\S]*?)\]\)/)![1]
  const commands = [...manifest.matchAll(/"(\w+)"/g)].map((match) => match[1]).sort()
  const capability = JSON.parse(nativeFile('capabilities/preview-main.json'))

  it('includes every registered handler in the command permission manifest', () => {
    expect(handlers).toContain('gmail_send')
    expect(commands).toEqual(handlers)
  })

  it('allows the main window to invoke every declared app command', () => {
    expect(capability.windows).toContain('main')
    // Beyond the app's own commands, the page may only move its window by the title bar it draws.
    const titleBar = [
      'core:window:allow-start-dragging',
      'core:window:allow-internal-toggle-maximize',
    ]
    expect(capability.permissions).toEqual(expect.arrayContaining(titleBar))
    expect(
      capability.permissions.filter((name: string) => !titleBar.includes(name)).sort(),
    ).toEqual(handlers.map((command) => `allow-${command.replaceAll('_', '-')}`).sort())
  })
})
