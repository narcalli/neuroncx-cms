// @vitest-environment node
import 'dotenv/config'

import { getPayload, type Payload, type Where } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'

import { graphql, rest, type Res } from '../helpers/routes'

/**
 * The agency content API, step 4 (agency-content-api-spec.md section 6):
 * POST, GET, list and PUT /api/v1/agency/submissions. Every agency response
 * in this file is kept and checked at the end for internalNotes. Temporary
 * records: ZZAS, zzas.
 */

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0 } as const
const DAY = 86_400_000
const SECRET_NOTE = 'ZZAS internal note: do not show the agency'

describe('agency submissions', () => {
  let payload: Payload
  let agencyA: Doc
  let fileA: string
  let fileA2: string
  let fileB: string
  const keys = { A: `zzas-a-${Date.now()}`, B: `zzas-b-${Date.now()}`, C: `zzas-c-${Date.now()}`, old: `zzas-old-${Date.now()}` }
  const header = (k: string) => ({ Authorization: `agencies API-Key ${k}` })
  const A = header(keys.A)
  const B = header(keys.B)
  const C = header(keys.C)
  const seen: Res[] = []
  const call = async (method: 'GET' | 'POST' | 'PUT', path: string, key: Record<string, string>, body?: unknown) => {
    const res = await rest(method, `v1/agency/${path}`, key, body)
    seen.push(res)
    return res
  }
  const article = (ref: string, extra: Doc = {}) => ({
    externalRef: ref,
    contentType: 'article',
    title: 'How to Apply for B.Tech at DSU',
    bodyMarkdown: '## Before you apply\n\nText here, with a [link](https://example.com).',
    topic: 'zzas-admissions',
    heroImage: fileA,
    images: [fileA],
    metaTitle: 'How to Apply for B.Tech at DSU',
    metaDescription: 'A step-by-step guide to applying for B.Tech at DSU.',
    ...extra,
  })
  const sweep = async () => {
    for (const slug of ['submissions', 'submissionFiles'] as const) {
      const where: Where = slug === 'submissions' ? { externalRef: { like: 'zzas' } } : { originalName: { like: 'zzas' } }
      for (const d of (await payload.find({ ...quiet, collection: slug, where, pagination: false })).docs) await payload.delete({ ...quiet, collection: slug, id: d.id })
    }
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZAS' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'categories', where: { slug: { like: 'zzas-' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'categories', id: d.id })
    for (const u of (await payload.find({ ...quiet, collection: 'users', where: { email: { like: 'zzas-' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }
  const upload = async (key: Record<string, string>, name: string) => {
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#335' } }).png().toBuffer()
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name)
    f.append('alt', 'A blue square')
    f.append('licence', 'Owned by the agency')
    const res = await rest('POST', 'v1/agency/files', key, f)
    expect(res.status).toBe(201)
    return String(res.body.id)
  }
  const agency = (name: string, apiKey: string, extra: Doc = {}) =>
    payload.create({
      ...quiet,
      collection: 'agencies',
      data: { name, contactEmail: `${name.replace(/\W+/g, '-').toLowerCase()}@example.test`, keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey, ...extra } as never,
    })
  let admin: Doc
  /** An admin in person asks for changes: the only way into changes_requested (src/plugins/agencyContent/review.ts). */
  const askForChanges = (id: string, data: Doc) =>
    payload.update({ collection: 'submissions', id, data: data as never, user: { ...admin, collection: 'users', _strategy: 'local-jwt' } as never, overrideAccess: false, depth: 0 })
  const stored = async (id: string) => (await payload.findByID({ ...quiet, collection: 'submissions', id })) as Doc
  const expectError = (res: Res, status: number, code: string) => {
    expect(res.status, JSON.stringify(res.body)).toBe(status)
    expect(Object.keys(res.body)).toEqual(['error'])
    expect(res.body.error.code).toBe(code)
    expect(typeof res.body.error.message).toBe('string')
    for (const key of Object.keys(res.body.error)) expect(['code', 'message', 'fields']).toContain(key)
    for (const f of res.body.error.fields ?? []) expect(Object.keys(f).sort()).toEqual(['field', 'message'])
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    await sweep()
    // The unique index on agency and externalRef is what keeps two requests at once to one record.
    await (payload.db as any).collections.submissions.createIndexes()
    admin = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzas-admin@example.test', password: keys.A, role: 'admin' } as never })) as Doc
    agencyA = await agency('ZZAS A', keys.A)
    await agency('ZZAS B', keys.B)
    await agency('ZZAS C', keys.C)
    await agency('ZZAS old', keys.old, { keyExpiresAt: new Date(Date.now() - 1000).toISOString() })
    await payload.create({ ...quiet, collection: 'categories', data: { title: 'ZZAS admissions', slug: 'zzas-admissions' } as never })
    fileA = await upload(A, 'zzas-a.png')
    fileA2 = await upload(A, 'zzas-a2.png')
    fileB = await upload(B, 'zzas-b.png')
  })
  afterAll(sweep)

  describe('POST /submissions', () => {
    it('creates an article for the signed-in agency, in review, and answers with the spec fields only', async () => {
      const res = await call('POST', 'submissions', A, article('zzas-create'))
      expect(res.status, JSON.stringify(res.body)).toBe(201)
      expect(res.body).toEqual({ id: expect.any(String), externalRef: 'zzas-create', status: 'in_review', revision: 1, feedback: null, publishedUrl: null })
      const doc = await stored(res.body.id)
      expect(String(doc.agency)).toBe(String(agencyA.id))
      expect(doc).toMatchObject({ approvalRequired: true, manualPublishRequired: true, title: 'How to Apply for B.Tech at DSU', images: [fileA] })
      expect(String(doc.heroImage)).toBe(fileA)
      expect(doc.topic).toBeTruthy()
      expect(doc.contentHash).toMatch(/^[0-9a-f]{64}$/)
    })

    it('answers an exact repeat with the same record (200), whatever the key order or spacing', async () => {
      const first = await call('POST', 'submissions', A, article('zzas-repeat'))
      expect(first.status).toBe(201)
      const reordered = Object.fromEntries(Object.entries(article('zzas-repeat', { title: '  How to Apply for B.Tech at DSU  ' })).reverse())
      const again = await call('POST', 'submissions', A, reordered)
      expect(again.status).toBe(200)
      expect(again.body).toEqual(first.body)
      expect((await payload.count({ collection: 'submissions', where: { externalRef: { equals: 'zzas-repeat' } }, overrideAccess: true })).totalDocs).toBe(1)
    })

    it('refuses the same reference with different content (409)', async () => {
      expect((await call('POST', 'submissions', A, article('zzas-clash'))).status).toBe(201)
      const res = await call('POST', 'submissions', A, article('zzas-clash', { title: 'Another title' }))
      expectError(res, 409, 'conflict')
      expect(res.body.error.fields).toEqual([{ field: 'externalRef', message: 'Already used for different content.' }])
    })

    it('keeps two, or five, identical requests at once to one record', async () => {
      for (const n of [2, 5]) {
        const ref = `zzas-race-${n}`
        const all = await Promise.all(Array.from({ length: n }, () => call('POST', 'submissions', A, article(ref))))
        const statuses = all.map((r) => r.status).sort()
        expect(statuses, JSON.stringify(all.map((r) => r.body))).toEqual([...Array(n - 1).fill(200), 201])
        expect(new Set(all.map((r) => r.body.id)).size).toBe(1)
        expect((await payload.count({ collection: 'submissions', where: { externalRef: { equals: ref } }, overrideAccess: true })).totalDocs).toBe(1)
      }
      // At once with different content: one created, the other a conflict.
      const mixed = await Promise.all([call('POST', 'submissions', A, article('zzas-race-mixed')), call('POST', 'submissions', A, article('zzas-race-mixed', { title: 'Other' }))])
      expect(mixed.map((r) => r.status).sort()).toEqual([201, 409])
    })

    it('lets two agencies use the same reference, each for their own article', async () => {
      const a = await call('POST', 'submissions', A, article('zzas-shared-ref'))
      const b = await call('POST', 'submissions', B, article('zzas-shared-ref', { heroImage: fileB, images: [fileB] }))
      expect([a.status, b.status]).toEqual([201, 201])
      expect(a.body.id).not.toBe(b.body.id)
    })
  })

  describe('one agency never reaches another', () => {
    let aId: string
    beforeAll(async () => {
      aId = (await call('POST', 'submissions', A, article('zzas-private'))).body.id
      await askForChanges(aId, { status: 'changes_requested', feedback: 'Shorter title, please.', internalNotes: SECRET_NOTE })
    })

    it("answers 404 to B reading or resending A's article, exactly as for an id that does not exist", async () => {
      const missing = await call('GET', 'submissions/000000000000000000000000', B)
      const other = await call('GET', `submissions/${aId}`, B)
      expectError(other, 404, 'not_found')
      expect(other.body).toEqual(missing.body)
      expect((await call('GET', 'submissions/not-an-id', B)).body).toEqual(missing.body)
      const resent = await call('PUT', `submissions/${aId}`, B, article('zzas-private', { heroImage: fileB, images: [fileB] }))
      expectError(resent, 404, 'not_found')
      expect((await stored(aId)).status).toBe('changes_requested')
    })

    it("leaves A's articles out of B's list and its counts", async () => {
      const list = await call('GET', 'submissions?limit=100', B)
      expect(list.status).toBe(200)
      const own = (await payload.find({ ...quiet, collection: 'submissions', where: { 'agency.name': { equals: 'ZZAS B' } }, pagination: false })).docs
      expect(list.body.totalItems).toBe(own.length)
      expect(list.body.items.map((i: Doc) => i.id)).not.toContain(aId)
    })

    it("refuses A's file in B's article as not found, the same as a file that does not exist", async () => {
      const res = await call('POST', 'submissions', B, article('zzas-b-steals', { heroImage: fileA, images: [fileA2, '000000000000000000000000', 'nope'] }))
      expectError(res, 422, 'validation_failed')
      expect(res.body.error.fields).toEqual([
        { field: 'heroImage', message: 'File not found.' },
        { field: 'images[0]', message: 'File not found.' },
        { field: 'images[1]', message: 'File not found.' },
        { field: 'images[2]', message: 'File not found.' },
      ])
    })

    it('never lets an agency read submissions through generated routes', async () => {
      for (const key of [A, B]) {
        expect((await rest('GET', 'submissions', key)).status).toBe(403)
        expect((await rest('GET', `submissions/${aId}`, key)).status).toBe(403)
        expect((await graphql(`{ Submissions { totalDocs } }`, key)).errors?.[0]?.message).toMatch(/not allowed/i)
      }
    })
  })

  describe('what the body may hold', () => {
    const body = (markdown: string) => article(`zzas-md-${Math.random().toString(36).slice(2, 10)}`, { bodyMarkdown: markdown })
    const problemsOf = async (markdown: string) => {
      const res = await call('POST', 'submissions', A, body(markdown))
      return { res, fields: (res.body.error?.fields ?? []) as Doc[] }
    }

    it('refuses unknown fields with 400, naming them, agency and status included', async () => {
      // Not kept for the internalNotes check at the end: the answer names the agency's own unknown field.
      const res = await rest('POST', 'v1/agency/submissions', A, { ...article('zzas-unknown'), agency: 'x', status: 'published', internalNotes: 'x' })
      expectError(res, 400, 'bad_request')
      expect(res.body.error.fields).toEqual([
        { field: 'agency', message: 'Unknown field.' },
        { field: 'status', message: 'Unknown field.' },
        { field: 'internalNotes', message: 'Unknown field.' },
      ])
    })

    it('refuses raw HTML, but not HTML shown as code', async () => {
      for (const md of ['Hello <script>alert(1)</script>', '<div>block</div>', 'Text <img src=x onerror=alert(1)>', 'A <!-- comment -->', '<a href="https://example.com">x</a>', 'Line<br/>break']) {
        const { res, fields } = await problemsOf(md)
        expectError(res, 422, 'validation_failed')
        expect(fields, md).toContainEqual({ field: 'bodyMarkdown', message: 'Remove the HTML. Use Markdown only.' })
      }
      for (const md of ['Use `<div>` for blocks.', '```html\n<div>shown as code</div>\n```\n\nAfter.', 'Five < six and seven > two.']) {
        const { res } = await problemsOf(md)
        expect(res.status, md).toBe(201)
      }
    })

    it('refuses image links in Markdown', async () => {
      for (const md of ['![A photo](https://example.com/a.png)', 'Text ![x][ref]\n\n[ref]: https://example.com/a.png']) {
        const { res, fields } = await problemsOf(md)
        expectError(res, 422, 'validation_failed')
        expect(fields[0]).toEqual({ field: 'bodyMarkdown', message: 'Remove image links. Send images as files, list them in images, and place each with a line {{image:FILE_ID}}.' })
      }
    })

    it('takes https, http, mailto and tel links, and refuses every other kind', async () => {
      const ok = '[a](https://example.com) [b](http://example.com) [c](mailto:office@example.com) [d](tel:+911234567890) <https://example.org>'
      expect((await problemsOf(ok)).res.status).toBe(201)
      for (const md of [
        '[x](javascript:alert(1))',
        '[x](JavaScript:alert(1))',
        '[x]( javascript:alert(1) )',
        '[x](data:text/html;base64,PHNjcmlwdD4=)',
        '[x](vbscript:msgbox)',
        '[x](ftp://example.com/file)',
        '[x](/about)',
        '[x](#top)',
        '[x](jav&#x61;script:alert(1))',
        '[x][r]\n\n[r]: javascript:alert(1)',
        '<javascript:alert(1)>',
      ]) {
        const { res, fields } = await problemsOf(md)
        expectError(res, 422, 'validation_failed')
        expect(fields[0]?.message, md).toMatch(/is not allowed\. Use https, http, mailto or tel links\./)
      }
    })

    it('holds the body to 100,000 characters', async () => {
      const at = 'a'.repeat(99_990) + '\n\nEnd.'
      expect(at.length).toBeLessThanOrEqual(100_000)
      expect((await problemsOf(at)).res.status).toBe(201)
      const { res, fields } = await problemsOf('a'.repeat(100_001))
      expectError(res, 422, 'validation_failed')
      expect(fields).toEqual([{ field: 'bodyMarkdown', message: 'Use 100,000 characters or fewer.' }])
    })

    it('checks every field: required ones, types, lengths, the topic and the images list', async () => {
      const res = await call('POST', 'submissions', A, {
        externalRef: ' has spaces ',
        contentType: 'video',
        title: 'x'.repeat(161),
        bodyMarkdown: '',
        topic: 'no-such-topic',
        heroImage: 42,
        images: [fileA, fileA],
        metaTitle: 'x'.repeat(161),
        metaDescription: 'x'.repeat(301),
      })
      expectError(res, 422, 'validation_failed')
      expect(res.body.error.fields.map((f: Doc) => f.field).sort()).toEqual(
        ['bodyMarkdown', 'contentType', 'externalRef', 'heroImage', 'images', 'metaDescription', 'metaTitle', 'title', 'topic'].sort(),
      )
      const many = await call('POST', 'submissions', A, article('zzas-many', { images: Array.from({ length: 21 }, (_, i) => `00000000000000000000${String(i).padStart(4, '0')}`) }))
      expect(many.body.error.fields).toEqual([{ field: 'images', message: 'List 20 images or fewer.' }])
      const notList = await call('POST', 'submissions', A, article('zzas-notlist', { images: fileA }))
      expect(notList.body.error.fields).toEqual([{ field: 'images', message: 'Must be a list of file ids.' }])
      const minimal = await call('POST', 'submissions', A, { externalRef: 'zzas-minimal', contentType: 'article', title: 'Short', bodyMarkdown: 'Just text.' })
      expect(minimal.status).toBe(201)
    })

    it('answers 400 to a body that is not a JSON object', async () => {
      expectError(await call('POST', 'submissions', { ...A, 'Content-Type': 'application/json' }, new TextEncoder().encode('{not json')), 400, 'bad_request')
      expectError(await call('POST', 'submissions', A, [article('zzas-array')]), 400, 'bad_request')
      expectError(await call('POST', 'submissions', { ...A, 'Content-Type': 'text/plain' }, new TextEncoder().encode('hello')), 400, 'bad_request')
    })
  })

  describe('GET /submissions', () => {
    it('lists the agency\'s own articles, newest first, a page at a time', async () => {
      for (const n of [1, 2, 3]) expect((await call('POST', 'submissions', C, article(`zzas-page-${n}`, { heroImage: undefined, images: [] }))).status).toBe(201)
      const first = await call('GET', 'submissions?page=1&limit=2', C)
      expect(first.body).toMatchObject({ page: 1, limit: 2, totalItems: 3, totalPages: 2 })
      expect(first.body.items.map((i: Doc) => i.externalRef)).toEqual(['zzas-page-3', 'zzas-page-2'])
      for (const item of first.body.items) expect(Object.keys(item).sort()).toEqual(['externalRef', 'feedback', 'id', 'publishedUrl', 'revision', 'status'])
      const second = await call('GET', 'submissions?page=2&limit=2', C)
      expect(second.body.items.map((i: Doc) => i.externalRef)).toEqual(['zzas-page-1'])
      expect((await call('GET', 'submissions', C)).body).toMatchObject({ page: 1, limit: 20, totalItems: 3, totalPages: 1 })
      expect((await call('GET', 'submissions?limit=100', C)).status).toBe(200)
      for (const q of ['limit=101', 'limit=0', 'page=0', 'page=abc', 'limit=2.5', 'sort=title', 'where[agency][equals]=x']) expectError(await call('GET', `submissions?${q}`, C), 400, 'bad_request')
    })
  })

  describe('PUT /submissions/:id', () => {
    it('resends after changes are requested, as the next revision, back in review, with the feedback cleared', async () => {
      const created = (await call('POST', 'submissions', A, article('zzas-resend'))).body
      expectError(await call('PUT', `submissions/${created.id}`, A, article('zzas-resend', { title: 'Shorter' })), 409, 'conflict')
      await askForChanges(created.id, { status: 'changes_requested', feedback: 'Shorter title, please.', internalNotes: SECRET_NOTE })
      const asked = await call('GET', `submissions/${created.id}`, A)
      expect(asked.body).toEqual({ ...created, status: 'changes_requested', feedback: 'Shorter title, please.' })
      expectError(await call('PUT', `submissions/${created.id}`, A, article('zzas-resend-other')), 422, 'validation_failed')
      expectError(await call('PUT', `submissions/${created.id}`, A, { ...article('zzas-resend'), status: 'accepted' }), 400, 'bad_request')
      const resent = await call('PUT', `submissions/${created.id}`, A, article('zzas-resend', { title: 'Shorter', images: [fileA, fileA2] }))
      expect(resent.status).toBe(200)
      expect(resent.body).toEqual({ ...created, status: 'in_review', revision: 2, feedback: null })
      const doc = await stored(created.id)
      expect(doc).toMatchObject({ title: 'Shorter', images: [fileA, fileA2], revision: 2, status: 'in_review', feedback: null, internalNotes: SECRET_NOTE })
      expectError(await call('PUT', `submissions/${created.id}`, A, article('zzas-resend', { title: 'Again' })), 409, 'conflict')
    })

    it('lets only one of two resends at once through', async () => {
      const created = (await call('POST', 'submissions', A, article('zzas-resend-race'))).body
      await askForChanges(created.id, { status: 'changes_requested', feedback: 'Again.' })
      const both = await Promise.all([
        call('PUT', `submissions/${created.id}`, A, article('zzas-resend-race', { title: 'One' })),
        call('PUT', `submissions/${created.id}`, A, article('zzas-resend-race', { title: 'Two' })),
      ])
      expect(both.map((r) => r.status).sort()).toEqual([200, 409])
      expect((await stored(created.id)).revision).toBe(2)
    })
  })

  describe('every endpoint', () => {
    it('refuses an expired key with 401', async () => {
      const old = header(keys.old)
      for (const [method, path, body] of [['POST', 'submissions', article('zzas-old')], ['GET', 'submissions', undefined], ['GET', 'submissions/000000000000000000000000', undefined], ['PUT', 'submissions/000000000000000000000000', article('zzas-old')]] as const)
        expectError(await call(method, path, old, body), 401, 'unauthorized')
    })

    it('never returns internalNotes, in any response in this file', () => {
      expect(seen.length).toBeGreaterThan(50)
      for (const res of seen) {
        const text = JSON.stringify(res.body)
        expect(text).not.toContain('internalNotes')
        expect(text).not.toContain(SECRET_NOTE)
      }
    })
  })
})
