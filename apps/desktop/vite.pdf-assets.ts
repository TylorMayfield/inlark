import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

const folder = 'pdfjs/'

/**
 * Fonts, character maps and image decoders some PDFs need. PDF.js looks them up by name while
 * reading a file, so they keep their names and ship with the app instead of coming from a server.
 */
function assets(): Map<string, string> {
  const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
  const found = new Map<string, string>()
  for (const directory of ['cmaps', 'standard_fonts', 'wasm'])
    for (const name of readdirSync(join(root, directory)))
      // The app never runs a PDF's scripts, and its policy does not allow WebAssembly.
      if (!/quickjs|\.wasm$/i.test(name))
        found.set(`${folder}${directory}/${name}`, join(root, directory, name))
  return found
}

export function pdfAssets(): Plugin {
  return {
    name: 'pdf-assets',
    configureServer(server) {
      const files = assets()
      server.middlewares.use((request, response, next) => {
        const path = files.get((request.url ?? '').split('?')[0]!.slice(1))
        if (!path) return next()
        response.setHeader(
          'Content-Type',
          path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream',
        )
        response.end(readFileSync(path))
      })
    },
    generateBundle() {
      for (const [fileName, path] of assets())
        this.emitFile({ type: 'asset', fileName, source: readFileSync(path) })
    },
  }
}
