// @vitest-environment node
import 'dotenv/config'

import { createPayloadRequest, getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'
import { PROCESS_ATTEMPTS, PROCESS_TASK, processSubmission, processTask } from '@/plugins/agencyContent/automatic'
import { submissionEndpoints } from '@/plugins/agencyContent/endpoints/submissions'
import { scanPendingFiles, SCAN_TIMEOUT_MINUTES } from '@/plugins/agencyContent/jobs'
import { neuroncxAgencyOptions } from '@/plugins/agencyContent/neuroncx'
import { settingsOf } from '@/plugins/agencyContent/types'

import { fakeScanner } from '../helpers/fakeScanner'
import { ORIGIN, rest } from '../helpers/routes'

/**
 * The agency content API, step 7 (agency-content-api-spec.md sections 7.1
 * and 7.2): the four setting combinations, the automatic job and what stops
 * it. The site runs with both settings on, so the other combinations are
 * built here from the same plugin with other options; the job follows the
 * settings each article arrived with. Temporary records: ZZAA, zzaa.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0, context: { disableRevalidate: true } } as const
const DAY = 86_400_000

describe('agency articles: settings and the automatic path', () => {
  let payload: Payload
  let admin: Doc
  let agencyId: string
  const secret = `zzaa-${Date.now()}`
  const key = { Authorization: `agencies API-Key ${secret}` }
  const options = neuroncxAgencyOptions()
  const person = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'local-jwt' })
  const stored = async (id: string) => (await payload.findByID({ ...quiet, collection: 'submissions', id })) as Doc
  const postOf = async (id: string) => (await payload.find({ ...quiet, collection: 'posts', where: { agencySubmission: { equals: id } }, draft: true, pagination: false })).docs as Doc[]
  const jobsFor = async (id: string) =>
    (await payload.find({ ...quiet, collection: 'payload-jobs', where: { and: [{ taskSlug: { equals: PROCESS_TASK } }, { 'input.submission': { equals: id } }] }, pagination: false })).docs as Doc[]
  const runJobs = (id: string) => payload.jobs.run({ queue: 'agency', where: { 'input.submission': { equals: id } } } as never)
  const setScan = (id: string, scanStatus: string) =>
    payload.update({ collection: 'submissionFiles', id, data: { scanStatus } as never, overrideAccess: true, context: { agencyContentServerWrite: true } })

  const upload = async (name: string) => {
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#36c' } }).png().toBuffer()
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name)
    f.append('alt', `zzaa ${name}`)
    f.append('licence', 'Owned by the agency')
    const res = await rest('POST', 'v1/agency/files', key, f)
    expect(res.status).toBe(201)
    return String(res.body.id)
  }
  /** POST /submissions through the plugin built with these settings, signed in as the agency, as Payload would. */
  const sendWith = async (settings: { requireApproval: boolean; requireManualPublish: boolean }, ref: string, hero?: string) => {
    const create = submissionEndpoints({ ...options, ...settings })[0]
    const request = new Request(`${ORIGIN}/api/v1/agency/submissions`, {
      method: 'POST',
      headers: { ...key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ externalRef: ref, contentType: 'article', title: `ZZAA ${ref}`, bodyMarkdown: '## Heading\n\nText.', ...(hero ? { heroImage: hero, images: [hero] } : {}) }),
    })
    const req = await createPayloadRequest({ config: await config, request })
    const res = await create.handler(req)
    const body = await res.json()
    expect(res.status, JSON.stringify(body)).toBe(201)
    return body as Doc
  }
  const accept = (id: string) =>
    payload.update({ collection: 'submissions', id, data: { status: 'accepted' } as never, user: person(admin) as never, overrideAccess: false, depth: 0, context: { disableRevalidate: true } })
  const publishAsAdmin = (postId: string) =>
    payload.update({ collection: 'posts', id: postId, data: { _status: 'published' } as never, user: person(admin) as never, overrideAccess: false, depth: 0, context: { disableRevalidate: true } })

  const sweep = async () => {
    const admins = (await payload.find({ ...quiet, collection: 'users', where: { email: { equals: 'zzaa-admin@example.test' } } })).docs
    const remover = admins[0] ? { user: person(admins[0] as Doc) as never, overrideAccess: false } : { overrideAccess: true }
    for (const p of (await payload.find({ ...quiet, collection: 'posts', where: { title: { like: 'ZZAA' } }, draft: true, pagination: false })).docs)
      await payload.delete({ collection: 'posts', id: p.id, context: { disableRevalidate: true }, ...(p.agencySubmission ? remover : { overrideAccess: true }) })
    for (const m of (await payload.find({ ...quiet, collection: 'media', where: { alt: { like: 'zzaa' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'media', id: m.id })
    const subs = (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zzaa' } }, pagination: false })).docs
    for (const d of subs) {
      for (const j of await jobsFor(String(d.id))) await payload.delete({ ...quiet, collection: 'payload-jobs', id: j.id })
      await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    }
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzaa' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZAA' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const u of admins) await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    const mediaUpload = payload.collections.media.config.upload as { handlers?: unknown[] }
    if (mediaUpload.handlers?.length) throw new Error('media has a storage adapter here: refusing to copy test images into it.')
    await sweep()
    admin = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzaa-admin@example.test', password: secret, role: 'admin' } as never })) as Doc
    agencyId = String(
      (
        await payload.create({
          ...quiet,
          collection: 'agencies',
          data: { name: 'ZZAA agency', contactEmail: 'zzaa@example.test', keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey: secret } as never,
        })
      ).id,
    )
  })
  afterAll(sweep)

  it('runs this site with both settings on', () => {
    expect(settingsOf(neuroncxAgencyOptions())).toEqual({ requireApproval: true, requireManualPublish: true })
  })

  describe('the four combinations (spec 7.1)', () => {
    it('on, on: an admin accepts, then an admin publishes; no job', async () => {
      const sent = await sendWith({ requireApproval: true, requireManualPublish: true }, 'zzaa-on-on')
      expect(sent.status).toBe('in_review')
      expect(await jobsFor(sent.id)).toHaveLength(0)
      await accept(sent.id)
      expect(await jobsFor(sent.id)).toHaveLength(0)
      const [post] = await postOf(sent.id)
      expect(post._status).toBe('draft')
      await publishAsAdmin(String(post.id))
      expect((await stored(sent.id)).status).toBe('published')
    })

    it('on, off: an admin accepts, then the system publishes', async () => {
      const sent = await sendWith({ requireApproval: true, requireManualPublish: false }, 'zzaa-on-off')
      expect(sent.status).toBe('in_review')
      await accept(sent.id)
      expect(await jobsFor(sent.id)).toHaveLength(1)
      await runJobs(sent.id)
      const [post] = await postOf(sent.id)
      expect(post._status).toBe('published')
      const after = await stored(sent.id)
      expect(after.status).toBe('published')
      expect(String(after.decidedBy)).toBe(String(admin.id))
    })

    it('off, on: accepted on arrival, the draft made once the scan is clean, then an admin publishes', async () => {
      const file = await upload('zzaa-off-on.png')
      const sent = await sendWith({ requireApproval: false, requireManualPublish: true }, 'zzaa-off-on', file)
      expect(sent).toMatchObject({ status: 'accepted', feedback: null, publishedUrl: null })
      expect(await jobsFor(sent.id)).toHaveLength(1)
      expect(await processSubmission(payload, options, sent.id)).toBe('waiting_for_scan')
      expect(await postOf(sent.id)).toHaveLength(0)
      await setScan(file, 'clean')
      expect(await processSubmission(payload, options, sent.id)).toBe('accepted')
      const [post] = await postOf(sent.id)
      expect(post._status).toBe('draft')
      const after = await stored(sent.id)
      expect(after).toMatchObject({ status: 'accepted', approvalRequired: false, manualPublishRequired: true })
      expect(after.decidedBy ?? null).toBeNull()
      expect(after.decidedAt).toBeTruthy()
      // PUT is refused with approval off: changes_requested is never used.
      const put = await rest('PUT', `v1/agency/submissions/${sent.id}`, key, { externalRef: 'zzaa-off-on', contentType: 'article', title: 'x', bodyMarkdown: 'x' })
      expect(put.status).toBe(409)
      await publishAsAdmin(String(post.id))
      expect((await stored(sent.id)).status).toBe('published')
    })

    it('off, off: fully automatic, published with no admin, through the job runner', async () => {
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://site.test')
      try {
        const file = await upload('zzaa-off-off.png')
        const sent = await sendWith({ requireApproval: false, requireManualPublish: false }, 'zzaa-off-off', file)
        expect(sent.status).toBe('accepted')
        await setScan(file, 'clean')
        await runJobs(sent.id)
        const [post] = await postOf(sent.id)
        expect(post._status).toBe('published')
        const after = await stored(sent.id)
        expect(after.status).toBe('published')
        expect(after.decidedBy ?? null).toBeNull()
        expect(after.publishedUrl).toBe(`https://site.test/posts/${post.slug}`)
        expect((await rest('GET', `v1/agency/submissions/${sent.id}`, key)).body).toMatchObject({ status: 'published', publishedUrl: `https://site.test/posts/${post.slug}` })
      } finally {
        vi.unstubAllEnvs()
      }
    })
  })

  describe('what stops the job', () => {
    it('rejects an article with an infected file, with a plain reason, and publishes nothing', async () => {
      const file = await upload('zzaa-infected.png')
      const sent = await sendWith({ requireApproval: false, requireManualPublish: false }, 'zzaa-infected', file)
      await setScan(file, 'infected')
      expect(await processSubmission(payload, options, sent.id)).toBe('rejected')
      expect(await postOf(sent.id)).toHaveLength(0)
      expect((await payload.count({ collection: 'media', where: { alt: { equals: 'zzaa zzaa-infected.png' } }, overrideAccess: true })).totalDocs).toBe(0)
      const seen = (await rest('GET', `v1/agency/submissions/${sent.id}`, key)).body
      expect(seen).toMatchObject({ status: 'rejected', publishedUrl: null })
      expect(seen.feedback).toMatch(/did not pass the security scan/)
    })

    it('rejects an article whose scan never finishes, and never publishes it', async () => {
      const file = await upload('zzaa-silent.png')
      const sent = await sendWith({ requireApproval: false, requireManualPublish: false }, 'zzaa-silent', file)
      // The job waits and comes back.
      await runJobs(sent.id)
      expect((await jobsFor(sent.id)).filter((j) => !j.completedAt && !j.hasError).length).toBeGreaterThan(0)
      expect(await postOf(sent.id)).toHaveLength(0)
      // The scanner never answers: past the time limit the file is failed, and the article rejected.
      const silent = { ...options, scanner: fakeScanner(() => undefined) }
      await scanPendingFiles(payload, silent, new Date(Date.now() + (SCAN_TIMEOUT_MINUTES + 1) * 60_000), { id: { equals: file } })
      expect(await processSubmission(payload, options, sent.id)).toBe('rejected')
      expect(await postOf(sent.id)).toHaveLength(0)
    })

    it('stops when the agency is switched off, leaves the article for an admin, and goes on once it is back on', async () => {
      const file = await upload('zzaa-off.png')
      const sent = await sendWith({ requireApproval: false, requireManualPublish: false }, 'zzaa-agency-off', file)
      await setScan(file, 'clean')
      await payload.update({ ...quiet, collection: 'agencies', id: agencyId, data: { active: false } as never })
      try {
        expect(await processSubmission(payload, options, sent.id)).toBe('agency_off')
        expect(await postOf(sent.id)).toHaveLength(0)
        const held = await stored(sent.id)
        expect(held.status).toBe('accepted')
        expect(held.internalNotes).toMatch(/the agency is switched off/)
      } finally {
        await payload.update({ ...quiet, collection: 'agencies', id: agencyId, data: { active: true } as never })
      }
      // Switched back on, the article is queued again and goes through.
      expect((await jobsFor(sent.id)).filter((j) => !j.completedAt).length).toBeGreaterThan(0)
      await runJobs(sent.id)
      expect((await postOf(sent.id))[0]?._status).toBe('published')
    })

    it('runs safely twice, one after the other and at once: one post, published once', async () => {
      const file = await upload('zzaa-twice.png')
      const sent = await sendWith({ requireApproval: false, requireManualPublish: false }, 'zzaa-twice', file)
      await setScan(file, 'clean')
      const outcomes = await Promise.all([processSubmission(payload, options, sent.id), processSubmission(payload, options, sent.id)])
      expect(outcomes.sort()).toEqual(expect.arrayContaining(['published']))
      expect(await processSubmission(payload, options, sent.id)).toBe('not_waiting')
      expect(await postOf(sent.id)).toHaveLength(1)
      expect((await payload.count({ collection: 'media', where: { alt: { equals: 'zzaa zzaa-twice.png' } }, overrideAccess: true })).totalDocs).toBe(1)
      expect((await stored(sent.id)).status).toBe('published')
    })

    it('tells the admins only after the last retry fails, and leaves the article accepted', async () => {
      const told: string[] = []
      const task = processTask({ ...options, notifyAdmins: async (_p, m) => void told.push(m.subject) }) as unknown as { onFail: (a: unknown) => Promise<void>; retries: { attempts: number } }
      expect(task.retries.attempts).toBe(PROCESS_ATTEMPTS)
      const req = { payload }
      await task.onFail({ input: { submission: 'x' }, req, taskStatus: { totalTried: PROCESS_ATTEMPTS - 1 } })
      expect(told).toEqual([])
      await task.onFail({ input: { submission: 'x' }, req, taskStatus: { totalTried: PROCESS_ATTEMPTS } })
      expect(told).toEqual(['An external article could not be published automatically'])
    })
  })
})
