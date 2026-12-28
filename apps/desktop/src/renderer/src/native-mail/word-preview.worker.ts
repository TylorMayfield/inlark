import mammoth from 'mammoth'

/** Matches what the email cleaner accepts, which also cleans this result. */
const maxPicture = 200_000
const maxPictures = 600_000

self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  try {
    let room = maxPictures
    const { value } = await mammoth.convertToHtml(
      { arrayBuffer: event.data },
      {
        externalFileAccess: false,
        convertImage: mammoth.images.imgElement(async (image) => {
          const data = await image.readAsBase64String()
          if (data.length > maxPicture || data.length > room) return { src: '', alt: '[Picture]' }
          room -= data.length
          return { src: `data:${image.contentType};base64,${data}` }
        }),
      },
    )
    self.postMessage(value)
  } catch {
    self.postMessage(null)
  }
}
