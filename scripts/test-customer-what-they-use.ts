/**
 * Checks the "What they use" section settings on a customer's own page (the
 * whatTheyUse group) on the local website. Creates test customers through
 * the Local API, loads their pages, checks the markup, and deletes them.
 *
 * - Filled in: the eyebrow, heading, Products heading and Integrations
 *   heading are the ones typed.
 * - Left empty: no eyebrow, and the headings What they use, Products and
 *   Integrations.
 * - Switched off: no section, though the customer has products and
 *   integrations.
 * - With Show real name off, a visitor reading the API never receives the
 *   group, and cannot search by it.
 *
 * Usage (from neuroncx-cms, with the CMS on 3001 and the website on 3000):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/test-customer-what-they-use.ts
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

const text = (t: string) => ({ type: 'text', version: 1, text: t, format: 0, detail: 0, mode: 'normal', style: '' })
const base = { version: 1, direction: 'ltr', format: '', indent: 0 }
const story = {
  root: { ...base, type: 'root', children: [{ ...base, type: 'paragraph', textFormat: 0, children: [text('Story text.')] }] },
}

// One of each that a visitor can read, so the page can show it.
const visible = { overrideAccess: false, limit: 1, depth: 0 } as const
const [product] = (await payload.find({ collection: 'products', ...visible })).docs
const [integration] = (await payload.find({ collection: 'integrations', ...visible })).docs
if (!product || !integration) {
  fs.writeSync(1, 'Needs at least one product and one integration in the local database.\n')
  process.exit(1)
}

const customer = (slug: string, whatTheyUse?: Record<string, unknown>, showName = true) => ({
  name: `ZT ${slug}`,
  anonymisedName: `A test organisation (${slug})`,
  slug,
  summary: 'What changed for them, in one line.',
  showName,
  hasOwnPage: showName,
  status: 'active',
  heroHeading: `Heading for ${slug}`,
  story,
  products: [product.id],
  integrations: [integration.id],
  ...(whatTheyUse ? { whatTheyUse } : {}),
  _status: 'published',
})

// Fresh slugs each run, so the website's data cache never answers with an earlier run.
const run = Date.now().toString(36)
const created: string[] = []
const make = async (data: Record<string, unknown>) => {
  const doc = await payload.create({ collection: 'customers', data: data as never, overrideAccess: true, context: ctx })
  created.push(String(doc.id))
  return doc
}
// The section's markup, without style blocks and React's text markers.
const usesOf = async (slug: string) => {
  const html = await (await fetch(`${SITE}/customers/${slug}`)).text()
  return (/<section class="ncx-cust__uses"[\s\S]*?<\/section>\s*<\/div>\s*<\/section>/.exec(html)?.[0] || '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<!-- -->/g, '')
}
// The visible words of the section's H2, which SplitHeading may split into spans.
const h2Of = (section: string) =>
  (/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(section)?.[1] || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
const h3s = (section: string) => [...section.matchAll(/<h3>([^<]*)<\/h3>/g)].map((m) => m[1])

try {
  out.push('Filled in:')
  await make(customer(`zt-uses-custom-${run}`, {
    show: true,
    eyebrow: 'Stack deployed',
    heading: 'The tools behind it',
    productsHeading: 'Modules',
    integrationsHeading: 'Connected systems',
  }))
  const custom = await usesOf(`zt-uses-custom-${run}`)
  check(/<p class="ncx-cust__uses-eyebrow">Stack deployed<\/p>/.test(custom), 'the eyebrow shows')
  check(h2Of(custom) === 'The tools behind it', `the heading is the one typed (${h2Of(custom)})`)
  check(h3s(custom).join('|') === 'Modules|Connected systems', `the group headings are the ones typed (${h3s(custom).join(', ')})`)

  out.push('Left empty:')
  await make(customer(`zt-uses-default-${run}`))
  const plain = await usesOf(`zt-uses-default-${run}`)
  check(Boolean(plain) && !plain.includes('ncx-cust__uses-eyebrow'), 'the section shows, with no eyebrow')
  check(h2Of(plain) === 'What they use', `the heading is What they use (${h2Of(plain)})`)
  check(h3s(plain).join('|') === 'Products|Integrations', `the group headings are Products and Integrations (${h3s(plain).join(', ')})`)

  out.push('Switched off:')
  await make(customer(`zt-uses-off-${run}`, { show: false, heading: 'Never shown' }))
  const offHtml = await (await fetch(`${SITE}/customers/zt-uses-off-${run}`)).text()
  check(offHtml.includes(`Heading for zt-uses-off-${run}`) && !offHtml.includes('class="ncx-cust__uses"'), 'the page shows without the section')

  out.push('Show real name off:')
  const hidden = await make(customer(`zt-uses-hidden-${run}`, { heading: 'ZTHIDDENHEADING' }, false))
  const api = await (await fetch(`${CMS}/api/customers/${hidden.id}?depth=0`)).json()
  check(api && api.id && !('whatTheyUse' in api), 'a visitor reading the API does not receive the group')
  const search = await (await fetch(`${CMS}/api/customers?where[whatTheyUse.heading][equals]=ZTHIDDENHEADING&depth=0`)).json()
  check(search?.totalDocs === 0, 'a visitor searching by it finds nothing')
} finally {
  for (const docId of created.reverse()) await payload.delete({ collection: 'customers', id: docId, overrideAccess: true, context: ctx }).catch(() => {})
}

out.push(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
fs.writeSync(1, out.join('\n') + '\n')
process.exit(failures ? 1 : 0)
