import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerSrc from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { useEffect, useRef, useState } from 'react'

GlobalWorkerOptions.workerSrc = workerSrc
const assets = (name: string) => new URL(`pdfjs/${name}/`, document.baseURI).href
const maxPixels = 12_000_000

/**
 * Draws the pages as pictures. Links, forms and scripts in the file are never created, and
 * everything PDF.js needs comes with the app.
 */
export default function PdfPreview({
  bytes,
  failed,
}: {
  bytes: Uint8Array
  failed: (reason?: string) => void
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [shape, setShape] = useState(1.414)
  const fail = useRef(failed)
  fail.current = failed
  useEffect(() => {
    let active = true
    const task = getDocument({
      // PDF.js takes the buffer it is given, and the file may still be saved.
      data: bytes.slice(),
      cMapUrl: assets('cmaps'),
      standardFontDataUrl: assets('standard_fonts'),
      wasmUrl: assets('wasm'),
      useWasm: false,
      useWorkerFetch: false,
      enableXfa: false,
      verbosity: 0,
    })
    task.promise
      .then(async (document) => {
        const { width, height } = (await document.getPage(1)).getViewport({ scale: 1 })
        if (!active) return
        setShape(height / width)
        setPdf(document)
      })
      .catch((cause: unknown) => {
        if (!active) return
        fail.current(
          (cause as Error)?.name === 'PasswordException'
            ? 'This PDF is protected with a password. Save it to open it in another app.'
            : undefined,
        )
      })
    return () => {
      active = false
      void task.destroy()
    }
  }, [bytes])
  if (!pdf) return <p className="preview-status">Opening…</p>
  return (
    <div className="preview-pages">
      {Array.from({ length: pdf.numPages }, (_, index) => (
        <PdfPage key={index} pdf={pdf} number={index + 1} shape={shape} />
      ))}
    </div>
  )
}

/** Holds its place in the scroll, and is only drawn while it is near the screen. */
function PdfPage({ pdf, number, shape }: { pdf: PDFDocumentProxy; number: number; shape: number }) {
  const holder = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  const [ratio, setRatio] = useState(shape)
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), {
      root: holder.current!.closest('.preview-body'),
      rootMargin: '800px 0px',
    })
    observer.observe(holder.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!near) return
    let active = true
    let cancel: (() => void) | undefined
    void (async () => {
      const page = await pdf.getPage(number)
      if (!active || !canvas.current) return
      const size = page.getViewport({ scale: 1 })
      setRatio(size.height / size.width)
      const wanted =
        (holder.current!.clientWidth / size.width) * Math.min(window.devicePixelRatio || 1, 2)
      const scale = Math.min(wanted, Math.sqrt(maxPixels / (size.width * size.height)))
      const viewport = page.getViewport({ scale })
      canvas.current.width = Math.max(1, Math.floor(viewport.width))
      canvas.current.height = Math.max(1, Math.floor(viewport.height))
      const drawing = page.render({ canvas: canvas.current, viewport })
      cancel = () => drawing.cancel()
      await drawing.promise
    })().catch(() => {
      if (active) setBroken(true)
    })
    return () => {
      active = false
      cancel?.()
    }
  }, [near, number, pdf])
  return (
    <div ref={holder} className="preview-page" style={{ aspectRatio: `1 / ${ratio}` }}>
      {near && <canvas ref={canvas} role="img" aria-label={`Page ${number} of ${pdf.numPages}`} />}
      {broken && <p className="preview-status">This page couldn’t be drawn.</p>}
    </div>
  )
}
