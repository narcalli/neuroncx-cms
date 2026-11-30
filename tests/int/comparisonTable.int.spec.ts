import type { Field } from 'payload'
import { describe, expect, it } from 'vitest'

import { ComparisonTable, validateColumns, validateRows } from '@/blocks/ComparisonTable/config'
import { PAGE_LAYOUT_BLOCKS } from '@/blocks/pageLayoutBlocks'

/** Comparison table: fields, limits, guidance and the two table rules. */

const named = (fields: Field[], name: string): any => fields.find((f) => 'name' in f && f.name === name)
const flat = (fields: any[]): any[] => fields.flatMap((f) => (f.type === 'row' ? flat(f.fields) : [f]))
// What Payload hands a validator: the field's own settings, the block's data and a translator.
const t = (key: string, o?: { count?: number }) => `${key} ${o?.count ?? ''}`.trim()
const opts = (siblingData: object, field: object = { required: true, minRows: 2, maxRows: 10 }, req: object = { t }) =>
  ({ ...field, siblingData, req }) as never

describe('the block', () => {
  it('is comparisonTable, "Comparison table", in the Pages layout with the full Appearance set', () => {
    expect(ComparisonTable.slug).toBe('comparisonTable')
    expect(ComparisonTable.labels).toEqual({ singular: 'Comparison table', plural: 'Comparison tables' })
    const registered = PAGE_LAYOUT_BLOCKS.find((b) => b.slug === 'comparisonTable')!
    const appearance = registered.fields.at(-1) as any
    expect(appearance).toMatchObject({ type: 'collapsible', label: 'Appearance' })
    const names = JSON.stringify(appearance)
    for (const n of ['background', 'width', 'spacingTop', 'spacingBottom', 'align', 'hidden', 'htmlId']) expect(names, n).toContain(`"name":"${n}"`)
  })

  it('has its fields in order, with their limits', () => {
    expect(ComparisonTable.fields.map((f: any) => f.name)).toEqual([
      'eyebrow',
      'heading',
      'intro',
      'cta',
      'columns',
      'rowHeading',
      'rows',
      'footnote',
    ])
    expect(named(ComparisonTable.fields, 'eyebrow')).toMatchObject({ type: 'text', maxLength: 60 })
    expect(named(ComparisonTable.fields, 'heading')).toMatchObject({ type: 'text', maxLength: 140, required: true })
    expect(named(ComparisonTable.fields, 'intro')).toMatchObject({ type: 'textarea', maxLength: 300 })
    expect(named(ComparisonTable.fields, 'footnote')).toMatchObject({ type: 'text', maxLength: 160 })
  })

  it('takes 2 to 4 columns, each a label up to 40 and a highlight', () => {
    const columns = named(ComparisonTable.fields, 'columns')
    expect(columns).toMatchObject({ type: 'array', minRows: 2, maxRows: 4, required: true })
    const inner = flat(columns.fields)
    expect(inner.map((f) => f.name)).toEqual(['label', 'highlight'])
    expect(inner[0]).toMatchObject({ type: 'text', maxLength: 40, required: true })
    expect(inner[1]).toMatchObject({ type: 'checkbox' })
  })

  it('takes 2 to 24 rows, each a label up to 60 and cells of up to 140, with the editor guidance', () => {
    const rows = named(ComparisonTable.fields, 'rows')
    expect(rows).toMatchObject({ type: 'array', minRows: 2, maxRows: 24, required: true })
    expect(rows.admin.description).toBe(
      'Describe what each system typically covers, in plain words. No ticks or crosses, and no claims about a named product.',
    )
    expect(named(rows.fields, 'label')).toMatchObject({ type: 'text', maxLength: 60, required: true })
    const cells = named(rows.fields, 'cells')
    expect(cells.type).toBe('array')
    expect(cells.fields[0]).toMatchObject({ type: 'text', maxLength: 140 })
  })

  it('carries an images array on the row name and in every cell, with nothing in it required', () => {
    const rows = named(ComparisonTable.fields, 'rows')
    // Order matters in the admin: the row name, then its images, then the cells.
    expect(rows.fields.map((f: any) => f.name)).toEqual(['label', 'labelImages', 'cells'])
    const cells = named(rows.fields, 'cells')
    expect(cells.fields.map((f: any) => f.name)).toEqual(['text', 'images'])

    for (const images of [named(rows.fields, 'labelImages'), named(cells.fields, 'images')]) {
      expect(images).toMatchObject({ type: 'array', minRows: 0, maxRows: 3 })
      expect(images.required).toBeFalsy()
      expect(images.labels).toEqual({ singular: 'Image', plural: 'Images' })
      expect(images.admin).toMatchObject({ initCollapsed: true })
      // The rules are in the guidance, so an editor reads them before
      // uploading rather than meeting them as an error at publish.
      expect(images.admin.description).toBe(
        'Up to three screens for this cell. They appear under the cell text and open a gallery of every image in the table. Use PNG, JPEG or WebP at least 1200px wide.',
      )
      expect(images.fields.map((f: any) => f.name)).toEqual(['media', 'caption'])
      expect(named(images.fields, 'media')).toMatchObject({ type: 'upload', relationTo: 'media', required: true })
      expect(named(images.fields, 'caption')).toMatchObject({ type: 'text', maxLength: 120 })
      expect(named(images.fields, 'caption').required).toBeFalsy()
    }
  })
})

describe('the rules', () => {
  const cols = (...hl: boolean[]) => hl.map((highlight, i) => ({ label: `System ${i + 1}`, highlight }))
  const cells = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `cell ${i + 1}` }))

  it('allows at most one highlighted column', () => {
    expect(validateColumns(cols(true, false, false), opts({}))).toBe(true)
    expect(validateColumns(cols(false, false), opts({}))).toBe(true)
    expect(validateColumns(cols(true, false, true), opts({}))).toBe(
      'Only one column can be highlighted. Columns 1 and 3 are highlighted: untick all but one.',
    )
  })

  it('needs one cell per column in every row, and names the row that is off', async () => {
    const columns = cols(true, false, false)
    expect(await validateRows([{ label: 'Price', cells: cells(3) }, { label: 'Setup', cells: cells(3) }], opts({ columns }))).toBe(true)
    expect(await validateRows([{ label: 'Price', cells: cells(3) }, { label: 'Setup', cells: cells(2) }], opts({ columns }))).toBe(
      'Row 2 (Setup) has 2 cells, but the table has 3 columns. Give each row one cell per column, in column order.',
    )
    expect(await validateRows([{ label: 'Price' }, { label: 'Setup', cells: cells(3) }], opts({ columns }))).toMatch(/^Row 1 \(Price\) has 0 cells/)
  })

  it('still applies the standard checks: required, fewest and most rows', async () => {
    const columns = cols(true, false)
    const limits = { required: true, minRows: 2, maxRows: 4 }
    expect(validateColumns(cols(true), opts({}, limits))).toBe('validation:requiresAtLeast 2')
    expect(validateColumns(cols(true, false, false, false, false), opts({}, limits))).toBe('validation:requiresNoMoreThan 4')
    expect(validateColumns(undefined as never, opts({}, limits))).toBe('validation:requiresAtLeast 2')
    expect(await validateRows([{ label: 'Price', cells: cells(2) }], opts({ columns }))).toBe('validation:requiresAtLeast 2')
    expect(await validateRows(11 as never, opts({ columns }))).toBe('validation:requiresNoMoreThan 10')
  })

  it('reads the rows from the block when the admin passes only a count', async () => {
    const columns = cols(false, true)
    expect(validateColumns(2 as never, opts({ columns: cols(true, true) }))).toMatch(/Columns 1 and 2/)
    const rows = [{ label: 'Price', cells: cells(1) }, { label: 'Setup', cells: cells(2) }]
    expect(await validateRows(2 as never, opts({ columns, rows }))).toMatch(/^Row 1 \(Price\) has 1 cell,/)
    // Without the rows to look at, the check is left to the save on the server.
    expect(await validateRows(2 as never, opts({ columns }))).toBe(true)
  })
})

describe('the image rules', () => {
  const columns = [
    { label: 'NeuronCx', highlight: true },
    { label: 'A classic CRM', highlight: false },
  ]
  const limits = { required: true, minRows: 2, maxRows: 24 }
  /** A row whose label cell and cells carry the given numbers of images. */
  const row = (label: string, onLabel: number, perCell: number[], media: unknown = { id: 'ok' }) => ({
    label,
    labelImages: Array.from({ length: onLabel }, () => ({ media })),
    cells: perCell.map((n, i) => ({ text: `cell ${i + 1}`, images: Array.from({ length: n }, () => ({ media })) })),
  })
  /** A stand-in for the media collection, so only the ids in play are read. */
  const library = (docs: { id: string; filename: string; mimeType: string; width: number }[]) => ({
    t,
    payload: {
      find: async ({ where }: any) => ({
        docs: docs.filter((d) => (where.id.in as unknown[]).map(String).includes(d.id)),
      }),
    },
  })

  it('leaves a table with no images alone, and reads nothing from the media library', async () => {
    let reads = 0
    const counting = { t, payload: { find: async () => { reads += 1; return { docs: [] } } } }
    const rows = [row('Price', 0, [0, 0]), row('Setup', 0, [0, 0])]
    expect(await validateRows(rows, opts({ columns, rows }, limits, counting))).toBe(true)
    expect(reads).toBe(0)
  })

  it('allows up to 24 images and says how many it found above that', async () => {
    // Three on the row name plus three in each of two cells: nine per row.
    const ok = Array.from({ length: 2 }, (_, i) => row(`Row ${i + 1}`, 3, [3, 3]))
    expect(await validateRows(ok, opts({ columns, rows: ok }, limits, library([{ id: 'ok', filename: 'a.png', mimeType: 'image/png', width: 1600 }])))).toBe(true)

    const over = Array.from({ length: 3 }, (_, i) => row(`Row ${i + 1}`, 3, [3, 3]))
    expect(await validateRows(over, opts({ columns, rows: over }, limits))).toBe(
      'This table has 27 images, counting the ones on row names. A comparison table holds at most 24, so remove 3.',
    )
  })

  it('refuses a GIF or an SVG, naming the row and the file', async () => {
    const gif = [row('Price', 0, [1, 0], { id: 'g' }), row('Setup', 0, [0, 0])]
    expect(await validateRows(gif, opts({ columns, rows: gif }, limits, library([{ id: 'g', filename: 'loop.gif', mimeType: 'image/gif', width: 1600 }])))).toBe(
      'Row 1 (Price) uses loop.gif. The media library makes no smaller sizes for GIFs or SVGs, so one would be served at full size in a 52px thumbnail. Upload a PNG, JPEG or WebP instead.',
    )
    const svg = [row('Price', 0, [0, 0]), row('Setup', 1, [0, 0], { id: 's' })]
    expect(await validateRows(svg, opts({ columns, rows: svg }, limits, library([{ id: 's', filename: 'mark.svg', mimeType: 'image/svg+xml', width: 1600 }])))).toMatch(
      /^Row 2 \(Setup\) uses mark\.svg\./,
    )
  })

  it('refuses an image under 1200px wide, naming the row, the file and the width', async () => {
    const rows = [row('Price', 0, [0, 0]), row('Setup', 0, [0, 1], { id: 'small' })]
    expect(await validateRows(rows, opts({ columns, rows }, limits, library([{ id: 'small', filename: 'shot.png', mimeType: 'image/png', width: 900 }])))).toBe(
      'Row 2 (Setup) uses shot.png, which is 900px wide. Images here need to be at least 1200px wide, so they stay sharp opened in the gallery. Upload a larger version.',
    )
  })

  it('reads every image in one query, and judges a populated image without a query at all', async () => {
    let calls = 0
    const once = {
      t,
      payload: {
        find: async () => {
          calls += 1
          return { docs: [{ id: 'ok', filename: 'a.png', mimeType: 'image/png', width: 1600 }] }
        },
      },
    }
    const rows = [row('Price', 3, [3, 3]), row('Setup', 3, [3, 3])]
    expect(await validateRows(rows, opts({ columns, rows }, limits, once))).toBe(true)
    expect(calls).toBe(1)

    // At depth the upload comes back as the document itself, nothing to read.
    const inline = [row('Price', 1, [0, 0], { id: 'x', filename: 'wide.gif', mimeType: 'image/gif', width: 1600 }), row('Setup', 0, [0, 0])]
    expect(await validateRows(inline, opts({ columns, rows: inline }, limits, { t }))).toMatch(/^Row 1 \(Price\) uses wide\.gif\./)
  })
})
