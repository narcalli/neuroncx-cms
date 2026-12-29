// @vitest-environment node
import 'dotenv/config'
import { existsSync, rmSync } from 'fs'
import path from 'path'

import { getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'
import { ADMIN_ONLY_MESSAGE, BUSY_MESSAGE, NOT_CLEAN_MESSAGE } from '@/plugins/agencyContent/review'
import { LIVE_ADMIN_ONLY_MESSAGE } from '@/plugins/agencyContent/target'

import { rest } from '../helpers/routes'

/**
 * The agency content API, step 5 (agency-content-api-spec.md section 7.3):
 * the admin path. Who may move an article, the accept steps (clean files
 * only, images copied into media, a draft post), accepting twice, a failure
 * halfway, and who may publish the post. Temporary records: ZZAR, zzar.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0, context: { disableRevalidate: true } } as const
const DAY = 86_400_000

/** An error's message, with a ValidationError's field messages after it (Payload keeps those in data.errors). */
const messageOf = (err: any): string => [err?.message, ...((err?.data?.errors ?? []) as { message?: string }[]).map((e) => e.message)].filter(Boolean).join(' | ')
const refused = async (work: Promise<unknown>, pattern: RegExp | string) => {
  const err = await work.then(
    () => null,
    (e) => e,
  )
  expect(err, 'expected the save to be refused').toBeTruthy()
  if (typeof pattern === 'string') expect(messageOf(err)).toContain(pattern)
  else expect(messageOf(err)).toMatch(pattern)
}

describe('agency articles: the admin path', () => {
  let payload: Payload
  let admin: Doc
  let author: Doc
  let owner: Doc
  const secret = `zzar-${Date.now()}`
  const key = { Authorization: `agencies API-Key ${secret}` }
  const person = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'local-jwt' })
  const withKey = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'api-key' })
  const move = (id: string, data: Doc, user: Doc) =>
    payload.update({ collection: 'submissions', id, data: data as never, user: user as never, overrideAccess: false, depth: 0, context: { disableRevalidate: true } })
  const stored = async (id: string) => (await payload.findByID({ ...quiet, collection: 'submissions', id })) as Doc
  const mediaCount = async () => (await payload.count({ collection: 'media', where: { alt: { like: 'zzar' } }, overrideAccess: true })).totalDocs
  const postsFrom = async (id: string) => (await payload.find({ ...quiet, collection: 'posts', where: { agencySubmission: { equals: id } }, draft: true, pagination: false })).docs as Doc[]

  const upload = async (name: string, credit?: string) => {
    const bytes = await sharp({ create: { width: 16, height: 9, channels: 3, background: '#a33' } }).png().toBuffer()
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name)
    f.append('alt', `zzar ${name}`)
    f.append('licence', 'Owned by the agency')
    if (credit) f.append('credit', credit)
    const res = await rest('POST', 'v1/agency/files', key, f)
    expect(res.status).toBe(201)
    return String(res.body.id)
  }
  const clean = (id: string) => payload.update({ collection: 'submissionFiles', id, data: { scanStatus: 'clean', manualScanReason: 'Checked by hand for the test.' } as never, user: person(admin) as never, overrideAccess: false })
  const send = async (ref: string, files: { hero?: string; images?: string[] } = {}) => {
    const res = await rest('POST', 'v1/agency/submissions', key, {
      externalRef: ref,
      contentType: 'article',
      title: `ZZAR ${ref}`,
      bodyMarkdown: '## A heading\n\nA paragraph with a [link](https://example.com).',
      topic: 'zzar-topic',
      ...(files.hero ? { heroImage: files.hero } : {}),
      images: files.images ?? [],
      metaTitle: `ZZAR ${ref} meta`,
      metaDescription: 'ZZAR description.',
    })
    expect(res.status, JSON.stringify(res.body)).toBe(201)
    return String(res.body.id)
  }

  const sweep = async () => {
    // Agency posts can be deleted by an admin in person only (src/plugins/agencyContent/target.ts).
    const admins = (await payload.find({ ...quiet, collection: 'users', where: { email: { equals: 'zzar-admin@example.test' } } })).docs
    const remover = admins[0] ? { user: { ...admins[0], collection: 'users', _strategy: 'local-jwt' } as never, overrideAccess: false } : { overrideAccess: true }
    for (const p of (await payload.find({ ...quiet, collection: 'posts', where: { title: { like: 'ZZAR' } }, draft: true, pagination: false })).docs)
      await payload.delete({ collection: 'posts', id: p.id, context: { disableRevalidate: true }, ...(p.agencySubmission ? remover : { overrideAccess: true }) })
    for (const m of (await payload.find({ ...quiet, collection: 'media', where: { alt: { like: 'zzar' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'media', id: m.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zzar' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzar' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZAR' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'categories', where: { slug: { like: 'zzar-' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'categories', id: d.id })
    for (const u of (await payload.find({ ...quiet, collection: 'users', where: { email: { like: 'zzar-' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    // Copies go into media: on this machine media has no storage adapter (no S3 keys), so files stay on disk.
    // If that ever changes, stop: these tests must not write to a real bucket.
    const mediaUpload = payload.collections.media.config.upload as { handlers?: unknown[] }
    if (mediaUpload.handlers?.length) throw new Error('media has a storage adapter here: refusing to copy test images into it.')
    await sweep()
    const password = `zzar-${Date.now()}`
    admin = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzar-admin@example.test', password, role: 'admin' } as never })) as Doc
    author = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzar-author@example.test', password, role: 'author' } as never })) as Doc
    owner = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzar-owner@example.test', password, role: 'contentOwner' } as never })) as Doc
    await payload.create({
      ...quiet,
      collection: 'agencies',
      data: { name: 'ZZAR agency', contactEmail: 'zzar@example.test', keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey: secret } as never,
    })
    await payload.create({ ...quiet, collection: 'categories', data: { title: 'ZZAR topic', slug: 'zzar-topic' } as never })
  })
  afterAll(sweep)

  describe('who may decide', () => {
    it('lets only an admin in person move an article: not an author, a content owner, an admin key or a script', async () => {
      const id = await send('zzar-who')
      for (const user of [person(author), person(owner), withKey(admin)]) {
        await expect(move(id, { status: 'rejected', feedback: 'No.' }, user)).rejects.toMatchObject({ name: 'Forbidden' })
      }
      await refused(payload.update({ collection: 'submissions', id, data: { status: 'accepted' } as never, overrideAccess: true }), ADMIN_ONLY_MESSAGE)
      expect((await stored(id)).status).toBe('in_review')
    })

    it('needs feedback to ask for changes or to reject, and records who decided and when', async () => {
      const id = await send('zzar-feedback')
      await refused(move(id, { status: 'changes_requested' }, person(admin)), /Tell the agency/)
      await refused(move(id, { status: 'rejected', feedback: '   ' }, person(admin)), /Tell the agency/)
      const asked = (await move(id, { status: 'changes_requested', feedback: 'Shorter, please.' }, person(admin))) as Doc
      expect(asked).toMatchObject({ status: 'changes_requested', feedback: 'Shorter, please.' })
      expect(String(asked.decidedBy?.id ?? asked.decidedBy)).toBe(String(admin.id))
      expect(Date.parse(asked.decidedAt)).toBeGreaterThan(Date.now() - 60_000)
      // The agency resends; an admin rejects it.
      const resent = await rest('PUT', `v1/agency/submissions/${id}`, key, {
        externalRef: 'zzar-feedback',
        contentType: 'article',
        title: 'ZZAR shorter',
        bodyMarkdown: 'Shorter.',
      })
      expect(resent.body).toMatchObject({ status: 'in_review', revision: 2, feedback: null })
      expect((await move(id, { status: 'rejected', feedback: 'Off topic.' }, person(admin))).status).toBe('rejected')
      expect((await rest('GET', `v1/agency/submissions/${id}`, key)).body).toMatchObject({ status: 'rejected', feedback: 'Off topic.' })
    })

    it('allows only the moves in the spec', async () => {
      const id = await send('zzar-moves')
      await refused(move(id, { status: 'published' }, person(admin)), /cannot be set to published/)
      await move(id, { status: 'rejected', feedback: 'No.' }, person(admin))
      for (const to of ['in_review', 'accepted', 'changes_requested'])
        await refused(move(id, { status: to, feedback: 'x' }, person(admin)), /An article that is rejected cannot be set/)
      // Notes and feedback can still be edited without a move.
      expect((await move(id, { internalNotes: 'Kept on file.' }, person(admin))).internalNotes).toBe('Kept on file.')
    })
  })

  describe('accepting', () => {
    it('refuses while any image is not clean, and copies nothing', async () => {
      const hero = await upload('zzar-pending.png')
      const id = await send('zzar-pending', { hero, images: [hero] })
      const before = await mediaCount()
      await refused(move(id, { status: 'accepted' }, person(admin)), NOT_CLEAN_MESSAGE)
      expect((await stored(id)).status).toBe('in_review')
      expect(await mediaCount()).toBe(before)
      expect(await postsFrom(id)).toHaveLength(0)
    })

    it('copies each image into media once, with alt text and credit, and creates one draft post linked back', async () => {
      const hero = await upload('zzar-hero.png', 'ZZ Studio')
      const extra = await upload('zzar-extra.png')
      await clean(hero)
      await clean(extra)
      const id = await send('zzar-accept', { hero, images: [hero, extra] })
      const before = await mediaCount()
      const accepted = (await move(id, { status: 'accepted' }, person(admin))) as Doc
      expect(accepted.status).toBe('accepted')
      expect(await mediaCount()).toBe(before + 2)
      const posts = await postsFrom(id)
      expect(posts).toHaveLength(1)
      const post = posts[0]
      expect(String(accepted.post?.id ?? accepted.post)).toBe(String(post.id))
      expect(post).toMatchObject({ _status: 'draft', title: 'ZZAR zzar-accept', meta: { title: 'ZZAR zzar-accept meta', description: 'ZZAR description.' } })
      expect(post.content.root.children.some((n: Doc) => n.type === 'heading')).toBe(true)
      const heroMedia = (await payload.findByID({ ...quiet, collection: 'media', id: post.heroImage })) as Doc
      expect(heroMedia.alt).toBe('zzar zzar-hero.png')
      expect(JSON.stringify(heroMedia.caption)).toContain('Credit: ZZ Studio')
      expect(existsSync(path.join((payload.collections.media.config.upload as { staticDir: string }).staticDir, heroMedia.filename))).toBe(true)
      // Nothing is live: the post has no published version, and visitors cannot read it.
      expect((await payload.find({ collection: 'posts', where: { id: { equals: post.id } }, overrideAccess: false })).totalDocs).toBe(0)
      expect((await rest('GET', `v1/agency/submissions/${id}`, key)).body).toMatchObject({ status: 'accepted', publishedUrl: null })
    })

    it('creates one post when accepted twice, one after the other or both at once', async () => {
      const id = await send('zzar-twice')
      await move(id, { status: 'accepted' }, person(admin))
      const again = (await move(id, { status: 'accepted' }, person(admin))) as Doc
      expect(again.status).toBe('accepted')
      expect(await postsFrom(id)).toHaveLength(1)

      const file = await upload('zzar-race.png')
      await clean(file)
      const raced = await send('zzar-race', { hero: file, images: [file] })
      const before = await mediaCount()
      const both = await Promise.allSettled([move(raced, { status: 'accepted' }, person(admin)), move(raced, { status: 'accepted' }, person(admin))])
      expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
      const lost = both.find((r) => r.status === 'rejected') as PromiseRejectedResult
      // Refused by the claim, or by the database first when both saves reach the record together.
      expect(messageOf(lost.reason)).toMatch(new RegExp(`${BUSY_MESSAGE.slice(0, 30)}|write conflict|transaction`, 'i'))
      expect(await postsFrom(raced)).toHaveLength(1)
      expect(await mediaCount()).toBe(before + 1)
      expect((await stored(raced)).status).toBe('accepted')
    })

    it('undoes a failure halfway: the copies made so far are removed, no post, still in review, and it can be accepted after', async () => {
      const first = await upload('zzar-half-1.png')
      const second = await upload('zzar-half-2.png')
      await clean(first)
      await clean(second)
      const id = await send('zzar-half', { hero: first, images: [first, second] })
      // The second image's file goes missing from storage: the first is copied, then the copy of the second fails.
      const secondDoc = (await payload.findByID({ ...quiet, collection: 'submissionFiles', id: second })) as Doc
      const dir = (payload.collections.submissionFiles.config.upload as { staticDir: string }).staticDir
      const filePath = path.join(dir, secondDoc.filename)
      const kept = await sharp(filePath).toBuffer()
      rmSync(filePath)
      const before = await mediaCount()
      const mediaDir = (payload.collections.media.config.upload as { staticDir: string }).staticDir
      await refused(move(id, { status: 'accepted' }, person(admin)), /ENOENT|no such file|could not be read/i)
      expect(await mediaCount()).toBe(before)
      const leftover = (await payload.find({ ...quiet, collection: 'media', where: { alt: { equals: 'zzar zzar-half-1.png' } }, pagination: false })).docs
      expect(leftover).toHaveLength(0)
      expect(await postsFrom(id)).toHaveLength(0)
      const after = await stored(id)
      expect(after.status).toBe('in_review')
      expect(after.post ?? null).toBeNull()
      // The claim is released: once the file is back, the article is accepted.
      await sharp(kept).toFile(filePath)
      expect((await move(id, { status: 'accepted' }, person(admin))).status).toBe('accepted')
      expect(await postsFrom(id)).toHaveLength(1)
      expect(existsSync(mediaDir)).toBe(true)
    })
  })

  describe('publishing the post', () => {
    let submissionId: string
    let postId: string
    beforeAll(async () => {
      submissionId = await send('zzar-publish')
      await move(submissionId, { status: 'accepted' }, person(admin))
      postId = String((await postsFrom(submissionId))[0].id)
    })
    const save = (data: Doc, user: Doc, draft: boolean) =>
      payload.update({ collection: 'posts', id: postId, data: data as never, user: user as never, overrideAccess: false, draft, depth: 0, context: { disableRevalidate: true } })

    it('lets editors save drafts, but not an author, a content owner or a key publish it, change its live version or delete it', async () => {
      expect((await save({ title: 'ZZAR zzar-publish, edited' }, person(author), true)).title).toBe('ZZAR zzar-publish, edited')
      for (const user of [person(author), person(owner), withKey(admin)]) {
        await expect(save({ _status: 'published' }, user, false)).rejects.toThrow(user._strategy === 'api-key' ? /API key|Publishing|admin/ : LIVE_ADMIN_ONLY_MESSAGE)
        await expect(payload.delete({ collection: 'posts', id: postId, user: user as never, overrideAccess: false, context: { disableRevalidate: true } })).rejects.toThrow()
      }
      // A script with no user is refused too: only the automatic job may publish without an admin.
      await expect(payload.update({ collection: 'posts', id: postId, data: { _status: 'published' } as never, overrideAccess: true, context: { disableRevalidate: true } })).rejects.toThrow(LIVE_ADMIN_ONLY_MESSAGE)
      expect((await payload.findByID({ ...quiet, collection: 'posts', id: postId })) as Doc).toMatchObject({ _status: 'draft' })
      expect((await stored(submissionId)).status).toBe('accepted')
    })

    it('marks the article published, with its address, when an admin publishes the post', async () => {
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://site.test')
      try {
        const published = (await save({ _status: 'published' }, person(admin), false)) as Doc
        expect(published._status).toBe('published')
        const after = await stored(submissionId)
        expect(after.status).toBe('published')
        expect(after.publishedUrl).toBe(`https://site.test/posts/${published.slug}`)
        expect((await rest('GET', `v1/agency/submissions/${submissionId}`, key)).body).toMatchObject({ status: 'published', publishedUrl: `https://site.test/posts/${published.slug}` })
        // Published articles cannot be changed through the API in version 1.
        const resend = await rest('PUT', `v1/agency/submissions/${submissionId}`, key, { externalRef: 'zzar-publish', contentType: 'article', title: 'x', bodyMarkdown: 'x' })
        expect(resend.status).toBe(409)
        // Unpublishing is an admin's too.
        await expect(save({ _status: 'draft' }, person(author), false)).rejects.toThrow(LIVE_ADMIN_ONLY_MESSAGE)
      } finally {
        vi.unstubAllEnvs()
      }
    })

    it('leaves posts that did not come from an agency as they were', async () => {
      const own = (await payload.create({
        ...quiet,
        collection: 'posts',
        draft: true,
        data: { title: 'ZZAR own post', slug: 'zzar-own-post', content: { root: { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', text: 'x', version: 1 }], version: 1 }], version: 1 } }, _status: 'draft' } as never,
      })) as Doc
      const published = await payload.update({ collection: 'posts', id: own.id, data: { _status: 'published' } as never, user: person(author) as never, overrideAccess: false, depth: 0, context: { disableRevalidate: true } })
      expect((published as Doc)._status).toBe('published')
      await expect(payload.update({ collection: 'posts', id: own.id, data: { agencySubmission: submissionId } as never, user: person(admin) as never, overrideAccess: false, depth: 0, context: { disableRevalidate: true } })).resolves.toMatchObject({})
      expect(((await payload.findByID({ ...quiet, collection: 'posts', id: own.id })) as Doc).agencySubmission ?? null).toBeNull()
    })
  })
})
