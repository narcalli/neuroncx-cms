#!/usr/bin/env node
/**
 * Reports each environment name the CMS or the website needs as set or
 * missing. It never prints a value.
 *
 *   node --env-file=.env scripts/check-env.mjs                 the CMS, here
 *   node --env-file=.env scripts/check-env.mjs --production    and the production checks
 *   node scripts/check-env.mjs --site=website --env-file=../neuroncx-website/.env
 *   node --env-file=.env scripts/check-env.mjs --match=../neuroncx-website/.env
 *   node scripts/check-env.mjs --list                          the names and what each is for
 *
 * --production: the addresses must be public https ones, and debug switches
 * must be off. --match compares the values that must be the same on both
 * sides (docs/agency-api/release.md) by hash, and says only "same" or
 * "different". Exits 1 when anything required is missing or wrong.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=')
    return [k, v.length ? v.join('=') : true]
  }),
)

/** A .env file as name → value, read here only to compare, never to print. */
const readEnvFile = (path) => {
  const out = {}
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
    if (!m) continue
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return out
}

const env = { ...process.env, ...(typeof args['env-file'] === 'string' ? readEnvFile(args['env-file']) : {}) }
const site = args.site === 'website' ? 'website' : 'cms'
const production = Boolean(args.production)

/** What each name is for. required: the release needs it. optional: has a default or turns a feature off when unset. */
const NAMES = {
  cms: [
    ['DATABASE_URL', 'required', 'MongoDB connection'],
    ['PAYLOAD_SECRET', 'required', 'Signs sessions and encrypts API keys'],
    ['NEXT_PUBLIC_SERVER_URL', 'required', 'The CMS address'],
    ['NEXT_PUBLIC_SITE_URL', 'required', 'The public website address: preview, revalidation, the published address agencies get'],
    ['PREVIEW_SECRET', 'required', 'Draft preview links (same as the website)'],
    ['REVALIDATE_SECRET', 'required', 'Clears the website cache (same as the website)'],
    ['CRON_SECRET', 'required', 'The scheduler runs jobs with it (same as the EventBridge header)'],
    ['ENQUIRY_SECRET', 'required', 'The contact form; refused while unset (same as the website)'],
    ['S3_BUCKET', 'required', 'Media bucket'],
    ['S3_REGION', 'required', 'Media bucket region'],
    ['S3_ACCESS_KEY_ID', 'required', 'Media bucket key'],
    ['S3_SECRET_ACCESS_KEY', 'required', 'Media bucket secret'],
    ['SES_FROM_ADDRESS', 'required', 'Sender for enquiry, review and agency emails'],
    ['SES_TO_ADDRESS', 'required', 'Where enquiry emails go'],
    ['NCX_LEAD_URL', 'required', 'Enquiries become NCX leads'],
    ['NCX_LEAD_TOKEN', 'required', 'Enquiries become NCX leads'],
    ['NCX_SYNC_URL', 'required', 'Knowledge base sync'],
    ['NCX_SYNC_KEY', 'required', 'Knowledge base sync (same as the backend CMS_SYNC_KEY)'],
    ['NCX_SITE_URL', 'required', 'Knowledge base sync: the site address sent with each section'],
    ['WA_API_KEY', 'required', 'WhatsApp menus (/api/wa)'],
    ['AGENCY_FILES_BUCKET', 'required', 'Agency API: the private bucket'],
    ['AGENCY_FILES_REGION', 'required', 'Agency API: its region'],
    ['AGENCY_FILES_ACCESS_KEY_ID', 'required', 'Agency API: its key'],
    ['AGENCY_FILES_SECRET_ACCESS_KEY', 'required', 'Agency API: its secret'],
    ['AGENCY_SCAN_PROVIDER', 'optional', 'Agency API: "guardduty" once GuardDuty protects the private bucket; unset, an admin marks files clean'],
    ['SES_REGION', 'optional', 'Falls back to S3_REGION'],
    ['SES_ACCESS_KEY_ID', 'optional', 'Falls back to the S3 key'],
    ['SES_SECRET_ACCESS_KEY', 'optional', 'Falls back to the S3 secret'],
    ['NCX_SYNC_BUDGET_MS', 'optional', 'Knowledge base sync time per job; has a default'],
    ['RAG_DEBUG_SHEET', 'off', 'Local debugging only; must not be set in production'],
  ],
  website: [
    ['NEXT_PUBLIC_SERVER_URL', 'required', 'The website address'],
    ['NEXT_PUBLIC_PAYLOAD_URL', 'required', 'The CMS address (API and media)'],
    ['CMS_URL', 'optional', 'The CMS address on the server; wins over NEXT_PUBLIC_PAYLOAD_URL when set'],
    ['CMS_PREVIEW_API_KEY', 'required', 'Draft preview: the API key of a users record'],
    ['PREVIEW_SECRET', 'required', 'Draft preview links (same as the CMS)'],
    ['REVALIDATE_SECRET', 'required', 'Cache clearing from the CMS (same as the CMS)'],
    ['ENQUIRY_SECRET', 'required', 'The contact form (same as the CMS)'],
    ['TURNSTILE_SECRET_KEY', 'required', 'Contact form bot check'],
    ['NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'required', 'Contact form bot check'],
    ['NEXT_PUBLIC_GA_ID', 'optional', 'Google Analytics; a built-in default is used when unset'],
    ['S3_REGION', 'optional', 'Lets the image optimiser fetch from S3 directly; stored images do not use it'],
  ],
}

/** Values that must be the same on the other side. */
const MATCH = {
  cms: { PREVIEW_SECRET: 'PREVIEW_SECRET', REVALIDATE_SECRET: 'REVALIDATE_SECRET', ENQUIRY_SECRET: 'ENQUIRY_SECRET', NEXT_PUBLIC_SITE_URL: 'NEXT_PUBLIC_SERVER_URL', NEXT_PUBLIC_SERVER_URL: 'NEXT_PUBLIC_PAYLOAD_URL' },
  website: { PREVIEW_SECRET: 'PREVIEW_SECRET', REVALIDATE_SECRET: 'REVALIDATE_SECRET', ENQUIRY_SECRET: 'ENQUIRY_SECRET', NEXT_PUBLIC_SERVER_URL: 'NEXT_PUBLIC_SITE_URL', NEXT_PUBLIC_PAYLOAD_URL: 'NEXT_PUBLIC_SERVER_URL' },
}

const PUBLIC_URLS = { cms: ['NEXT_PUBLIC_SERVER_URL', 'NEXT_PUBLIC_SITE_URL', 'NCX_SITE_URL'], website: ['NEXT_PUBLIC_SERVER_URL', 'NEXT_PUBLIC_PAYLOAD_URL'] }
const PRIVATE_HOST = /^(localhost|0\.0\.0\.0|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|\[?::1\]?)$|\.local$|\.localhost$/i
const isPublicHttps = (v) => {
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && !PRIVATE_HOST.test(u.hostname)
  } catch {
    return false
  }
}
const hash = (v) => createHash('sha256').update(String(v).trim().replace(/\/+$/, '')).digest('hex')

if (args.list) {
  for (const [name, need, purpose] of NAMES[site]) console.log([name, need, purpose].join('\t'))
  process.exit(0)
}

let failed = false
const rows = []
for (const [name, need, purpose] of NAMES[site]) {
  const value = env[name]
  const set = typeof value === 'string' && value.trim() !== ''
  let state = set ? 'set' : 'missing'
  if (need === 'off') {
    state = set ? (production ? 'SET, must be off in production' : 'set (local only)') : 'not set (good)'
    if (set && production) failed = true
  } else if (!set && need === 'required') failed = true
  if (set && production && PUBLIC_URLS[site].includes(name) && !isPublicHttps(value)) {
    state = 'set, but not a public https address'
    failed = true
  }
  rows.push([name, need, state, purpose])
}

const width = Math.max(...rows.map((r) => r[0].length))
console.log(`Environment names for the ${site === 'cms' ? 'CMS (Amplify)' : 'website (Netlify)'}${production ? ', production checks on' : ''}. Values are never shown.\n`)
for (const [name, need, state, purpose] of rows) console.log(`${name.padEnd(width)}  ${need.padEnd(8)}  ${state.padEnd(36)}  ${purpose}`)

if (typeof args.match === 'string') {
  const other = readEnvFile(args.match)
  console.log(`\nValues that must match ${args.match}:`)
  for (const [here, there] of Object.entries(MATCH[site])) {
    const a = env[here]
    const b = other[there]
    const state = !a || !b ? 'cannot compare (one side missing)' : hash(a) === hash(b) ? 'same' : 'DIFFERENT'
    if (state !== 'same') failed = true
    console.log(`${here} = ${there}: ${state}`)
  }
}

console.log(failed ? '\nSomething required is missing or wrong.' : '\nAll required names are set.')
process.exit(failed ? 1 : 0)
