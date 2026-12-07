import { describe, expect, it } from 'vitest'
import {
  taskImageSelectionError,
  validTaskImages,
  taskImageMessageText,
} from '../apps/desktop/src/renderer/src/repositories/task-images'
import { createRepositoryServices } from '../apps/desktop/src/renderer/src/repositories/services'

const image = {
  id: 'a'.repeat(64),
  name: 'Screenshot.png',
  mimeType: 'image/png',
  bytes: 1200,
  source: 'sandbox:/repo/Screenshot.png',
}
const file = (type: string, size: number) => ({ type, size }) as File

describe('task image attachments', () => {
  it('replaces only captured local image references with their previews', () => {
    expect(
      taskImageMessageText('Updated.\n\n![Preview](sandbox:/repo/Screenshot.png)', [image]),
    ).toBe('Updated.')
    expect(taskImageMessageText('[Screenshot](sandbox:/repo/Screenshot.png)', [image])).toBe(
      'Screenshot',
    )
    expect(
      taskImageMessageText('![Remote](https://example.com/Screenshot.png)', [image]),
    ).toContain('https://')
    expect(taskImageMessageText('![Missing](/repo/other.png)', [image])).toContain('other.png')
    expect(taskImageMessageText('![Other](/outside/Screenshot.png)', [image])).toContain(
      '/outside/Screenshot.png',
    )
    for (const code of [
      '`![Preview](sandbox:/repo/Screenshot.png)`',
      '```md\n![Preview](sandbox:/repo/Screenshot.png)\n```',
      '~~~md\n![Preview](sandbox:/repo/Screenshot.png)\n~~~',
    ])
      expect(taskImageMessageText(code, [image])).toBe(code)
  })
  it('bounds persisted draft metadata and upload batches', () => {
    expect(validTaskImages([image])).toBe(true)
    expect(validTaskImages([{ ...image, id: '../secret' }])).toBe(false)
    expect(validTaskImages([{ ...image, mimeType: 'image/svg+xml' }])).toBe(false)
    expect(taskImageSelectionError([], [file('image/png', 1200)])).toBe('')
    expect(taskImageSelectionError([image], Array(4).fill(file('image/png', 1200)))).toContain(
      'four',
    )
    expect(taskImageSelectionError([], [file('image/svg+xml', 1200)])).toContain('PNG')
    expect(taskImageSelectionError([], [file('image/png', 11 * 1024 * 1024)])).toContain('10 MB')
    expect(
      taskImageSelectionError([], Array(3).fill(file('image/png', 8 * 1024 * 1024))),
    ).toContain('20 MB')
  })
  it('passes image metadata separately from message text and loads images on demand', async () => {
    const calls: unknown[] = []
    const services = createRepositoryServices(
      async (command, args) => {
        calls.push([command, args])
        return undefined as never
      },
      true,
      async () => {},
    )
    await services.tasks.reply('repo', 'task', '', [image])
    await services.tasks.image('repo', 'task', image.id)
    expect(calls).toEqual([
      [
        'repository_task_reply',
        { repositoryId: 'repo', taskId: 'task', message: '', images: [image] },
      ],
      ['repository_task_image', { repositoryId: 'repo', taskId: 'task', imageId: image.id }],
    ])
  })
})
