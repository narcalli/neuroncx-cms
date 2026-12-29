// @vitest-environment node
import 'dotenv/config'

import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'

import { graphql, rest } from '../helpers/routes'

/**
 * The live version of a post that came from an agency (spec section 7.3):
 * only an admin in person, or the automatic job, may publish it, unpublish
 * it, change its live version, restore a version to it or delete it. Payload
 * 3.84.1 saves a draft only when `draft` is set AND the status is not
 * published (collections/operations/utilities/update.js), so `?draft=true`
 * with `_status: published` publishes. Every route that can do that is tried
 * here for an author, a content owner and a staff API key. Temporary
 * records: ZZPG, zzpg.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0, context: { disableRevalidate: true } } as const
const DAY = 86_400_000

describe('agency posts: who may write the live version', () => {
  let payload: Payload
  let admin: Doc
  let postId: string
  let submissionId: string
  const password = `zzpg-${Date.now()}`
  const agencyKey = `zzpg-agency-${Date.now()}`
  const staffKeySecret = `zzpg-staffkey-${Date.now()}`
  const headers: Record<string, Record<string, string>> = {}
  const person = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'local-jwt' })
  const post = async () => (await payload.findByID({ ...quiet, collection: 'posts', id: postId })) as Doc
  const submission = async () => (await payload.findByID({ ...quiet, collection: 'submissions', id: submissionId })) as Doc
  const login = async (email: string) => {
    const res = await rest('POST', 'users/login', {}, { email, password })
    expect(res.status).toBe(200)
    return { Authorization: `JWT ${res.body.token}` }
  }

  const sweep = async () => {
    const admins = (await payload.find({ ...quiet, collection: 'users', where: { email: { equals: 'zzpg-admin@example.test' } } })).docs
    for (const p of (await payload.find({ ...quiet, collection: 'posts', where: { title: { like: 'ZZPG' } }, draft: true, pagination: false })).docs)
      await payload.delete({ collection: 'posts', id: p.id, context: { disableRevalidate: true }, ...(admins[0] ? { user: person(admins[0] as Doc) as never, overrideAccess: false } : { overrideAccess: true }) })
    for (const d of (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zzpg' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZPG' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const u of (await payload.find({ ...quiet, collection: 'users', where: { email: { like: 'zzpg-' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    await sweep()
    admin = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzpg-admin@example.test', password, role: 'admin', enableAPIKey: true, apiKey: staffKeySecret } as never })) as Doc
    await payload.create({ ...quiet, collection: 'users', data: { email: 'zzpg-author@example.test', password, role: 'author' } as never })
    await payload.create({ ...quiet, collection: 'users', data: { email: 'zzpg-owner@example.test', password, role: 'contentOwner' } as never })
    await payload.create({
      ...quiet,
      collection: 'agencies',
      data: { name: 'ZZPG agency', contactEmail: 'zzpg@example.test', keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey: agencyKey } as never,
    })
    headers.author = await login('zzpg-author@example.test')
    headers.owner = await login('zzpg-owner@example.test')
    headers.adminKey = { Authorization: `users API-Key ${staffKeySecret}` }
    headers.admin = await login('zzpg-admin@example.test')
    const sent = await rest('POST', 'v1/agency/submissions', { Authorization: `agencies API-Key ${agencyKey}` }, { externalRef: 'zzpg-1', contentType: 'article', title: 'ZZPG one', bodyMarkdown: 'Text.' })
    expect(sent.status).toBe(201)
    submissionId = sent.body.id
    await payload.update({ collection: 'submissions', id: submissionId, data: { status: 'accepted' } as never, user: person(admin) as never, overrideAccess: false, depth: 0 })
    postId = String((await submission()).post)
  })
  afterAll(sweep)

  const stillDraft = async () => {
    expect((await post())._status).toBe('draft')
    expect((await payload.find({ collection: 'posts', where: { id: { equals: postId } }, overrideAccess: false })).totalDocs).toBe(0)
    expect((await submission()).status).toBe('accepted')
  }

  describe.each(['author', 'owner', 'adminKey'])('as %s', (who) => {
    it('cannot publish with ?draft=true, in a single REST save', async () => {
      const res = await rest('PATCH', `posts/${postId}?draft=true`, headers[who], { _status: 'published' })
      expect(res.status, JSON.stringify(res.body)).toBe(403)
      await stillDraft()
    })

    it('cannot publish with ?draft=true, in a bulk REST save', async () => {
      const res = await rest('PATCH', `posts?where[id][equals]=${postId}&draft=true`, headers[who], { _status: 'published' })
      expect([400, 403], JSON.stringify(res.body)).toContain(res.status)
      await stillDraft()
    })

    it('cannot publish through autosave', async () => {
      const res = await rest('PATCH', `posts/${postId}?draft=true&autosave=true`, headers[who], { _status: 'published', title: 'ZZPG autosaved live' })
      expect(res.status, JSON.stringify(res.body)).toBe(403)
      await stillDraft()
    })

    it('cannot publish through GraphQL', async () => {
      const res = await graphql(`mutation { updatePost(id: "${postId}", draft: true, data: { _status: published }) { id _status } }`, headers[who])
      expect(res.errors?.[0]?.message, JSON.stringify(res)).toMatch(/Only an admin|not allowed|API key/i)
      await stillDraft()
    })

    it('can still save a real draft', async () => {
      if (who === 'adminKey') return // keys save drafts too, but this test keeps to people editing
      const res = await rest('PATCH', `posts/${postId}?draft=true`, headers[who], { title: `ZZPG one, edited by ${who}` })
      expect(res.status, JSON.stringify(res.body)).toBe(200)
      await stillDraft()
    })
  })

  describe('restoring a version', () => {
    let firstVersion: string
    beforeAll(async () => {
      // The admin publishes twice: v1 "ZZPG live one", then v2 "ZZPG live two".
      expect((await rest('PATCH', `posts/${postId}`, headers.admin, { _status: 'published', title: 'ZZPG live one' })).status).toBe(200)
      const versions = await payload.findVersions({ collection: 'posts', where: { parent: { equals: postId } }, sort: '-updatedAt', limit: 1, overrideAccess: true })
      firstVersion = String(versions.docs[0].id)
      expect((await rest('PATCH', `posts/${postId}`, headers.admin, { _status: 'published', title: 'ZZPG live two' })).status).toBe(200)
    })

    it.each(['author', 'owner', 'adminKey'])('is refused to %s when it would change the live version', async (who) => {
      const res = await rest('POST', `posts/versions/${firstVersion}`, headers[who])
      expect([400, 403], JSON.stringify(res.body)).toContain(res.status)
      expect((await post()).title).toBe('ZZPG live two')
    })

    it('is still allowed to an author as a draft (this site restores to drafts only)', async () => {
      const res = await rest('POST', `posts/versions/${firstVersion}?draft=true`, headers.author)
      expect(res.status, JSON.stringify(res.body)).toBe(200)
      expect((await post()).title).toBe('ZZPG live two')
    })
  })

  it('still lets an admin in person publish', async () => {
    const res = await rest('PATCH', `posts/${postId}?draft=true`, headers.admin, { _status: 'published', title: 'ZZPG admin live' })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect((await post())._status).toBe('published')
  })
})
