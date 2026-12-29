/**
 * Trying the agency content API on this machine (docs/agency-api/local-trial.md).
 * Only against a database on this machine; it refuses any other.
 *
 *   status          the agency articles, their files and posts
 *   run             runs the scan check and the article jobs now, in the dev server
 *                   (the scheduler does this every minute on the live site)
 *   clean-up        lists what the trial made; with --yes, deletes it: agencies, their
 *                   files and articles, the posts and images made from them, call counts,
 *                   agency jobs, and the local files folder
 *
 * Run from neuroncx-cms, with the same LOCAL_AGENCY_TRIAL as the dev server:
 *   $env:LOCAL_AGENCY_TRIAL = "both-off"
 *   $env:NODE_OPTIONS = "--no-deprecation --import=tsx/esm"; node --env-file=.env scripts/agency-local.ts status
 */
import { rmSync } from 'fs'

import { isLocalDatabase } from '../src/plugins/agencyContent/localTrial'

type Doc = Record<string, any>

const command = process.argv[2] ?? 'status'
const yes = process.argv.includes('--yes')

if (process.env.NODE_ENV === 'production') {
  console.error('This is for trying the API on this machine. NODE_ENV is production: stopping.')
  process.exit(1)
}
if (!isLocalDatabase(process.env.DATABASE_URL)) {
  console.error('DATABASE_URL is not a database on this machine (mongodb://127.0.0.1 or localhost): stopping. Nothing was read or written.')
  process.exit(1)
}
// The plugin allows local files and the local scanner in development, as the dev server runs.
if (!process.env.NODE_ENV) (process.env as Record<string, string>).NODE_ENV = 'development'

const { getPayload } = await import('payload')
const { default: config } = await import('../src/payload.config')
const { LOCAL_TRIAL_DIR, localTrial } = await import('../src/plugins/agencyContent/neuroncx')

const payload = await getPayload({ config: await config })
const quiet = { overrideAccess: true, depth: 0, pagination: false } as const
const server = { agencyContentServerWrite: true, disableRevalidate: true, skipRag: true }
const trial = localTrial()

const status = async () => {
  const subs = (await payload.find({ ...quiet, collection: 'submissions', sort: '-createdAt' })).docs as Doc[]
  console.log(`Trial: ${trial ?? 'off (LOCAL_AGENCY_TRIAL is not set in this window)'}. ${subs.length} agency article(s).\n`)
  for (const s of subs) {
    const fileIds = [s.heroImage, ...(s.images ?? [])].filter(Boolean).map(String)
    const files = fileIds.length ? ((await payload.find({ ...quiet, collection: 'submissionFiles', where: { id: { in: [...new Set(fileIds)] } } })).docs as Doc[]) : []
    const post = s.post ? ((await payload.findByID({ ...quiet, collection: 'posts', id: String(s.post), disableErrors: true })) as Doc | null) : null
    console.log(`${s.externalRef}  ${s.status}${s.revision > 1 ? `  revision ${s.revision}` : ''}  (id ${s.id})`)
    for (const f of files) console.log(`   file ${f.originalName}: ${f.scanStatus}${f.scanDetail ? ` (${f.scanDetail})` : ''}`)
    if (post) console.log(`   post "${post.title}": ${post._status}${s.publishedUrl ? `  ${s.publishedUrl}` : ''}`)
    if (s.feedback) console.log(`   feedback: ${s.feedback}`)
  }
}

const runJobs = async () => {
  const site = process.env.NEXT_PUBLIC_SERVER_URL?.replace(/\/+$/, '')
  if (!site || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(site)) {
    console.error('NEXT_PUBLIC_SERVER_URL is not a local address: the jobs are only run on the local dev server.')
    process.exit(1)
  }
  if (!process.env.CRON_SECRET) {
    console.error('CRON_SECRET is not set in .env: the job runner refuses calls without it.')
    process.exit(1)
  }
  for (let round = 1; round <= 2; round++) {
    // The scan check, now rather than at the next two-minute mark.
    await payload.jobs.queue({ task: 'agencyScanFiles' as never, input: {} as never, queue: 'agency' })
    // Article jobs waiting for a scan come back in two minutes; bring them forward.
    await payload.update({
      collection: 'payload-jobs',
      where: { and: [{ queue: { equals: 'agency' } }, { completedAt: { exists: false } }, { waitUntil: { greater_than: new Date().toISOString() } }] },
      data: { waitUntil: new Date(Date.now() - 1000).toISOString() } as never,
      overrideAccess: true,
    })
    const res = await fetch(`${site}/api/payload-jobs/run?queue=agency&limit=25`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } }).catch(() => null)
    if (!res) {
      console.error(`The dev server did not answer at ${site}. Start it first (corepack pnpm dev -p 3001).`)
      process.exit(1)
    }
    console.log(`Round ${round}: the job runner answered ${res.status}.`)
  }
  console.log('')
  await status()
}

const cleanUp = async () => {
  const subs = (await payload.find({ ...quiet, collection: 'submissions' })).docs as Doc[]
  const ids = subs.map((s) => String(s.id))
  const posts = ids.length ? ((await payload.find({ ...quiet, collection: 'posts', draft: true, where: { agencySubmission: { in: ids } } })).docs as Doc[]) : []
  const media = ((await payload.find({ ...quiet, collection: 'media', where: { agencyHeldFor: { exists: true } } })).docs as Doc[]).filter((m) => m.agencyHeldFor)
  const files = (await payload.find({ ...quiet, collection: 'submissionFiles' })).docs as Doc[]
  const agencies = (await payload.find({ ...quiet, collection: 'agencies' })).docs as Doc[]
  const jobs = (await payload.find({ ...quiet, collection: 'payload-jobs', where: { queue: { equals: 'agency' } } })).docs as Doc[]
  console.log(`Agency content in this local database: ${agencies.length} agencies, ${subs.length} articles, ${files.length} agency files, ${posts.length} posts and ${media.length} images made from them, ${jobs.length} agency jobs.`)
  if (!yes) {
    console.log('Nothing deleted. Run again with --yes to delete all of it, and the local files folder.')
    return
  }
  for (const p of posts) await payload.delete({ collection: 'posts', id: p.id, overrideAccess: true, context: server })
  for (const m of media) await payload.delete({ collection: 'media', id: m.id, overrideAccess: true, context: server })
  for (const s of subs) await payload.delete({ collection: 'submissions', id: s.id, overrideAccess: true, context: server })
  for (const f of files) await payload.delete({ collection: 'submissionFiles', id: f.id, overrideAccess: true, context: server })
  for (const a of agencies) await payload.delete({ collection: 'agencies', id: a.id, overrideAccess: true, context: server })
  for (const j of jobs) await payload.delete({ collection: 'payload-jobs', id: j.id, overrideAccess: true })
  await (payload.db as unknown as { collections: Record<string, { deleteMany: (q: unknown) => Promise<unknown> }> }).collections.agencyUsage?.deleteMany({})
  rmSync(LOCAL_TRIAL_DIR, { recursive: true, force: true })
  console.log('Deleted, and the local files folder removed.')
}

let exitCode = 0
try {
  if (command === 'status') await status()
  else if (command === 'run') await runJobs()
  else if (command === 'clean-up') await cleanUp()
  else {
    console.error('Use: status, run, or clean-up [--yes]')
    exitCode = 1
  }
} catch (err) {
  console.error(err)
  exitCode = 1
} finally {
  process.exit(exitCode)
}
