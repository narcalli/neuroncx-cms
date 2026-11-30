import type { ArrayFieldValidation, Block, Field } from 'payload'
import { array } from 'payload/shared'

import { cellImages, validateCellImages } from '@/fields/cellImages'
import { optionalCta } from '@/fields/optionalCta'

type Column = { label?: string | null; highlight?: boolean | null }
type Row = { label?: string | null; cells?: unknown[] | null }

/**
 * An array field's rows. On the server a validator gets the rows themselves;
 * in the admin it may get only how many there are, so the rows are read from
 * the block's data instead.
 */
const rowsOf = <T>(value: unknown, sibling: unknown): T[] | null =>
  Array.isArray(value) ? (value as T[]) : Array.isArray(sibling) ? (sibling as T[]) : null

/**
 * A custom validate replaces Payload's own, so each rule below runs the
 * standard array check first (required, fewest and most rows).
 */

/** At most one column highlighted. */
export const validateColumns: ArrayFieldValidation = (value, options) => {
  const base = array(value, options)
  if (base !== true) return base
  const { siblingData } = options
  const columns = rowsOf<Column>(value, (siblingData as { columns?: unknown })?.columns)
  if (!columns) return true
  const lit = columns.map((c, i) => (c?.highlight ? i + 1 : 0)).filter(Boolean)
  if (lit.length > 1) {
    return `Only one column can be highlighted. Columns ${lit.join(' and ')} are highlighted: untick all but one.`
  }
  return true
}

/**
 * Each row has exactly one cell per column. The message names the row.
 *
 * Then the image rules, which live here because every image on the table
 * hangs off a row: on the row name cell or on one of its cells. They read
 * the media documents, so this validator is async.
 */
export const validateRows: ArrayFieldValidation = async (value, options) => {
  const base = array(value, options)
  if (base !== true) return base
  const { siblingData } = options
  const data = siblingData as { columns?: unknown; rows?: unknown } | undefined
  const rows = rowsOf<Row>(value, data?.rows)
  if (!rows) return true
  const columns = Array.isArray(data?.columns) ? data.columns.length : null
  if (columns !== null) {
    for (const [i, row] of rows.entries()) {
      const cells = Array.isArray(row?.cells) ? row.cells.length : 0
      if (cells !== columns) {
        const name = row?.label?.trim() ? ` (${row.label.trim()})` : ''
        return `Row ${i + 1}${name} has ${cells} ${cells === 1 ? 'cell' : 'cells'}, but the table has ${columns} columns. Give each row one cell per column, in column order.`
      }
    }
  }
  return await validateCellImages(rows, options.req)
}

/**
 * The button under the intro: the hero blocks' own button field, so an
 * internal link is a real reference to the page rather than an address
 * typed out, and a renamed page keeps working. Leaving the button text
 * empty shows no button at all.
 *
 * Its look is the editor's, since this button sits above the table as a
 * way out to a sister comparison rather than as the page's main action.
 */
const ctaBase = optionalCta('cta', 'Button under the intro (optional)')
const ctaField: Field = {
  ...ctaBase,
  admin: {
    ...ctaBase.admin,
    description: 'Optional. Sends the reader to another comparison. Leave the button text empty to show no button.',
  },
  fields: [
    ...ctaBase.fields,
    {
      name: 'appearance',
      type: 'select',
      label: 'Look',
      defaultValue: 'outline',
      options: [
        { label: 'Outline (quieter, sits beside the main call to action)', value: 'outline' },
        { label: 'Solid crimson (the same weight as Book a demo)', value: 'solid' },
      ],
      admin: {
        description: 'Outline keeps the page\'s main call to action the loudest thing on it.',
      },
    },
  ],
}

/**
 * Comparison table: NeuronCx beside other types of system, on one page. A
 * real table: column labels across the top (one column can be highlighted,
 * usually NeuronCx), a row label down the side, and plain-word cells. On
 * phones the table scrolls sideways with the row labels pinned on the left.
 */
export const ComparisonTable: Block = {
  slug: 'comparisonTable',
  interfaceName: 'ComparisonTableBlock',
  labels: { singular: 'Comparison table', plural: 'Comparison tables' },
  fields: [
    { name: 'eyebrow', type: 'text', label: 'Eyebrow', maxLength: 60, admin: { description: 'Optional. The small line above the heading.' } },
    { name: 'heading', type: 'text', label: 'Heading', required: true, maxLength: 140 },
    { name: 'intro', type: 'textarea', label: 'Intro', maxLength: 300, admin: { description: 'Optional. One or two sentences under the heading.' } },
    ctaField,
    {
      name: 'columns',
      type: 'array',
      label: 'Columns',
      labels: { singular: 'Column', plural: 'Columns' },
      required: true,
      minRows: 2,
      maxRows: 4,
      validate: validateColumns,
      admin: {
        description: 'The systems being compared, left to right. Highlight one column at most, usually NeuronCx.',
      },
      fields: [
        {
          type: 'row',
          fields: [
            { name: 'label', type: 'text', label: 'Column label', required: true, maxLength: 40, admin: { width: '70%' } },
            { name: 'highlight', type: 'checkbox', label: 'Highlight this column', defaultValue: false, admin: { width: '30%', style: { alignSelf: 'flex-end' } } },
          ],
        },
      ],
    },
    {
      name: 'rowHeading',
      type: 'text',
      label: 'Heading above the row names (optional)',
      maxLength: 40,
      admin: {
        description:
          'Shown in the empty top-left corner of the table, above the row names, e.g. "Capability". Leave empty to show nothing there.',
      },
    },
    {
      name: 'rows',
      type: 'array',
      label: 'Rows',
      labels: { singular: 'Row', plural: 'Rows' },
      required: true,
      minRows: 2,
      maxRows: 24,
      validate: validateRows,
      admin: {
        description: 'Describe what each system typically covers, in plain words. No ticks or crosses, and no claims about a named product.',
      },
      fields: [
        { name: 'label', type: 'text', label: 'Row label', required: true, maxLength: 60 },
        cellImages('labelImages', 'Images on the row name'),
        {
          name: 'cells',
          type: 'array',
          label: 'Cells',
          labels: { singular: 'Cell', plural: 'Cells' },
          maxRows: 4,
          admin: { description: 'One cell per column, in the same order as the columns.' },
          fields: [
            { name: 'text', type: 'text', label: 'Cell', maxLength: 140 },
            cellImages('images', 'Images in this cell'),
          ],
        },
      ],
    },
    { name: 'footnote', type: 'text', label: 'Footnote', maxLength: 160, admin: { description: 'Optional. A short note under the table.' } },
  ],
}
