// @vitest-environment node
import 'dotenv/config'

import { getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'
import { processSubmission } from '@/plugins/agencyContent/automatic'
import { CLAIM_TTL_MS, claimForJob, keepClaim } from '@/plugins/agencyContent/review'
import { neuroncxAgencyOptions } from '@/plugins/agencyContent/neuroncx'

import { rest } from '../helpers/routes'

/**
 * One agency article, one post, ever (spec 7.2, step 6): enforced by a
 * unique index in the database, not only by the code. Claims on an article
 * expire, but not while the work holding them goes on (it renews them). An
 * admin can finish an accepted article that has no post. Resends are
 * atomic with or without transactions. Temporary records: ZZOP, zzop.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0, context: { disableRevalidate: true } } as const
const DAY = 86_400_000
const SERVER = { agencyContentServerWrite: true }

describe('one post per agency article', () => {
  let payload: Payload
  let admin: Doc
  let author: Doc
  const secret = `zzop-${Date.now()}`
  const key = { Authorization: `agencies API-Key ${secret}` }
  const options = neuroncxAgencyOptions()
  const person = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'local-jwt' })
  const model = () => (payload.db as any).collections.submissions
  const stored = async (id: string) => (await payload.findByID({ ...quiet, collection: 'submissions', id })) as Doc
  const postsOf = async (id: string) => (await payload.find({ ...quiet, collection: 'posts', where: { agencySubmission: { equals: id } }, draft: true, pagination: false })).docs as Doc[]
  const mediaNamed = async (alt: string) => (await payload.count({ collection: 'media', where: { alt: { equals: alt } }, overrideAccess: true })).totalDocs
  const upload = async (name: string) => {
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#963' } }).png().toBuffer()
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name)
    f.append('alt', `zzop ${name}`)
    f.append('licence', 'Owned by the agency')
    const res = await rest('POST', 'v1/agency/files', key, f)
    expect(res.status).toBe(201)
    await payload.update({ collection: 'submissionFiles', id: res.body.id, data: { scanStatus: 'clean' } as never, overrideAccess: true, context: SERVER })
    return String(res.body.id)
  }
  /** An accepted article with no post yet, as the automatic path leaves it (approval off). */
  const acceptedWithoutPost = async (ref: string, opts: { manualPublish?: boolean; image?: string } = {}) => {
    const created = (await payload.create({
      ...quiet,
      collection: 'submissions',
      data: {
        agency: (await payload.find({ ...quiet, collection: 'agencies', where: { name: { equals: 'ZZOP agency' } } })).docs[0].id,
        externalRef: ref,
        contentType: 'article',
        title: `ZZOP ${ref}`,
        bodyMarkdown: '## Heading\n\nText.',
        ...(opts.image ? { heroImage: opts.image, images: [opts.image] } : {}),
        status: 'accepted',
        approvalRequired: false,
        manualPublishRequired: opts.manualPublish ?? true,
        contentHash: ref,
      } as never,
      context: { ...SERVER, disableRevalidate: true },
    })) as Doc
    return String(created.id)
  }

  const sweep = async () => {
    const admins = (await payload.find({ ...quiet, collection: 'users', where: { email: { equals: 'zzop-admin@example.test' } } })).docs
    for (const p of (await payload.find({ ...quiet, collection: 'posts', where: { title: { like: 'ZZOP' } }, draft: true, pagination: false })).docs)
      await payload.delete({ collection: 'posts', id: p.id, context: { disableRevalidate: true }, ...(admins[0] ? { user: person(admins[0] as Doc) as never, overrideAccess: false } : { overrideAccess: true }) })
    for (const m of (await payload.find({ ...quiet, collection: 'media', where: { alt: { like: 'zzop' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'media', id: m.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zzop' } }, pagination: false })).docs) {
      for (const j of (await payload.find({ ...quiet, collection: 'payload-jobs', where: { 'input.submission': { equals: d.id } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'payload-jobs', id: j.id })
      await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    }
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzop' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZOP' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const u of (await payload.find({ ...quiet, collection: 'users', where: { email: { like: 'zzop-' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    await sweep()
    await model().createIndexes()
    admin = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzop-admin@example.test', password: secret, role: 'admin' } as never })) as Doc
    author = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzop-author@example.test', password: secret, role: 'author' } as never })) as Doc
    await payload.create({
      ...quiet,
      collection: 'agencies',
      data: { name: 'ZZOP agency', contactEmail: 'zzop@example.test', keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey: secret } as never,
    })
  })
  afterAll(sweep)

  it('is enforced by the database: a second post for the same article is refused', async () => {
    const id = await acceptedWithoutPost('zzop-db')
    expect(await processSubmission(payload, options, id)).toBe('accepted')
    const second = payload.create({
      collection: 'posts',
      draft: true,
      data: { title: 'ZZOP second', slug: 'zzop-second', content: { root: { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', text: 'x', version: 1 }], version: 1 }], version: 1 } }, agencySubmission: id, _status: 'draft' } as never,
      overrideAccess: true,
      context: { ...SERVER, disableRevalidate: true },
    })
    await expect(second).rejects.toThrow()
    expect(await postsOf(id)).toHaveLength(1)
  })

  it('makes no second post when the save after the post fails, and goes on with the first once it can', async () => {
    const image = await upload('zzop-fail.png')
    const id = await acceptedWithoutPost('zzop-fail', { image })
    // The record breaks a rule the save checks, so saving the post id fails (as a database hiccup would).
    await model().updateOne({ _id: id }, { $set: { title: 'x'.repeat(200) } })
    await expect(processSubmission(payload, options, id)).rejects.toThrow()
    await expect(processSubmission(payload, options, id)).rejects.toThrow()
    expect(await postsOf(id)).toHaveLength(1)
    expect(await mediaNamed('zzop zzop-fail.png')).toBe(1)
    await model().updateOne({ _id: id }, { $set: { title: 'ZZOP zzop-fail' } })
    expect(await processSubmission(payload, options, id)).toBe('accepted')
    expect(await postsOf(id)).toHaveLength(1)
    expect(String((await stored(id)).post)).toBe(String((await postsOf(id))[0].id))
    expect(await mediaNamed('zzop zzop-fail.png')).toBe(1)
  })

  describe('claims', () => {
    it('expire: a claim left behind by a process that died does not block the article for ever', async () => {
      const id = await acceptedWithoutPost('zzop-stale')
      await model().updateOne({ _id: id }, { $set: { acceptLock: 'dead-process', acceptLockUntil: new Date(Date.now() - 1000) } })
      expect(await processSubmission(payload, options, id)).toBe('accepted')
      expect(await postsOf(id)).toHaveLength(1)
    })

    it('hold while they are renewed: nobody else takes a live claim', async () => {
      const id = await acceptedWithoutPost('zzop-live')
      const token = await claimForJob(payload, id)
      expect(token).toBeTruthy()
      expect(await claimForJob(payload, id)).toBeNull()
      expect(await processSubmission(payload, options, id)).toBe('busy')
      // Renewing pushes the expiry on; a claim renewed is never taken.
      const before = (await stored(id)).acceptLockUntil
      await keepClaim(payload, id, token!)
      const after = (await model().findById(id).lean()).acceptLockUntil as Date
      expect(after.getTime()).toBeGreaterThan(Date.now() + CLAIM_TTL_MS - 60_000)
      expect(before === undefined || after.getTime() >= Date.parse(String(before))).toBe(true)
      expect(await claimForJob(payload, id)).toBeNull()
      // A claim taken over after it expired cannot be renewed by the process that lost it.
      await model().updateOne({ _id: id }, { $set: { acceptLockUntil: new Date(Date.now() - 1000) } })
      const other = await claimForJob(payload, id)
      expect(other).toBeTruthy()
      await expect(keepClaim(payload, id, token!)).rejects.toThrow(/claim/i)
    })
  })

  describe('the admin retry', () => {
    it('finishes an accepted article with no post, as the admin; publishes it too when it arrived with manual publishing off', async () => {
      const manual = await acceptedWithoutPost('zzop-retry-manual')
      const automatic = await acceptedWithoutPost('zzop-retry-auto', { manualPublish: false })
      for (const id of [manual, automatic]) {
        const saved = (await payload.update({ collection: 'submissions', id, data: { finishNow: true } as never, user: person(admin) as never, overrideAccess: false, depth: 0, context: { disableRevalidate: true } })) as Doc
        expect(saved.finishNow ?? false).toBe(false)
      }
      expect((await postsOf(manual))[0]._status).toBe('draft')
      expect((await stored(manual)).status).toBe('accepted')
      expect((await stored(manual)).internalNotes).toMatch(/Finished by hand/)
      expect((await postsOf(automatic))[0]._status).toBe('published')
      expect((await stored(automatic)).status).toBe('published')
    })

    it('is an admin\'s only, and is refused while another process holds a live claim', async () => {
      const id = await acceptedWithoutPost('zzop-retry-refused')
      await expect(
        payload.update({ collection: 'submissions', id, data: { finishNow: true } as never, user: person(author) as never, overrideAccess: false, depth: 0 }),
      ).rejects.toMatchObject({ name: 'Forbidden' })
      const token = await claimForJob(payload, id)
      expect(token).toBeTruthy()
      await expect(
        payload.update({ collection: 'submissions', id, data: { finishNow: true } as never, user: person(admin) as never, overrideAccess: false, depth: 0 }),
      ).rejects.toThrow()
      expect(await postsOf(id)).toHaveLength(0)
    })
  })

  it('lets only one of three resends at once through, even without transactions', async () => {
    const sent = await rest('POST', 'v1/agency/submissions', key, { externalRef: 'zzop-resend', contentType: 'article', title: 'ZZOP resend', bodyMarkdown: 'Text.' })
    expect(sent.status).toBe(201)
    await payload.update({ collection: 'submissions', id: sent.body.id, data: { status: 'changes_requested', feedback: 'Again.' } as never, user: person(admin) as never, overrideAccess: false, depth: 0 })
    const db = payload.db as any
    const begin = db.beginTransaction
    db.beginTransaction = async () => null
    try {
      const all = await Promise.all(
        ['One', 'Two', 'Three'].map((t) => rest('PUT', `v1/agency/submissions/${sent.body.id}`, key, { externalRef: 'zzop-resend', contentType: 'article', title: `ZZOP resend ${t}`, bodyMarkdown: 'Text.' })),
      )
      expect(all.map((r) => r.status).sort(), JSON.stringify(all.map((r) => r.body))).toEqual([200, 409, 409])
    } finally {
      db.beginTransaction = begin
    }
    expect((await stored(sent.body.id)).revision).toBe(2)
  })
})
