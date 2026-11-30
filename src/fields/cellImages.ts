import type { ArrayField, PayloadRequest } from 'payload'

/**
 * Up to three images on one cell of a table, and the checks that go with
 * them. Built as a function so each place that uses it gets its own copy of
 * the field, the same way the other shared field builders work.
 *
 * Nothing shows in the admin until an editor asks for an image: an empty
 * array renders as a single "Add Image" button, with no upload box, caption
 * box or anything else under it. Nothing here is required, so a table with
 * no images validates, saves and renders exactly as it did before.
 */

/** The most images one comparison table can hold, counting every cell. */
export const MAX_CELL_IMAGES_PER_TABLE = 24

/** The narrowest an image may be, measured on the stored file. */
export const MIN_CELL_IMAGE_WIDTH = 1200

/**
 * Types the media library stores without generating any sizes: a GIF is
 * skipped on purpose (Media.ts, skipResizeForGifs) and Sharp does not resize
 * an SVG. Either one would be served at full size in a 52px thumbnail.
 */
const UNSIZED_TYPES = new Set(['image/gif', 'image/svg+xml'])

export const cellImages = (name: string, label: string): ArrayField => ({
  name,
  type: 'array',
  label,
  labels: { singular: 'Image', plural: 'Images' },
  minRows: 0,
  maxRows: 3,
  admin: {
    initCollapsed: true,
    description:
      'Up to three screens for this cell. They appear under the cell text and open a gallery of every image in the table. Use PNG, JPEG or WebP at least 1200px wide.',
  },
  fields: [
    {
      name: 'media',
      type: 'upload',
      relationTo: 'media',
      label: 'Image',
      required: true,
    },
    {
      name: 'caption',
      type: 'text',
      label: 'Caption',
      maxLength: 120,
      admin: {
        description:
          'Only needed when the image\'s own alt text would read badly as a caption. Left empty, the gallery uses the alt text, then the row and column names.',
      },
    },
  ],
})

/* ------------------------------------------------------------------ checks */

type ImageEntry = { media?: unknown }
type CellEntry = { images?: unknown }
type RowEntry = { label?: string | null; cells?: unknown; labelImages?: unknown }

/** What a check needs to know about one stored file. */
type MediaFacts = { filename?: string | null; mimeType?: string | null; width?: number | null }

/** One image on the table, with the row it sits on. */
type Placed = { id: string | number | null; facts: MediaFacts | null; rowNumber: number; rowLabel: string }

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** A media value is either an id or, at depth, the document itself. */
const idOf = (media: unknown): string | number | null => {
  if (typeof media === 'string' || typeof media === 'number') return media
  if (media && typeof media === 'object') {
    const id = (media as { id?: unknown }).id
    if (typeof id === 'string' || typeof id === 'number') return id
  }
  return null
}

/** The facts already on the value, when it came back populated. */
const factsOf = (media: unknown): MediaFacts | null => {
  if (!media || typeof media !== 'object') return null
  const doc = media as MediaFacts
  return 'filename' in doc || 'mimeType' in doc || 'width' in doc ? doc : null
}

/**
 * Every image on the table in reading order: each row's label cell first,
 * then that row's cells left to right. The same order the gallery uses.
 */
const placedImages = (rows: unknown): Placed[] => {
  const out: Placed[] = []
  list(rows).forEach((raw, i) => {
    const row = (raw || {}) as RowEntry
    const rowNumber = i + 1
    const rowLabel = row.label?.trim() || ''
    const take = (images: unknown) => {
      for (const entry of list(images)) {
        const media = (entry as ImageEntry)?.media
        out.push({ id: idOf(media), facts: factsOf(media), rowNumber, rowLabel })
      }
    }
    take(row.labelImages)
    for (const cell of list(row.cells)) take((cell as CellEntry)?.images)
  })
  return out
}

/** "Row 3 (Bookings)", or just "Row 3" when the row has no name yet. */
const nameRow = (image: Placed) => `Row ${image.rowNumber}${image.rowLabel ? ` (${image.rowLabel})` : ''}`

const nameFile = (facts: MediaFacts | null) => facts?.filename?.trim() || 'that image'

/**
 * The image rules for a comparison table: how many, which types, how wide.
 * Returns an editor-facing message, or true.
 *
 * The widths and types live on the media documents, not on the block, so
 * the ids are read back in one query rather than one per image: 24 images
 * cost a single findByID-equivalent lookup, which is why this stays in the
 * field validator instead of a collection hook.
 */
export const validateCellImages = async (
  rows: unknown,
  req?: PayloadRequest,
): Promise<string | true> => {
  const images = placedImages(rows)
  if (!images.length) return true

  if (images.length > MAX_CELL_IMAGES_PER_TABLE) {
    const over = images.length - MAX_CELL_IMAGES_PER_TABLE
    return `This table has ${images.length} images, counting the ones on row names. A comparison table holds at most ${MAX_CELL_IMAGES_PER_TABLE}, so remove ${over}.`
  }

  const unknownIds = images.filter((im) => !im.facts && im.id !== null).map((im) => im.id!)
  if (unknownIds.length && req?.payload) {
    const found = await req.payload.find({
      collection: 'media',
      where: { id: { in: unknownIds } },
      limit: unknownIds.length,
      depth: 0,
      pagination: false,
      overrideAccess: true,
      req,
    })
    const byId = new Map(found.docs.map((doc) => [String(doc.id), doc as MediaFacts]))
    for (const image of images) {
      if (!image.facts && image.id !== null) image.facts = byId.get(String(image.id)) ?? null
    }
  }

  for (const image of images) {
    const { facts } = image
    if (!facts) continue
    const type = facts.mimeType?.toLowerCase().split(';')[0].trim()
    if (type && UNSIZED_TYPES.has(type)) {
      return `${nameRow(image)} uses ${nameFile(facts)}. The media library makes no smaller sizes for GIFs or SVGs, so one would be served at full size in a 52px thumbnail. Upload a PNG, JPEG or WebP instead.`
    }
    if (typeof facts.width === 'number' && facts.width > 0 && facts.width < MIN_CELL_IMAGE_WIDTH) {
      return `${nameRow(image)} uses ${nameFile(facts)}, which is ${facts.width}px wide. Images here need to be at least ${MIN_CELL_IMAGE_WIDTH}px wide, so they stay sharp opened in the gallery. Upload a larger version.`
    }
  }

  return true
}
