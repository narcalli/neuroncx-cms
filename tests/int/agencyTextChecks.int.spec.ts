// @vitest-environment node
import 'dotenv/config'

import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'

import { rest } from '../helpers/routes'

/**
 * The text and file checks the review found gaps in: HTML written without a
 * space or a closing bracket, image links with brackets inside, fenced code
 * (the posts editor turns it into plain text, so it is refused), links
 * shown whole in the message, a corrupt image, a repeat carrying unknown
 * fields, and a JSON body over the limit. Temporary records: ZZTC, zztc.
 */

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0 } as const
const DAY = 86_400_000

describe('agency text and file checks', () => {
  let payload: Payload
  const secret = `zztc-${Date.now()}`
  const key = { Authorization: `agencies API-Key ${secret}` }
  const send = (bodyMarkdown: string, extra: Doc = {}) =>
    rest('POST', 'v1/agency/submissions', key, { externalRef: `zztc-${Math.random().toString(36).slice(2, 10)}`, contentType: 'article', title: 'ZZTC', bodyMarkdown, ...extra })
  const messages = (res: { body: Doc }) => ((res.body.error?.fields ?? []) as Doc[]).map((f) => f.message)

  const sweep = async () => {
    for (const d of (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zztc' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zztc' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZTC' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
  }
  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    await sweep()
    await payload.create({ ...quiet, collection: 'agencies', data: { name: 'ZZTC agency', contactEmail: 'zztc@example.test', keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey: secret } as never })
  })
  afterAll(sweep)

  it('refuses HTML with no space after the tag name, or no closing bracket', async () => {
    for (const md of ['<img/src=x/onerror=alert(1)>', 'Text <img src=x onerror=alert(1)', '<svg/onload=alert(1)>', 'A <a\nhref="https://example.com">link</a>']) {
      const res = await send(md)
      expect(res.status, md).toBe(422)
      expect(messages(res), md).toContain('Remove the HTML. Use Markdown only.')
    }
  })

  it('refuses every image link, brackets inside or not', async () => {
    for (const md of ['![a [b] c](https://example.com/x.png)', 'Text ![x]', '![](https://example.com/x.png)']) {
      const res = await send(md)
      expect(res.status, md).toBe(422)
      expect(messages(res)[0], md).toMatch(/^Remove image links\./)
    }
  })

  it('refuses fenced code blocks with a clear message, and still takes inline code', async () => {
    for (const md of ['```\n<div>x</div>\n```', '~~~\ncode\n~~~', 'Text.\n\n```js\nconst a = 1\n```\n\nMore.']) {
      const res = await send(md)
      expect(res.status, md).toBe(422)
      expect(messages(res), md).toContain('Fenced code blocks (``` or ~~~) are not supported. Write the code as plain text or inline `code`.')
    }
    expect((await send('Use `<div>` and `a < b`.')).status).toBe(201)
  })

  it('names the whole link it refuses', async () => {
    const res = await send('[Apply](javascript:alert(1))')
    expect(messages(res)).toContain('The link javascript:alert(1) is not allowed. Use https, http, mailto or tel links.')
    // A link with brackets in it, of an allowed kind, is fine.
    expect((await send('[Wiki](https://en.wikipedia.org/wiki/Bangalore_(city))')).status).toBe(201)
  })

  it('answers 415 to a corrupt image whose first bytes look right, and saves nothing', async () => {
    const before = (await payload.count({ collection: 'submissionFiles', where: { originalName: { like: 'zztc' } }, overrideAccess: true })).totalDocs
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, ...new TextEncoder().encode('<html><body>not an image</body></html>')])
    const f = new FormData()
    f.append('file', new Blob([bytes as BlobPart], { type: 'image/jpeg' }), 'zztc-corrupt.jpg')
    f.append('alt', 'x')
    f.append('licence', 'x')
    const res = await rest('POST', 'v1/agency/files', key, f)
    expect(res.status, JSON.stringify(res.body)).toBe(415)
    expect(res.body.error).toEqual({ code: 'unsupported_file_type', message: 'The image could not be read. Send a valid PNG, JPEG, WebP or AVIF file.' })
    expect((await payload.count({ collection: 'submissionFiles', where: { originalName: { like: 'zztc' } }, overrideAccess: true })).totalDocs).toBe(before)
  })

  it('checks a repeat for unknown fields too', async () => {
    const body = { externalRef: 'zztc-repeat', contentType: 'article', title: 'ZZTC', bodyMarkdown: 'Text.' }
    expect((await rest('POST', 'v1/agency/submissions', key, body)).status).toBe(201)
    const again = await rest('POST', 'v1/agency/submissions', key, { ...body, status: 'published' })
    expect(again.status).toBe(400)
    expect(again.body.error.fields).toEqual([{ field: 'status', message: 'Unknown field.' }])
  })

  it('answers 413 to a JSON body over 1 MB', async () => {
    const res = await send('a'.repeat(1_100_000))
    expect(res.status).toBe(413)
    expect(res.body.error).toEqual({ code: 'request_too_large', message: 'The request body is too large. Send up to 1 MB of JSON.' })
  })
})
