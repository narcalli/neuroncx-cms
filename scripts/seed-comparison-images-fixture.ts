/**
 * Creates (or refreshes) the DRAFT fixture the website's comparison table
 * image tests run against: slug `comparison-images-fixture`.
 * Never publishes - always writes _status: 'draft'.
 *
 * Everything it needs it makes itself: the screens are drawn with sharp, so
 * the fixture does not depend on any file on disk or on anything an editor
 * has seeded by hand. Running it twice leaves the same page and the same
 * media behind.
 *
 * Usage (from neuroncx-cms):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/seed-comparison-images-fixture.ts
 *
 * Runs only against a database on this machine. Add --remote to run it
 * anywhere else; it says which database first.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import sharp from 'sharp'
import { getPayload } from 'payload'

import config from '../src/payload.config'

const say = (s: string) => fs.writeSync(1, s + '\n')
const url = process.env.DATABASE_URL || ''
const host = url.replace(/^mongodb(\+srv)?:\/\/([^@/]*@)?([^/?]+).*$/, '$3')
const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)

say(`Database: ${host || '(DATABASE_URL not set)'}`)
if (!local && !process.argv.includes('--remote')) {
  say('Refusing to run: this database is not on this machine. Add --remote to run it anyway.')
  process.exit(1)
}

export const FIXTURE_SLUG = 'comparison-images-fixture'

/** Exactly 120 characters, the field's limit, to size the caption box at its worst. */
const LONG_CAPTION =
  'A caption at the full hundred and twenty characters, long enough that it wraps onto a second line in the gallery, below.'

/** The screens the fixture needs: a name, a colour, and how wide to draw it. */
const SCREENS: { key: string; rgb: { r: number; g: number; b: number }; width: number; alt: string }[] = [
  { key: 'row', rgb: { r: 90, g: 99, b: 121 }, width: 1600, alt: 'Lead queue, routed by skill and presence' },
  { key: 'one', rgb: { r: 26, g: 32, b: 53 }, width: 1600, alt: 'Walk-in lead form' },
  { key: 'two', rgb: { r: 19, g: 107, b: 116 }, width: 1600, alt: 'Two possible matches side by side' },
  { key: 'three', rgb: { r: 198, g: 40, b: 40 }, width: 1600, alt: 'Merged record' },
  { key: 'mid', rgb: { r: 60, g: 80, b: 140 }, width: 1600, alt: 'Imported list' },
  // No alt at all, so the gallery has to fall back to the row and column.
  { key: 'nocap', rgb: { r: 120, g: 70, b: 150 }, width: 1600, alt: '' },
  // In the 1200 to 1600 band: too narrow for stack1600, so the gallery has
  // to fall back to large (1400).
  { key: 'band', rgb: { r: 30, g: 120, b: 69 }, width: 1500, alt: 'Reports, fifteen hundred wide' },
]

const draw = async (file: string, width: number, rgb: { r: number; g: number; b: number }) => {
  const height = Math.round((width / 16) * 10)
  await sharp({ create: { width, height, channels: 3, background: rgb } })
    .composite([
      {
        input: {
          create: {
            width: Math.round(width * 0.6),
            height: Math.round(height * 0.12),
            channels: 3,
            background: { r: 255, g: 255, b: 255 },
          },
        },
        top: Math.round(height * 0.2),
        left: Math.round(width * 0.1),
      },
    ])
    .png()
    .toFile(file)
}

const main = async () => {
  const payload = await getPayload({ config })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmp-fixture-'))

  /** One screen in the media library, made once and reused after that. */
  const screen = async (key: string, width: number, rgb: { r: number; g: number; b: number }, alt: string) => {
    const base = `cmp-fixture-${key}`
    const found = await payload.find({
      collection: 'media',
      where: { filename: { like: base } },
      limit: 1,
      overrideAccess: true,
    })
    if (found.docs[0]) return found.docs[0]
    const file = path.join(dir, `${base}.png`)
    await draw(file, width, rgb)
    return await payload.create({ collection: 'media', data: { alt }, filePath: file, overrideAccess: true })
  }

  const media: Record<string, { id: string | number }> = {}
  for (const s of SCREENS) {
    media[s.key] = await screen(s.key, s.width, s.rgb, s.alt)
    say(`media ${s.key}: ${media[s.key].id}`)
  }
  fs.rmSync(dir, { recursive: true, force: true })

  const img = (key: string, caption?: string) => ({ media: media[key].id, ...(caption ? { caption } : {}) })

  const table = {
    blockType: 'comparisonTable',
    eyebrow: 'How it compares',
    heading: 'NeuronCx and the systems you might use instead',
    intro: 'What each kind of system typically covers.',
    rowHeading: 'Capability',
    columns: [
      { label: 'NeuronCx', highlight: true },
      { label: 'A classic CRM', highlight: false },
      { label: 'A chatbot tool', highlight: false },
    ],
    rows: [
      {
        label: 'Enquiry and lead management',
        // A screen on the row name, which lives in the pinned column.
        labelImages: [img('row', 'Lead queue, routed by skill and presence.')],
        cells: [
          // Three in one cell, for opening the gallery on the second.
          {
            text: 'The walk-in lead form checks past transactions and merges duplicates.',
            images: [img('one', 'Walk-in lead form, checked against past visits.'), img('two', 'Two possible matches held side by side.'), img('three', 'The merged record.')],
          },
          { text: 'Lists and imports. Duplicates found later.', images: [img('mid', 'An imported list.')] },
          { text: 'Not its job. Every contact becomes a ticket.' },
        ],
      },
      {
        label: 'Bookings, carts and orders',
        cells: [
          // No caption, and the file has no alt either.
          { text: 'Many carts on one transaction.', images: [img('nocap')] },
          { text: 'One booking record.' },
          { text: 'A ticket with a note.' },
        ],
      },
      {
        label: 'Reports and analytics',
        cells: [
          { text: 'One filter serves reports, segments and campaigns.', images: [img('band', LONG_CAPTION)] },
          { text: 'Reports per system, joined by hand.' },
          { text: 'Ticket reports.' },
        ],
      },
    ],
    footnote: 'Typical setups, not named products.',
  }

  // A second table on the same page with no screens at all, so a test can
  // check that one is left exactly as it was.
  const plainTable = {
    blockType: 'comparisonTable',
    heading: 'A table with no screens',
    columns: [
      { label: 'NeuronCx', highlight: true },
      { label: 'A classic CRM', highlight: false },
      { label: 'A chatbot tool', highlight: false },
    ],
    rows: [
      { label: 'Customer record', cells: [{ text: 'One record' }, { text: 'Contacts' }, { text: 'Chat only' }] },
      { label: 'Follow-up', cells: [{ text: 'Agents' }, { text: 'Tasks' }, { text: 'None' }] },
    ],
  }

  const data = {
    title: 'Comparison table images fixture',
    slug: FIXTURE_SLUG,
    hero: { type: 'none' },
    layout: [table, plainTable],
    _status: 'draft' as const,
  }

  const found = await payload.find({
    collection: 'pages',
    where: { slug: { equals: FIXTURE_SLUG } },
    limit: 1,
    draft: true,
    overrideAccess: true,
  })

  // The blocks are plain objects here, so the generated union is widened
  // away; the same cast the other seed scripts use.
  const page = found.docs[0]
    ? await payload.update({ collection: 'pages', id: found.docs[0].id, data: data as never, draft: true, overrideAccess: true })
    : await payload.create({ collection: 'pages', data: data as never, draft: true, overrideAccess: true })

  say(`DRAFT page ${page.id} slug=${page.slug} status=${(page as { _status?: string })._status}`)
  say('SEEDED')
}

main()
  .then(() => {
    // The Payload client holds the database connection open, so nothing
    // would end the process on its own.
    process.exit(0)
  })
  .catch((err) => {
    say(`FAILED: ${(err as Error).stack || err}`)
    process.exit(1)
  })
