import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { NativeMailBody, type MailPictures } from '../../NativeMailBody'
import type { NativeBody } from '../contracts'
import { messageText } from '../formatting'
import { pictureQuery, pictureSource, placedPictures } from '../placed-pictures'
import { useNativeMailServices } from '../runtime'

type Props = { accountId: string; emailId: string; body: NativeBody }

/** A Gmail message's text, with the pictures that were sent inside it. */
export function MessageText(props: Props) {
  if (placedPictures(props.body).size) return <TextWithPictures {...props} />
  return <NativeMailBody html={props.body.htmlBody} text={() => messageText(props.body)} />
}

/** A few at a time, so an email full of pictures doesn't hold up everything else. */
const atOnce = 3
function limited() {
  let running = 0
  const waiting: (() => void)[] = []
  return async <T,>(work: () => Promise<T>): Promise<T> => {
    if (running >= atOnce) await new Promise<void>((resolve) => waiting.push(resolve))
    else running++
    try {
      return await work()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}

function TextWithPictures({ accountId, emailId, body }: Props) {
  const { gmail } = useNativeMailServices()
  const client = useQueryClient()
  // A refresh in the background brings the same email again, which must not redraw it.
  const placed = placedPictures(body)
  const same = JSON.stringify([...placed].map(([id, file]) => [id, file.id]))
  const pictures = useMemo<MailPictures>(() => {
    const queue = limited()
    return {
      has: (id) => placed.has(id),
      load: (id) => {
        const file = placed.get(id)
        if (!file) return null
        const query = pictureQuery(gmail, accountId, emailId, file)
        const ready = client.getQueryData(query.queryKey)
        if (ready) return pictureSource(ready.base64)
        return queue(() => client.fetchQuery(query)).then(({ base64 }) => pictureSource(base64))
      },
    }
  }, [gmail, client, accountId, emailId, same])
  return <NativeMailBody html={body.htmlBody} text={() => messageText(body)} pictures={pictures} />
}
