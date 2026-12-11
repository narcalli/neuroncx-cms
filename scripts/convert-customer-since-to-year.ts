/**
 * Turns each customer's "Customer since" from a full date into a year
 * (11 Dec 2026). The field changed from a date to a number: a date saved
 * before that, such as 2024-03-01, becomes 2024. The year is read in India
 * time, so a date picked as midnight IST stays in its own year. Covers the
 * customers and their saved versions (drafts and History). A value that is
 * already a number is left alone, so a second run changes nothing.
 *
 * Usage (from neuroncx-cms):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/convert-customer-since-to-year.ts [--dry-run] [--remote]
 *
 * --dry-run lists what would change and writes nothing. Runs only against a
 * database on this machine; add --remote to run it anywhere else (production,
 * after the CMS deploy that makes the field a number). Back up first.
 *
 * Writes only the since field, directly to the database, so it touches
 * nothing else and needs no production PAYLOAD_SECRET. Against production,
 * give the production database in DATABASE_URL, which takes precedence over
 * the one in .env.
 */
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

const yearInIndia = (value: unknown): number | null => {
  const d = new Date(value as string)
  if (Number.isNaN(d.getTime())) return null
  return Number(d.toLocaleDateString('en-GB', { year: 'numeric', timeZone: 'Asia/Kolkata' }))
}

const payload = await getPayload({ config })
// The Mongoose models behind the collection and its versions.
const db = payload.db as unknown as {
  collections: Record<string, any>
  versions: Record<string, any>
}
const targets = [
  { label: 'customers', model: db.collections.customers, path: 'since', name: (d: any) => d.name },
  { label: 'customer versions', model: db.versions.customers, path: 'version.since', name: (d: any) => `${d.version?.name} (version ${d._id})` },
]

let changed = 0
let skipped = 0
for (const t of targets) {
  // Anything stored that is not already a number: a date, or a date string.
  const docs = await t.model
    .find({ [t.path]: { $exists: true, $ne: null, $not: { $type: 'number' } } })
    .lean()
  say(`\n${t.label}: ${docs.length} to convert`)
  for (const d of docs) {
    const before = t.path === 'since' ? d.since : d.version?.since
    const year = yearInIndia(before)
    if (year == null) {
      skipped++
      say(`  SKIP  ${t.name(d)}: ${JSON.stringify(before)} is not a date; left as it is`)
      continue
    }
    say(`  ${DRY ? 'would set' : 'set'}  ${t.name(d)}: ${new Date(before).toISOString()} -> ${year}`)
    if (!DRY) await t.model.updateOne({ _id: d._id }, { $set: { [t.path]: year } })
    changed++
  }
}

say(`\n${DRY ? 'Would convert' : 'Converted'} ${changed}${skipped ? `, skipped ${skipped}` : ''}.`)
process.exit(0)
