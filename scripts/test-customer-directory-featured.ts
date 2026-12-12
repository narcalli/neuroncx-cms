/**
 * Checks the customer directory's Featured and grid layout and the customer's
 * Card colour on the local website. Creates test customers and a page with a
 * directory block through the Local API, loads the page, checks the markup,
 * and deletes them.
 *
 * - The featured card is the first customer with Featured ticked that has its
 *   own page: drawn once, wide, linked, with the card headline and only the
 *   figures that have a number in them; it is not repeated in the grid.
 * - The rest are photo cards. A customer's Card colour sets its placeholder;
 *   Automatic takes navy, slate and crimson in turn.
 * - A featured customer with Show real name off has no figures to show (the
 *   CMS drops them), so its card shows its outcome line.
 * - A sector filter pill is drawn for each sector.
 *
 * Picking a pill (which swaps in that sector's featured customer) happens in
 * the browser and is not run here.
 *
 * Usage (from neuroncx-cms, with the CMS on 3001 and the website on 3000):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/test-customer-directory-featured.ts
 *
 * Local database only, because it creates and deletes records.
 */
import fs from 'fs'
import { getPayload } from 'payload'

import config from '../src/payload.config'

const SITE = (process.env.SITE_URL_FOR_TESTS || 'http://localhost:3000').replace(/\/$/, '')
const out: string[] = []
let failures = 0
const check = (ok: boolean, what: string) => {
  if (!ok) failures++
  out.push(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`)
}

if (!/(localhost|127\.0\.0\.1)/.test(process.env.DATABASE_URL || '')) {
  fs.writeSync(1, 'Refusing to run: DATABASE_URL is not a local database.\n')
  process.exit(1)
}

const payload = await getPayload({ config })
const ctx = { disableRevalidate: true, skipRag: true }

const sectors = (await payload.find({ collection: 'sectors', limit: 2, depth: 0, overrideAccess: false })).docs
if (sectors.length < 2) {
  fs.writeSync(1, 'Needs at least two published sectors in the local database.\n')
  process.exit(1)
}
const [s1, s2] = sectors

const text = (t: string) => ({ type: 'text', version: 1, text: t, format: 0, detail: 0, mode: 'normal', style: '' })
const base = { version: 1, direction: 'ltr', format: '', indent: 0 }
const story = { root: { ...base, type: 'root', children: [{ ...base, type: 'paragraph', textFormat: 0, children: [text('Story text.')] }] } }

// Fresh slugs each run, so the website's data cache never answers with an earlier run.
const run = Date.now().toString(36)
const created: { collection: 'customers' | 'pages'; id: string }[] = []
const customer = async (key: string, data: Record<string, unknown>) => {
  const doc = await payload.create({
    collection: 'customers',
    data: {
      name: `ZT ${key} ${run}`,
      slug: `zt-dir-${key}-${run}`,
      anonymisedName: `A test organisation (${key})`,
      summary: `Summary of ${key}.`,
      status: 'active',
      showName: true,
      _status: 'published',
      ...data,
    } as never,
    overrideAccess: true,
    context: ctx,
  })
  created.push({ collection: 'customers', id: String(doc.id) })
  return doc
}

try {
  // Hand-picked customers keep the order they are added in; the featured one
  // is added second, so the card is not just the first in the list.
  const plain = await customer('plain', { sectors: [s1.id], cardTitle: 'ZT plain headline' })
  const star = await customer('star', {
    sectors: [s1.id],
    featured: true,
    slug: `zt-dir-star-${run}`,
    hasOwnPage: true,
    heroHeading: 'ZT star hero heading',
    cardTitle: 'ZT star headline',
    story,
    facts: [
      { label: 'Contacts a day', value: '1200' },
      { label: 'City', value: 'Bengaluru' },
      { label: 'Calls answered', value: '93%' },
      { label: 'Bookings', value: '159,000+' },
    ],
  })
  const teal = await customer('teal', { sectors: [s2.id], cardColour: 'teal' })
  const wash = await customer('wash', { sectors: [s2.id], cardColour: 'wash' })
  const hidden = await customer('hidden', {
    sectors: [s2.id],
    featured: true,
    showName: false,
    cardOutcome: 'ZT hidden outcome line',
    facts: [{ label: 'Calls', value: '42' }],
  })

  const slug = `zt-dir-page-${run}`
  const pageDoc = await payload.create({
    collection: 'pages',
    overrideAccess: true,
    context: ctx,
    data: {
      title: 'ZT directory page',
      slug,
      _status: 'published',
      hero: { type: 'none' },
      layout: [
        {
          blockType: 'customerDirectory',
          populateBy: 'selection',
          selectedDocs: [plain.id, star.id, teal.id, wash.id],
          layout: 'featured',
          showFilters: true,
        },
        {
          blockType: 'customerDirectory',
          populateBy: 'selection',
          selectedDocs: [teal.id, hidden.id],
          layout: 'featured',
          showFilters: false,
        },
      ],
    } as never,
  })
  created.push({ collection: 'pages', id: String(pageDoc.id) })

  const html = (await (await fetch(`${SITE}/${slug}`)).text()).replace(/<!-- -->/g, '')
  const sections = [...html.matchAll(/<section class="ncx-dir"[\s\S]*?(?=<section class="ncx-dir"|<\/main>)/g)].map((m) => m[0])
  check(sections.length === 2, `the page has the two directory blocks (${sections.length})`)
  const [first, second] = sections

  out.push('Featured card:')
  const fc = /<a[^>]*class="ncx-fc ncx-fc--link"[\s\S]*?<\/a>/.exec(first || '')?.[0] || ''
  check((first?.match(/class="ncx-fc[ "]/g) || []).length === 1, 'one featured card')
  check(fc.includes(`href="/customers/zt-dir-star-${run}"`), 'it is the Featured customer with its own page, linked to it, though not first in the list')
  check(fc.includes('ZT star headline') && !fc.includes('ZT star hero heading'), 'its headline is the card headline')
  const figs = [...fc.matchAll(/<b>([^<]*)<\/b><small>([^<]*)<\/small>/g)].map((m) => m[1])
  check(figs.join('|') === '1,200|93%|159,000+', `up to three figures, only those with a number, formatted (${figs.join(', ')})`)
  check(!(first || '').includes(`>ZT star headline</h3>`), 'the featured customer is not repeated in the grid')

  out.push('Photo cards and colours:')
  const cards = (first || '').match(/class="ncx-sc[ "]/g) || []
  check(cards.length === 3, `the other three are photo cards (${cards.length})`)
  check((first || '').includes('ncx-sc__photo ncx-sc__photo--teal'), 'Card colour Teal draws the teal placeholder')
  check((first || '').includes('ncx-sc__photo ncx-sc__photo--wash'), 'Card colour Wash draws the light placeholder')
  check((first || '').includes('ncx-sc__photo ncx-sc__photo--1'), 'Automatic draws navy first')
  const pills = [...(first || '').matchAll(/<button[^>]*aria-pressed[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])
  check(pills.join('|') === `All|${s1.name}|${s2.name}`, `a pill for each sector (${pills.join(', ')})`)

  out.push('A featured customer with Show real name off:')
  const hc = /<div class="ncx-fc"[\s\S]*?<\/div>\s*<\/span>\s*<\/div>|<div class="ncx-fc">[\s\S]*?(?=<ul class="ncx-dir__cards")/.exec(second || '')?.[0] || ''
  check(Boolean(hc) && hc.includes('A test organisation (hidden)'), 'it is featured, under its anonymised name, not as a link')
  check(hc.includes('ZT hidden outcome line') && !hc.includes('<b>42</b>'), 'no figures reach it; it shows its outcome line')
} finally {
  for (const c of created.reverse()) await payload.delete({ collection: c.collection, id: c.id, overrideAccess: true, context: ctx }).catch(() => {})
}

out.push(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
fs.writeSync(1, out.join('\n') + '\n')
process.exit(failures ? 1 : 0)
