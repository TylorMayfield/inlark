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
    expect(handlers).toContain('repository_task_reply')
    expect(commands).toEqual(handlers)
  })

  it('allows the main window to invoke every declared app command', () => {
    expect(capability.windows).toContain('main')
    expect([...capability.permissions].sort()).toEqual(
      handlers.map((command) => `allow-${command.replaceAll('_', '-')}`).sort(),
    )
  })
})
