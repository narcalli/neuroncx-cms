/**
 * Fills each own-page customer's Facts strip (the facts field, 11 Dec 2026)
 * with the facts its page showed before the strip became editable: Customer
 * (the name), City, Sites (locations and the Sites word), Customer since and
 * Products (names joined with ·), each left out when empty. Covers the
 * customers and their saved versions (drafts and History), so the admin,
 * which opens the newest version, shows them too. A record with at least one
 * fact is left alone, so a second run changes nothing and a filled strip is
 * never overwritten. An empty list counts as not filled: a customer saved in
 * the admin after the field arrived, before this ran, holds one.
 *
 * Usage (from neuroncx-cms):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/copy-customer-facts.ts [--dry-run] [--remote]
 *
 * --dry-run lists what would be written and writes nothing. Runs only against
 * a database on this machine; add --remote to run it anywhere else
 * (production, after the CMS deploy that adds the field). Back up first.
 *
 * Writes only the facts field, directly to the database, so it touches
 * nothing else and needs no production PAYLOAD_SECRET. Against production,
 * give the production database in DATABASE_URL, which takes precedence over
 * the one in .env.
 */
import { randomBytes } from 'crypto'
import fs from 'fs'
import { getPayload } from 'payload'

import config from '../src/payload.config'

const say = (s = '') => fs.writeSync(1, s + '\n')
const args = process.argv.slice(2)
const DRY = args.includes('--dry-run')

const local = /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(process.env.DATABASE_URL || '')
if (!local && !args.includes('--remote')) {
  say('Refusing to run: this database is not on this machine. Add --remote to run it anyway.')
  process.exit(1)
}
say(`${local ? 'Local' : 'Remote'} database${DRY ? ', dry run: nothing is written' : ''}.`)

const payload = await getPayload({ config })
// The Mongoose models behind the collections and their versions.
const db = payload.db as unknown as {
  collections: Record<string, any>
  versions: Record<string, any>
}

// Product names by id, for the Products fact.
const productNames = new Map<string, string>(
  ((await db.collections.products.find({}, { name: 1 }).lean()) as { _id: unknown; name?: string }[]).map((p) => [
    String(p._id),
    p.name || '',
  ]),
)

type Saved = {
  name?: string
  city?: string
  locations?: number
  locationsLabel?: string
  since?: number
  products?: unknown[]
}

// The same facts, in the same order, as the page built before 11 Dec 2026.
const factsOf = (c: Saved) => {
  const facts: { label: string; value: string }[] = []
  if (c.name) facts.push({ label: 'Customer', value: c.name })
  if (c.city) facts.push({ label: 'City', value: c.city })
  if (typeof c.locations === 'number') {
    const n = new Intl.NumberFormat('en-IN').format(c.locations)
    facts.push({ label: 'Sites', value: c.locationsLabel ? `${n} ${c.locationsLabel}` : n })
  }
  if (typeof c.since === 'number') facts.push({ label: 'Customer since', value: String(c.since) })
  const names = (c.products || []).map((id) => productNames.get(String(id))).filter((n): n is string => Boolean(n))
  if (names.length) facts.push({ label: 'Products', value: names.join(' · ') })
  return facts
}

const targets = [
  { label: 'customers', model: db.collections.customers, prefix: '', data: (d: any) => d, name: (d: any) => d.name },
  {
    label: 'customer versions',
    model: db.versions.customers,
    prefix: 'version.',
    data: (d: any) => d.version || {},
    name: (d: any) => `${d.version?.name} (version ${d._id})`,
  },
]

let written = 0
for (const t of targets) {
  const docs = await t.model
    .find({
      [`${t.prefix}hasOwnPage`]: true,
      $or: [{ [`${t.prefix}facts`]: { $exists: false } }, { [`${t.prefix}facts`]: null }, { [`${t.prefix}facts`]: { $size: 0 } }],
    })
    .lean()
  say(`\n${t.label}: ${docs.length} without a Facts strip`)
  for (const d of docs) {
    const facts = factsOf(t.data(d))
    say(`  ${DRY ? 'would set' : 'set'}  ${t.name(d)}: ${facts.map((f) => `${f.label}=${f.value}`).join(' | ') || '(none)'}`)
    // Each row gets an id, as rows saved from the admin have.
    const rows = facts.map((f) => ({ id: randomBytes(12).toString('hex'), ...f }))
    if (!DRY) await t.model.updateOne({ _id: d._id }, { $set: { [`${t.prefix}facts`]: rows } })
    written++
  }
}

say(`\n${DRY ? 'Would fill' : 'Filled'} ${written}.`)
process.exit(0)
