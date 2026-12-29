import type { IMAGE_TYPES } from './collections/submissionFiles'

export type ImageType = (typeof IMAGE_TYPES)[number]

const EXTENSION: Record<ImageType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
}

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))

/** AVIF is an ISO media file whose ftyp box names avif or avis, as its brand or a compatible one. */
const isAvif = (bytes: Uint8Array): boolean => {
  if (bytes.length < 16 || ascii(bytes, 4, 8) !== 'ftyp') return false
  const boxSize = (bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]
  const end = Math.min(boxSize > 0 ? boxSize : 32, bytes.length)
  for (let at = 8; at + 4 <= end; at += 4) {
    if (at === 12) continue // the minor version, not a brand
    const brand = ascii(bytes, at, at + 4)
    if (brand === 'avif' || brand === 'avis') return true
  }
  return false
}

/**
 * The image type from the file's own bytes, whatever its name or the type the
 * sender claimed: a renamed SVG, GIF or video is not an image here. Payload
 * checks the bytes again when it saves (upload.mimeTypes).
 */
export const detectImageType = (bytes: Uint8Array): ImageType | null => {
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG' && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a)
    return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp'
  if (isAvif(bytes)) return 'image/avif'
  return null
}

export const extensionFor = (type: ImageType): string => EXTENSION[type]
