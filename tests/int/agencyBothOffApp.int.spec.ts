// @vitest-environment node
import 'dotenv/config'

import { getPayload, type Payload, type Where } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { buildSiteConfig } from '@/payload.config'

import { fakeScanner } from '../helpers/fakeScanner'
import { routesFor } from '../helpers/routes'

/**
 * Both review settings off (DSU's setup), through the whole site: this
 * site's config, built with requireApproval and requireManualPublish off and
 * a stand-in scanner, served by Payload's real routes, with the hourly
 * limit, the key checks and the job runner as they are in the app. This
 * file uses only that config. Temporary records: ZZBO, zzbo.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0, context: { disableRevalidate: true } } as const
const DAY = 86_400_000
const verdicts: Record<string, 'clean' | 'infected' | 'pending'> = {}
const config = buildSiteConfig({
  requireApproval: false,
  requireManualPublish: false,
  scanner: fakeScanner((f) => ({ verdict: verdicts[f.id] ?? 'pending', detail: `fake: ${verdicts[f.id] ?? 'pending'}` })),
})
const { rest } = routesFor(config)

describe('both settings off, through the whole app', () => {
  let payload: Payload
  let agencyId: string
  const secret = `zzbo-${Date.now()}`
  const key = { Authorization: `agencies API-Key ${secret}` }
  const cron = { Authorization: 'Bearer zzbo-cron-secret' }

  const runJobs = async (where: Doc) => payload.jobs.run({ queue: 'agency', where } as never)
  /** The scheduled scan check, run by the app's own job runner. */
  const scanNow = async () => {
    const job = (await payload.jobs.queue({ task: 'agencyScanFiles' as never, input: {} as never, queue: 'agency' })) as Doc
    await runJobs({ id: { equals: job.id } })
  }
  /** The article's job, as the runner would find it once its wait is over (it comes back in two minutes). */
  const processNow = async (id: string) => {
    const waiting: Where = { and: [{ 'input.submission': { equals: id } }, { completedAt: { exists: false } }] }
    await payload.update({ collection: 'payload-jobs', where: waiting, data: { waitUntil: new Date(Date.now() - 1000).toISOString() } as never, overrideAccess: true })
    await runJobs({ 'input.submission': { equals: id } })
  }
  const upload = async (name: string) => {
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#39c' } }).png().toBuffer())], { type: 'image/png' }), name)
    f.append('alt', `zzbo ${name}`)
    f.append('licence', 'Owned by the agency')
    const res = await rest('POST', 'v1/agency/files', key, f)
    expect(res.status, JSON.stringify(res.body)).toBe(201)
    return String(res.body.id)
  }
  const send = (ref: string, file: string) =>
    rest('POST', 'v1/agency/submissions', key, { externalRef: ref, contentType: 'article', title: `ZZBO ${ref}`, bodyMarkdown: `## Heading\n\nText.\n\n{{image:${file}}}\n\nMore.`, images: [file] })

  const sweep = async () => {
    for (const p of (await payload.find({ ...quiet, collection: 'posts', where: { title: { like: 'ZZBO' } }, draft: true, pagination: false })).docs)
      await payload.delete({ collection: 'posts', id: p.id, overrideAccess: true, context: { disableRevalidate: true, agencyContentServerWrite: true } })
    for (const m of (await payload.find({ ...quiet, collection: 'media', where: { alt: { like: 'zzbo' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'media', id: m.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zzbo' } }, pagination: false })).docs) {
      for (const j of (await payload.find({ ...quiet, collection: 'payload-jobs', where: { 'input.submission': { equals: d.id } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'payload-jobs', id: j.id })
      await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    }
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzbo' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZBO' } }, pagination: false })).docs) {
      await (payload.db as any).collections.agencyUsage.deleteMany({ agency: String(d.id) })
      await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    }
  }

  beforeAll(async () => {
    vi.stubEnv('CRON_SECRET', 'zzbo-cron-secret')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://site.test')
    payload = await getPayload({ config })
    if ((payload.collections.media.config.upload as { handlers?: unknown[] }).handlers?.length) throw new Error('media has a storage adapter here: refusing to copy test images into it.')
    await sweep()
    await (payload.db as any).collections.agencyUsage.createIndexes()
    agencyId = String(
      (
        await payload.create({
          ...quiet,
          collection: 'agencies',
          data: { name: 'ZZBO agency', contactEmail: 'zzbo@example.test', keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 30, enableAPIKey: true, apiKey: secret } as never,
        })
      ).id,
    )
  })
  afterAll(async () => {
    await sweep()
    vi.unstubAllEnvs()
  })

  it('is this site with both settings off', () => {
    const tasks = (payload.config.jobs.tasks ?? []).map((t) => t.slug)
    expect(tasks).toEqual(expect.arrayContaining(['agencyScanFiles', 'agencyCleanUp', 'agencyProcessSubmission', 'ragSyncDoc']))
    expect(payload.config.collections.map((c) => c.slug)).toEqual(expect.arrayContaining(['pages', 'posts', 'agencies', 'submissions', 'agencyUsage']))
  })

  it('publishes a clean article with no admin: upload, send, scan, job, published', async () => {
    const file = await upload('zzbo-clean.png')
    const sent = await send('zzbo-clean', file)
    expect(sent.status).toBe(201)
    expect(sent.body).toMatchObject({ status: 'accepted', publishedUrl: null })
    expect(sent.headers.get('x-ratelimit-limit')).toBe('30')
    await processNow(sent.body.id)
    expect((await rest('GET', `v1/agency/submissions/${sent.body.id}`, key)).body.status).toBe('accepted')
    verdicts[file] = 'clean'
    await scanNow()
    expect(((await payload.findByID({ ...quiet, collection: 'submissionFiles', id: file })) as Doc).scanStatus).toBe('clean')
    await processNow(sent.body.id)
    const after = await rest('GET', `v1/agency/submissions/${sent.body.id}`, key)
    expect(after.body).toMatchObject({ status: 'published', publishedUrl: expect.stringMatching(/^https:\/\/site\.test\/posts\//) })
    // Live on the site, with its image placed and visible.
    const slug = after.body.publishedUrl.split('/posts/')[1]
    const post = await rest('GET', `posts?where[slug][equals]=${slug}&depth=1`, {})
    expect(post.body.totalDocs).toBe(1)
    const block = (post.body.docs[0].content.root.children as Doc[]).find((n) => n.type === 'block')
    expect(block?.fields.blockType).toBe('mediaBlock')
    expect((await rest('GET', `media/file/${block!.fields.media.filename}`, {})).status).toBe(200)
  })

  it('rejects an article whose image is infected, through the same path', async () => {
    const file = await upload('zzbo-infected.png')
    const sent = await send('zzbo-infected', file)
    verdicts[file] = 'infected'
    await scanNow()
    await processNow(sent.body.id)
    expect((await rest('GET', `v1/agency/submissions/${sent.body.id}`, key)).body).toMatchObject({ status: 'rejected', publishedUrl: null })
  })

  it('stops for a switched-off agency: its key is refused and its waiting article is not published', async () => {
    const file = await upload('zzbo-off.png')
    const sent = await send('zzbo-off', file)
    await payload.update({ ...quiet, collection: 'agencies', id: agencyId, data: { active: false } as never })
    try {
      expect((await rest('GET', 'v1/agency/topics', key)).status).toBe(401)
      verdicts[file] = 'clean'
      await scanNow()
      await processNow(sent.body.id)
      const held = (await payload.findByID({ ...quiet, collection: 'submissions', id: sent.body.id })) as Doc
      expect(held.status).toBe('accepted')
      expect(held.post ?? null).toBeNull()
    } finally {
      await payload.update({ ...quiet, collection: 'agencies', id: agencyId, data: { active: true } as never })
    }
    // Back on: queued again, and published.
    await processNow(sent.body.id)
    expect((await rest('GET', `v1/agency/submissions/${sent.body.id}`, key)).body.status).toBe('published')
  })

  it('refuses an expired key on every endpoint', async () => {
    await payload.update({ ...quiet, collection: 'agencies', id: agencyId, data: { keyExpiresAt: new Date(Date.now() - 1000).toISOString() } as never })
    try {
      for (const [method, path] of [['GET', 'v1/agency/topics'], ['GET', 'v1/agency/submissions'], ['POST', 'v1/agency/submissions'], ['POST', 'v1/agency/files']] as const) {
        const res = await rest(method, path, key, method === 'POST' ? {} : undefined)
        expect(res.status, path).toBe(401)
        expect(res.body.error.message, path).toMatch(/expired/)
      }
    } finally {
      await payload.update({ ...quiet, collection: 'agencies', id: agencyId, data: { keyExpiresAt: new Date(Date.now() + DAY).toISOString() } as never })
    }
  })

  it('holds the agency to its hourly limit, and the job runner to CRON_SECRET', async () => {
    let last = await rest('GET', 'v1/agency/topics', key)
    for (let i = 0; i < 40 && last.status === 200; i++) last = await rest('GET', 'v1/agency/topics', key)
    expect(last.status).toBe(429)
    expect(last.body.error.code).toBe('rate_limited')
    expect(Number(last.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await rest('GET', 'payload-jobs/run?limit=1', key)).status).toBe(401)
    expect((await rest('GET', 'payload-jobs/run?limit=1&queue=zzbo-empty', cron)).status).toBe(200)
  })
})
