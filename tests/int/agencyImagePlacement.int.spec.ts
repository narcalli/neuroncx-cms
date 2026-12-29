// @vitest-environment node
import 'dotenv/config'

import { createPayloadRequest, getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'
import { submissionEndpoints } from '@/plugins/agencyContent/endpoints/submissions'
import { neuroncxAgencyOptions } from '@/plugins/agencyContent/neuroncx'

import { ORIGIN, rest } from '../helpers/routes'

/**
 * Placing images (agency-content-api-spec.md section 6, Text rules): a line
 * holding only {{image:FILE_ID}} becomes a Media block at that point in the
 * draft. The file must be listed in images. A marker for any other file, or
 * not alone on its line, is 422. With manual publishing off, every listed
 * image must be placed or be the cover. Temporary records: ZZIP, zzip.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0, context: { disableRevalidate: true } } as const
const DAY = 86_400_000
const SERVER = { agencyContentServerWrite: true }

describe('placing images in an agency article', () => {
  let payload: Payload
  let admin: Doc
  let A: string
  let B: string
  let C: string
  let foreign: string
  const secret = `zzip-${Date.now()}`
  const otherSecret = `zzip-other-${Date.now()}`
  const key = { Authorization: `agencies API-Key ${secret}` }
  const person = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'local-jwt' })
  const upload = async (headers: Record<string, string>, name: string) => {
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#a5a' } }).png().toBuffer())], { type: 'image/png' }), name)
    f.append('alt', `zzip ${name}`)
    f.append('licence', 'Owned by the agency')
    const res = await rest('POST', 'v1/agency/files', headers, f)
    expect(res.status).toBe(201)
    await payload.update({ collection: 'submissionFiles', id: res.body.id, data: { scanStatus: 'clean' } as never, overrideAccess: true, context: SERVER })
    return String(res.body.id)
  }
  const article = (ref: string, bodyMarkdown: string, extra: Doc = {}) => ({ externalRef: ref, contentType: 'article', title: `ZZIP ${ref}`, bodyMarkdown, ...extra })
  const send = (body: Doc) => rest('POST', 'v1/agency/submissions', key, body)
  /** The same endpoint, built with manual publishing off. */
  const sendAutomatic = async (body: Doc) => {
    const create = submissionEndpoints({ ...neuroncxAgencyOptions(), requireApproval: true, requireManualPublish: false })[0]
    const req = await createPayloadRequest({
      config: await config,
      request: new Request(`${ORIGIN}/api/v1/agency/submissions`, { method: 'POST', headers: { ...key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    })
    const res = await create.handler(req)
    return { status: res.status, body: await res.json() }
  }
  const markdownProblems = (res: { body: Doc }) => ((res.body.error?.fields ?? []) as Doc[]).map((f) => `${f.field}: ${f.message}`)

  const sweep = async () => {
    const admins = (await payload.find({ ...quiet, collection: 'users', where: { email: { equals: 'zzip-admin@example.test' } } })).docs
    for (const p of (await payload.find({ ...quiet, collection: 'posts', where: { title: { like: 'ZZIP' } }, draft: true, pagination: false })).docs)
      await payload.delete({ collection: 'posts', id: p.id, context: { disableRevalidate: true }, ...(admins[0] ? { user: person(admins[0] as Doc) as never, overrideAccess: false } : { overrideAccess: true }) })
    for (const m of (await payload.find({ ...quiet, collection: 'media', where: { alt: { like: 'zzip' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'media', id: m.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zzip' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzip' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZIP' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const u of admins) await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    if ((payload.collections.media.config.upload as { handlers?: unknown[] }).handlers?.length) throw new Error('media has a storage adapter here: refusing to copy test images into it.')
    await sweep()
    admin = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzip-admin@example.test', password: secret, role: 'admin' } as never })) as Doc
    for (const [name, apiKey] of [['ZZIP agency', secret], ['ZZIP other', otherSecret]])
      await payload.create({ ...quiet, collection: 'agencies', data: { name, contactEmail: `${apiKey}@example.test`, keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey } as never })
    A = await upload(key, 'zzip-a.png')
    B = await upload(key, 'zzip-b.png')
    C = await upload(key, 'zzip-c.png')
    foreign = await upload({ Authorization: `agencies API-Key ${otherSecret}` }, 'zzip-foreign.png')
  })
  afterAll(sweep)

  it('takes a marker on a line of its own, for a listed image', async () => {
    const res = await send(article('zzip-ok', `## Campus\n\nIntro text.\n\n{{image:${A}}}\n\n  {{image:${B}}}  \n\nMore text.`, { images: [A, B] }))
    expect(res.status, JSON.stringify(res.body)).toBe(201)
  })

  it('refuses a marker for a file not listed in images, one that does not exist, or another agency\'s, with 422', async () => {
    for (const [ref, id] of [['zzip-unlisted', C], ['zzip-missing', '000000000000000000000000'], ['zzip-foreign', foreign], ['zzip-garbage', 'not-an-id']] as const) {
      const res = await send(article(ref, `Text.\n\n{{image:${id}}}\n\nMore.`, { images: [A] }))
      expect(res.status, ref).toBe(422)
      expect(markdownProblems(res), ref).toContain(`bodyMarkdown: {{image:${id}}} is not one of this article's images. List the file in images first.`)
    }
  })

  it('refuses a marker that is not alone on its line, with 422', async () => {
    for (const md of [`See {{image:${A}}} here.`, `- {{image:${A}}}`, `> {{image:${A}}}`, `{{image:${A}}} and text`, `## {{image:${A}}}`]) {
      const res = await send(article(`zzip-misplaced-${Math.random().toString(36).slice(2, 8)}`, `Intro.\n\n${md}`, { images: [A] }))
      expect(res.status, md).toBe(422)
      expect(markdownProblems(res), md).toContain('bodyMarkdown: Put each {{image:FILE_ID}} on a line of its own.')
    }
    const twice = await send(article('zzip-twice', `{{image:${A}}}\n\n{{image:${A}}}`, { images: [A] }))
    expect(markdownProblems(twice)).toContain(`bodyMarkdown: {{image:${A}}} is placed twice. Place each image once.`)
  })

  it('says how to place images when an image link is sent', async () => {
    const res = await send(article('zzip-link', '![campus](https://example.com/a.png)', { images: [A] }))
    expect(markdownProblems(res)).toContain('bodyMarkdown: Remove image links. Send images as files, list them in images, and place each with a line {{image:FILE_ID}}.')
  })

  it('with manual publishing off, needs every listed image placed or used as the cover', async () => {
    const unplaced = await sendAutomatic(article('zzip-auto-unplaced', `Text.\n\n{{image:${A}}}`, { images: [A, B] }))
    expect(unplaced.status).toBe(422)
    expect(unplaced.body.error.fields).toEqual([{ field: 'images[1]', message: `Place this image with a line {{image:${B}}}, or make it the heroImage.` }])
    const asCover = await sendAutomatic(article('zzip-auto-cover', `Text.\n\n{{image:${A}}}`, { images: [A, B], heroImage: B }))
    expect(asCover.status, JSON.stringify(asCover.body)).toBe(201)
    // With manual publishing on, an editor may still place the rest.
    expect((await send(article('zzip-manual-unplaced', `Text.\n\n{{image:${A}}}`, { images: [A, B] }))).status).toBe(201)
  })

  it('puts a Media block with the copied image at that point in the draft', async () => {
    const sent = await send(article('zzip-place', `Before.\n\n{{image:${A}}}\n\nBetween.\n\n{{image:${B}}}\n\nAfter.`, { images: [A, B] }))
    expect(sent.status).toBe(201)
    await payload.update({ collection: 'submissions', id: sent.body.id, data: { status: 'accepted' } as never, user: person(admin) as never, overrideAccess: false, depth: 0 })
    const postId = String(((await payload.findByID({ ...quiet, collection: 'submissions', id: sent.body.id })) as Doc).post)
    const post = (await payload.findByID({ ...quiet, collection: 'posts', id: postId, draft: true })) as Doc
    const kinds = (post.content.root.children as Doc[]).map((n) => (n.type === 'block' ? `block:${n.fields.blockType}` : n.type))
    expect(kinds).toEqual(['paragraph', 'block:mediaBlock', 'paragraph', 'block:mediaBlock', 'paragraph'])
    const placed = (post.content.root.children as Doc[]).filter((n) => n.type === 'block').map((n) => String(n.fields.media))
    const copies = await Promise.all(
      ['zzip zzip-a.png', 'zzip zzip-b.png'].map(async (alt) => String((await payload.find({ ...quiet, collection: 'media', where: { alt: { equals: alt } }, sort: '-createdAt', limit: 1 })).docs[0].id)),
    )
    expect(placed).toEqual(copies)
  })
})
