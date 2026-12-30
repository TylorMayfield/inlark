import { describe, expect, it } from 'vitest'
import type {
  NativeAttachment,
  NativeBody,
} from '../apps/desktop/src/renderer/src/native-mail/contracts'
import { sortFiles } from '../apps/desktop/src/renderer/src/native-mail/message-files'
import {
  pictureId,
  pictureSource,
  picturesToPreload,
  placedPictures,
} from '../apps/desktop/src/renderer/src/native-mail/placed-pictures'

const file = (id: string, contentId?: string, more: Partial<NativeAttachment> = {}) => ({
  id,
  filename: `image00${id}.png`,
  contentType: 'image/png',
  size: 4_000,
  contentId,
  ...more,
})
const email = (htmlBody: string, attachments: NativeAttachment[]): NativeBody => ({
  id: 'one',
  threadId: 'thread',
  hasAttachment: true,
  htmlBody,
  attachments,
})
const placed = (body: NativeBody) =>
  [...placedPictures(body)].map(([id, { id: part }]) => [id, part])

describe('pictures placed inside an email', () => {
  it('reads the ways an email refers to its own pictures', () => {
    expect(pictureId('cid:Logo@Mail')).toBe('logo@mail')
    expect(pictureId(' CID:a%20b@mail ')).toBe('a b@mail')
    expect(pictureId('cid:%zz')).toBe('%zz')
    for (const other of ['https://example.test/cid:a', 'data:image/png;base64,AA', 'cid:', ''])
      expect(pictureId(other)).toBeNull()
  })

  it('matches pictures in the text to the files that came with it', () => {
    const body = email(
      `<IMG alt="a" SRC="cid:one@mail"><img src='cid:t%20wo@mail'><img src=cid:three@mail>
       <img src="cid:missing@mail"><td background="cid:four@mail">cid:five@mail`,
      [
        file('1', 'One@mail'),
        file('2', 't wo@mail'),
        file('3', 'three@mail', { contentType: 'application/octet-stream' }),
        file('4', 'four@mail'),
        file('5', 'five@mail'),
        file('6'),
      ],
    )
    expect(placed(body)).toEqual([
      ['one@mail', '1'],
      ['t wo@mail', '2'],
      ['three@mail', '3'],
    ])
    // What the text shows isn't listed again, and what it doesn't show still is.
    const { files, pictures } = sortFiles(body)
    expect(pictures.map(({ id }) => id)).toEqual(['4', '5', '6'])
    expect(files.map(({ id }) => id)).toEqual(['3'])
  })

  it('leaves out drawings, other files and very large pictures', () => {
    const body = email('<img src="cid:a"><img src="cid:b"><img src="cid:c">', [
      file('1', 'a', { contentType: 'image/svg+xml' }),
      file('2', 'b', { contentType: 'application/pdf' }),
      file('3', 'c', { size: 9_000_000 }),
    ])
    expect(placed(body)).toEqual([])
    expect(sortFiles(body).files.map(({ id }) => id)).toEqual(['2', '3'])
  })

  it('shows only data that really is a picture', () => {
    const png = btoa('\x89PNG\r\n\x1a\n')
    expect(pictureSource(png)).toBe(`data:image/png;base64,${png}`)
    expect(pictureSource(btoa('<svg onload="alert(1)">'))).toBeNull()
    expect(pictureSource(btoa('<html>'))).toBeNull()
    expect(pictureSource('%%%')).toBeNull()
  })

  it('loads only small pictures ahead of time', () => {
    const body = email('<img src="cid:a"><img src="cid:b"><img src="cid:c"><img src="cid:a">', [
      file('1', 'a', { size: 300_000 }),
      file('2', 'b', { size: 200_000 }),
      file('3', 'c', { size: 50_000 }),
    ])
    expect(picturesToPreload(body).map(({ id }) => id)).toEqual(['1', '3'])
  })
})
