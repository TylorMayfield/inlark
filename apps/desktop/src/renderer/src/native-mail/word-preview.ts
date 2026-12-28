/** Word files are zip archives from outside, so they are unpacked off the main thread and given up on in time. */
export function wordHtml(bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./word-preview.worker.ts', import.meta.url), {
      type: 'module',
    })
    const stop = (html: string | null) => {
      window.clearTimeout(timer)
      worker.terminate()
      if (html === null) reject(new Error('This document could not be read.'))
      else resolve(html)
    }
    const timer = window.setTimeout(() => stop(null), 10_000)
    worker.onmessage = (event: MessageEvent<string | null>) => stop(event.data)
    worker.onerror = () => stop(null)
    const copy = bytes.slice().buffer
    worker.postMessage(copy, [copy])
  })
}
