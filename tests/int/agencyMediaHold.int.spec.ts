// @vitest-environment node
import 'dotenv/config'

import { getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'

import { graphql, rest } from '../helpers/routes'

/**
 * Images copied into media on accept stay out of visitors' sight until the
 * post is published: not in lists, not by id, not by file address, not over
 * GraphQL, for visitors and agency keys alike. Staff see them as usual. The
 * link from a post to its agency article is for staff only. Temporary
 * records: ZZMH, zzmh.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0, context: { disableRevalidate: true } } as const
const DAY = 86_400_000
const SERVER = { agencyContentServerWrite: true }

describe('copied images before the post is published', () => {
  let payload: Payload
  let admin: Doc
  let media: Doc
  let postId: string
  const secret = `zzmh-${Date.now()}`
  const other = `zzmh-other-${Date.now()}`
  const key = { Authorization: `agencies API-Key ${secret}` }
  const otherKey = { Authorization: `agencies API-Key ${other}` }
  let asAdmin: Record<string, string>
  const person = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'local-jwt' })
  const outsiders = (): [string, Record<string, string>][] => [
    ['a visitor', {}],
    ['the agency', key],
    ['another agency', otherKey],
  ]

  const sweep = async () => {
    const admins = (await payload.find({ ...quiet, collection: 'users', where: { email: { equals: 'zzmh-admin@example.test' } } })).docs
    for (const p of (await payload.find({ ...quiet, collection: 'posts', where: { title: { like: 'ZZMH' } }, draft: true, pagination: false })).docs)
      await payload.delete({ collection: 'posts', id: p.id, context: { disableRevalidate: true }, ...(admins[0] ? { user: person(admins[0] as Doc) as never, overrideAccess: false } : { overrideAccess: true }) })
    for (const m of (await payload.find({ ...quiet, collection: 'media', where: { alt: { like: 'zzmh' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'media', id: m.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zzmh' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzmh' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZMH' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const u of admins) await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    if ((payload.collections.media.config.upload as { handlers?: unknown[] }).handlers?.length) throw new Error('media has a storage adapter here: refusing to copy test images into it.')
    await sweep()
    admin = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzmh-admin@example.test', password: secret, role: 'admin' } as never })) as Doc
    asAdmin = { Authorization: `JWT ${(await rest('POST', 'users/login', {}, { email: 'zzmh-admin@example.test', password: secret })).body.token}` }
    for (const [name, apiKey] of [['ZZMH agency', secret], ['ZZMH other', other]])
      await payload.create({ ...quiet, collection: 'agencies', data: { name, contactEmail: `${apiKey}@example.test`, keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey } as never })
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#5a5' } }).png().toBuffer())], { type: 'image/png' }), 'zzmh-hero.png')
    f.append('alt', 'zzmh hero')
    f.append('licence', 'Owned by the agency')
    const file = (await rest('POST', 'v1/agency/files', key, f)).body
    await payload.update({ collection: 'submissionFiles', id: file.id, data: { scanStatus: 'clean' } as never, overrideAccess: true, context: SERVER })
    const sent = await rest('POST', 'v1/agency/submissions', key, { externalRef: 'zzmh-1', contentType: 'article', title: 'ZZMH one', bodyMarkdown: 'Text.', heroImage: file.id, images: [file.id] })
    await payload.update({ collection: 'submissions', id: sent.body.id, data: { status: 'accepted' } as never, user: person(admin) as never, overrideAccess: false, depth: 0 })
    postId = String(((await payload.findByID({ ...quiet, collection: 'submissions', id: sent.body.id })) as Doc).post)
    media = (await payload.find({ ...quiet, collection: 'media', where: { alt: { equals: 'zzmh hero' } } })).docs[0] as Doc
    expect(media).toBeTruthy()
  })
  afterAll(sweep)

  it('hides them from visitors and agencies: lists, by id, by file address and over GraphQL', async () => {
    for (const [who, headers] of outsiders()) {
      expect((await rest('GET', `media?where[alt][equals]=zzmh hero`, headers)).body.totalDocs, who).toBe(0)
      expect([403, 404], who).toContain((await rest('GET', `media/${media.id}`, headers)).status)
      expect([403, 404], who).toContain((await rest('GET', `media/file/${media.filename}`, headers)).status)
      const gql = await graphql(`{ allMedia(where: { alt: { equals: "zzmh hero" } }) { totalDocs } Media(id: "${media.id}") { id } }`, headers)
      expect(gql.data?.allMedia?.totalDocs ?? 0, who).toBe(0)
      expect(gql.data?.Media ?? null, who).toBeNull()
    }
  })

  it('shows them to staff as usual', async () => {
    expect((await rest('GET', `media/${media.id}`, asAdmin)).status).toBe(200)
    expect((await rest('GET', `media/file/${media.filename}`, asAdmin)).status).toBe(200)
  })

  it('keeps the link from a post to its agency article for staff only', async () => {
    for (const [who, headers] of outsiders()) {
      const res = await rest('GET', 'posts?where[agencySubmission][exists]=true', headers)
      expect(res.status === 400 || res.body.totalDocs === 0, `${who}: ${JSON.stringify(res.body).slice(0, 200)}`).toBe(true)
    }
    expect((await rest('GET', `posts/${postId}?draft=true`, asAdmin)).body.agencySubmission).toBeTruthy()
  })

  it('shows them once the post is published, and the published post still hides its link', async () => {
    expect((await rest('PATCH', `posts/${postId}`, asAdmin, { _status: 'published' })).status).toBe(200)
    for (const [who, headers] of outsiders()) {
      expect((await rest('GET', `media?where[alt][equals]=zzmh hero`, headers)).body.totalDocs, who).toBe(1)
      expect((await rest('GET', `media/file/${media.filename}`, headers)).status, who).toBe(200)
      const post = await rest('GET', `posts/${postId}`, headers)
      expect(post.status, who).toBe(200)
      expect(post.body.agencySubmission, who).toBeUndefined()
      const filtered = await rest('GET', 'posts?where[agencySubmission][exists]=true', headers)
      expect(filtered.status === 400 || filtered.body.totalDocs === 0, who).toBe(true)
    }
  })
})
