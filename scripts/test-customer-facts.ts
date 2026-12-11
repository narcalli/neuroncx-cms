/**
 * Checks the Facts strip under a customer page's hero (the facts field) on
 * the local website. Creates test customers through the Local API, loads
 * their pages, checks the markup, and deletes them.
 *
 * - The strip shows the rows typed, in order, and only those: the City and
 *   Customer since fields of the profile do not add facts of their own.
 * - A number on its own gets commas (Indian grouping); a year and a value
 *   with words stay as typed.
 * - A row with no value is left out; with no rows the strip is not drawn.
 * - With Show real name off, a visitor reading the API never receives the
 *   rows, and cannot search by them.
 *
 * Usage (from neuroncx-cms, with the CMS on 3001 and the website on 3000):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/test-customer-facts.ts
 *
 * Local database only, because it creates and deletes records.
 */
import fs from 'fs'
import { getPayload } from 'payload'

import config from '../src/payload.config'

const SITE = (process.env.SITE_URL_FOR_TESTS || 'http://localhost:3000').replace(/\/$/, '')
const CMS = (process.env.CMS_URL_FOR_TESTS || 'http://localhost:3001').replace(/\/$/, '')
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

// Fresh slugs each run, so the website's data cache never answers with an earlier run.
const run = Date.now().toString(36)
const customer = (slug: string, facts: { label: string; value?: string }[], showName = true) => ({
  name: `ZT ${slug}`,
  anonymisedName: `A test organisation (${slug})`,
  slug,
  summary: 'What changed for them, in one line.',
  showName,
  hasOwnPage: showName,
  status: 'active',
  heroHeading: `Heading for ${slug}`,
  city: 'ZTCITY',
  since: 2020,
  facts,
  _status: 'published',
})

const created: string[] = []
const make = async (data: Record<string, unknown>) => {
  const doc = await payload.create({ collection: 'customers', data: data as never, overrideAccess: true, context: ctx })
  created.push(String(doc.id))
  return doc
}
const page = async (slug: string) => (await (await fetch(`${SITE}/customers/${slug}`)).text()).replace(/<!-- -->/g, '')
// The strip's rows as label=value, in order.
const stripOf = (html: string) => {
  const dl = /<dl class="ncx-cust__facts"[\s\S]*?<\/dl>/.exec(html)?.[0] || ''
  return [...dl.matchAll(/<dt[^>]*>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g)].map((m) => `${m[1]}=${m[2]}`)
}

try {
  out.push('Rows typed:')
  const slug = `zt-facts-${run}`
  await make(
    customer(slug, [
      { label: 'Contacts a day', value: '1200' },
      { label: 'Beds', value: '1500000' },
      { label: 'Founded', value: '2014' },
      { label: 'Pending', value: '' },
      { label: 'Sites', value: '10 branches' },
      { label: 'Ratio', value: '2.5' },
    ]),
  )
  const strip = stripOf(await page(slug))
  check(
    strip.join('|') === 'Contacts a day=1,200|Beds=15,00,000|Founded=2014|Sites=10 branches|Ratio=2.5',
    `the rows show in order, numbers with commas, a year and words as typed, the empty row left out (${strip.join(', ')})`,
  )
  check(!strip.some((r) => r.includes('ZTCITY')), 'the profile City does not add a fact of its own')

  out.push('No rows with a value:')
  const emptySlug = `zt-facts-empty-${run}`
  await make(customer(emptySlug, [{ label: 'Pending', value: '' }]))
  const emptyHtml = await page(emptySlug)
  check(emptyHtml.includes(`Heading for ${emptySlug}`) && !emptyHtml.includes('class="ncx-cust__facts"'), 'the page shows without the strip')

  out.push('Show real name off:')
  const hidden = await make(customer(`zt-facts-hidden-${run}`, [{ label: 'Beds', value: 'ZTHIDDENFACT' }], false))
  const api = await (await fetch(`${CMS}/api/customers/${hidden.id}?depth=0`)).json()
  check(api && api.id && !('facts' in api), 'a visitor reading the API does not receive the rows')
  const search = await (await fetch(`${CMS}/api/customers?where[facts.value][equals]=ZTHIDDENFACT&depth=0`)).json()
  check(search?.totalDocs === 0, 'a visitor searching by them finds nothing')
} finally {
  for (const docId of created.reverse()) await payload.delete({ collection: 'customers', id: docId, overrideAccess: true, context: ctx }).catch(() => {})
}

out.push(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
fs.writeSync(1, out.join('\n') + '\n')
process.exit(failures ? 1 : 0)
