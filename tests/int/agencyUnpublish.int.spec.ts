// @vitest-environment node
import 'dotenv/config'

import { getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'

import { rest } from '../helpers/routes'

/**
 * An agency post unpublished by an admin: its images are hidden from
 * visitors again, unless other published content uses them; the agency sees
 * its article back at accepted, with no address. A draft save on the live
 * post hides nothing. Publishing it again shows them again. Temporary
 * records: ZZUP, zzup.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0, context: { disableRevalidate: true } } as const
const DAY = 86_400_000
const SERVER = { agencyContentServerWrite: true }

describe('unpublishing an agency post', () => {
  let payload: Payload
  let admin: Doc
  let asAdmin: Record<string, string>
  let asAuthor: Record<string, string>
  let submissionId: string
  let postId: string
  let hero: Doc
  let placed: Doc
  let otherPostId: string
  const secret = `zzup-${Date.now()}`
  const key = { Authorization: `agencies API-Key ${secret}` }
  const person = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'local-jwt' })
  const visible = async (m: Doc) => ({
    listed: (await rest('GET', `media?where[id][equals]=${m.id}`, {})).body.totalDocs === 1,
    file: (await rest('GET', `media/file/${m.filename}`, {})).status === 200,
  })
  const upload = async (name: string) => {
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#c93' } }).png().toBuffer())], { type: 'image/png' }), name)
    f.append('alt', `zzup ${name}`)
    f.append('licence', 'Owned by the agency')
    const res = await rest('POST', 'v1/agency/files', key, f)
    await payload.update({ collection: 'submissionFiles', id: res.body.id, data: { scanStatus: 'clean' } as never, overrideAccess: true, context: SERVER })
    return String(res.body.id)
  }

  const sweep = async () => {
    const admins = (await payload.find({ ...quiet, collection: 'users', where: { email: { equals: 'zzup-admin@example.test' } } })).docs
    for (const p of (await payload.find({ ...quiet, collection: 'posts', where: { title: { like: 'ZZUP' } }, draft: true, pagination: false })).docs)
      await payload.delete({ collection: 'posts', id: p.id, context: { disableRevalidate: true }, ...(admins[0] ? { user: person(admins[0] as Doc) as never, overrideAccess: false } : { overrideAccess: true }) })
    for (const m of (await payload.find({ ...quiet, collection: 'media', where: { alt: { like: 'zzup' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'media', id: m.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zzup' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzup' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZUP' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const u of (await payload.find({ ...quiet, collection: 'users', where: { email: { like: 'zzup-' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    if ((payload.collections.media.config.upload as { handlers?: unknown[] }).handlers?.length) throw new Error('media has a storage adapter here: refusing to copy test images into it.')
    await sweep()
    admin = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzup-admin@example.test', password: secret, role: 'admin' } as never })) as Doc
    await payload.create({ ...quiet, collection: 'users', data: { email: 'zzup-author@example.test', password: secret, role: 'author' } as never })
    asAdmin = { Authorization: `JWT ${(await rest('POST', 'users/login', {}, { email: 'zzup-admin@example.test', password: secret })).body.token}` }
    asAuthor = { Authorization: `JWT ${(await rest('POST', 'users/login', {}, { email: 'zzup-author@example.test', password: secret })).body.token}` }
    await payload.create({
      ...quiet,
      collection: 'agencies',
      data: { name: 'ZZUP agency', contactEmail: 'zzup@example.test', keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey: secret } as never,
    })
    const a = await upload('zzup-hero.png')
    const b = await upload('zzup-placed.png')
    const sent = await rest('POST', 'v1/agency/submissions', key, { externalRef: 'zzup-1', contentType: 'article', title: 'ZZUP one', bodyMarkdown: `Text.\n\n{{image:${b}}}\n\nMore.`, heroImage: a, images: [a, b] })
    submissionId = sent.body.id
    await payload.update({ collection: 'submissions', id: submissionId, data: { status: 'accepted' } as never, user: person(admin) as never, overrideAccess: false })
    postId = String(((await payload.findByID({ ...quiet, collection: 'submissions', id: submissionId })) as Doc).post)
    hero = (await payload.find({ ...quiet, collection: 'media', where: { alt: { equals: 'zzup zzup-hero.png' } } })).docs[0] as Doc
    placed = (await payload.find({ ...quiet, collection: 'media', where: { alt: { equals: 'zzup zzup-placed.png' } } })).docs[0] as Doc
    expect((await rest('PATCH', `posts/${postId}`, asAdmin, { _status: 'published' })).status).toBe(200)
  })
  afterAll(sweep)

  it('shows both images while the post is live, and a draft save on it hides nothing', async () => {
    expect(await visible(hero)).toEqual({ listed: true, file: true })
    expect(await visible(placed)).toEqual({ listed: true, file: true })
    expect((await rest('PATCH', `posts/${postId}?draft=true`, asAuthor, { title: 'ZZUP one, draft edit' })).status).toBe(200)
    expect(await visible(hero)).toEqual({ listed: true, file: true })
    expect((await rest('GET', `v1/agency/submissions/${submissionId}`, key)).body.status).toBe('published')
  })

  it('hides them again when an admin unpublishes, and the agency sees its article back at accepted', async () => {
    expect((await rest('PATCH', `posts/${postId}`, asAdmin, { _status: 'draft' })).status).toBe(200)
    expect(await visible(hero)).toEqual({ listed: false, file: false })
    expect(await visible(placed)).toEqual({ listed: false, file: false })
    expect((await rest('GET', `v1/agency/submissions/${submissionId}`, key)).body).toMatchObject({ status: 'accepted', publishedUrl: null })
  })

  it('shows them again when it is published again', async () => {
    expect((await rest('PATCH', `posts/${postId}`, asAdmin, { _status: 'published' })).status).toBe(200)
    expect(await visible(hero)).toEqual({ listed: true, file: true })
    expect((await rest('GET', `v1/agency/submissions/${submissionId}`, key)).body.status).toBe('published')
  })

  it('keeps an image visible that other published content uses', async () => {
    const other = (await payload.create({
      ...quiet,
      collection: 'posts',
      data: { title: 'ZZUP other post', slug: 'zzup-other-post', heroImage: hero.id, content: { root: { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', text: 'x', version: 1 }], version: 1 }], version: 1 } }, _status: 'published' } as never,
    })) as Doc
    otherPostId = String(other.id)
    expect((await rest('PATCH', `posts/${postId}`, asAdmin, { _status: 'draft' })).status).toBe(200)
    expect(await visible(hero)).toEqual({ listed: true, file: true })
    expect(await visible(placed)).toEqual({ listed: false, file: false })
    expect(otherPostId).toBeTruthy()
  })
})
