// @vitest-environment node
import 'dotenv/config'
import { existsSync } from 'fs'
import path from 'path'

import { createLocalReq, getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { agencyContentPlugin } from '@/plugins/agencyContent'
import { postFile } from '@/plugins/agencyContent/endpoints/files'
import { neuroncxAgencyOptions } from '@/plugins/agencyContent/neuroncx'
import config from '@/payload.config'

import { rest } from '../helpers/routes'

/**
 * The agency content API, steps 2 and 3 (agency-content-api-spec.md): agency
 * keys and their checks, GET /topics and POST /files. Files are kept in a
 * folder in the system temp directory under tests (never a bucket).
 * Temporary records: zzaf, ZZAF.
 */

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0 } as const
const DAY = 86_400_000

const image = async (format: 'png' | 'jpeg' | 'webp' | 'avif', size = 8) =>
  new Uint8Array(await sharp({ create: { width: size, height: size, channels: 3, background: { r: 200, g: 30, b: 30 } } })[format]().toBuffer())

/** A random-noise PNG, which does not compress: about width * height * 3 bytes. */
const noisePng = async (side: number) => {
  const raw = Buffer.alloc(side * side * 3)
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24
  return new Uint8Array(await sharp(raw, { raw: { width: side, height: side, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer())
}

const form = (fields: Record<string, string>, files: { name: string; type: string; bytes: Uint8Array }[] = []) => {
  const f = new FormData()
  for (const file of files) f.append('file', new Blob([file.bytes as BlobPart], { type: file.type }), file.name)
  for (const [k, v] of Object.entries(fields)) f.append(k, v)
  return f
}
const good = { alt: 'A red square', licence: 'Owned by the agency, licensed to the site', credit: 'ZZ Studio' }

describe('agency keys and files', () => {
  let payload: Payload
  let agencyA: Doc
  let agencyB: Doc
  const secretA = `zzaf-a-${Date.now()}`
  const secretB = `zzaf-b-${Date.now()}`
  const secretOff = `zzaf-off-${Date.now()}`
  const secretOld = `zzaf-old-${Date.now()}`
  const staffSecret = `zzaf-staff-${Date.now()}`
  const keyA = { Authorization: `agencies API-Key ${secretA}` }
  const keyB = { Authorization: `agencies API-Key ${secretB}` }
  const staffKey = { Authorization: `users API-Key ${staffSecret}` }
  const agency = (name: string, apiKey: string, extra: Doc = {}) => ({
    name,
    contactEmail: `${name.toLowerCase().replace(/\W+/g, '-')}@example.test`,
    keyExpiresAt: new Date(Date.now() + DAY).toISOString(),
    hourlyLimit: 100000,
    enableAPIKey: true,
    apiKey,
    ...extra,
  })

  const sweep = async () => {
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzaf' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZAF' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'categories', where: { slug: { like: 'zzaf-' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'categories', id: d.id })
    for (const u of (await payload.find({ ...quiet, collection: 'users', where: { email: { like: 'zzaf-' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    await sweep()
    agencyA = await payload.create({ ...quiet, collection: 'agencies', data: agency('ZZAF A', secretA) as never })
    agencyB = await payload.create({ ...quiet, collection: 'agencies', data: agency('ZZAF B', secretB) as never })
    await payload.create({ ...quiet, collection: 'agencies', data: agency('ZZAF off', secretOff, { active: false }) as never })
    await payload.create({ ...quiet, collection: 'agencies', data: agency('ZZAF old', secretOld, { keyExpiresAt: new Date(Date.now() - 1000).toISOString() }) as never })
    await payload.create({ ...quiet, collection: 'users', data: { email: 'zzaf-staff@example.test', password: staffSecret, role: 'admin', enableAPIKey: true, apiKey: staffSecret } as never })
    await payload.create({ ...quiet, collection: 'categories', data: { title: 'ZZAF admissions', slug: 'zzaf-admissions' } as never })
  })
  afterAll(sweep)
  afterEach(() => vi.unstubAllEnvs())

  describe('the key checks on every agency endpoint', () => {
    it('refuses no key, a wrong key, a staff key, a switched-off agency and an expired key, with 401 in the error format', async () => {
      const cases: [Record<string, string>, RegExp][] = [
        [{}, /agencies API-Key <key>/],
        [{ Authorization: 'agencies API-Key not-a-key' }, /agencies API-Key <key>/],
        [staffKey, /agencies API-Key <key>/],
        [{ Authorization: `agencies API-Key ${secretOff}` }, /switched off/],
        [{ Authorization: `agencies API-Key ${secretOld}` }, /expired/],
      ]
      for (const [headers, message] of cases) {
        for (const [method, p] of [['GET', 'v1/agency/topics'], ['POST', 'v1/agency/files']] as const) {
          const res = await rest(method, p, headers, method === 'POST' ? form(good) : undefined)
          expect(res.status, `${method} ${p} ${JSON.stringify(headers)}`).toBe(401)
          expect(Object.keys(res.body)).toEqual(['error'])
          expect(Object.keys(res.body.error)).toEqual(['code', 'message'])
          expect(res.body.error.code).toBe('unauthorized')
          expect(res.body.error.message).toMatch(message)
        }
      }
    })

    it('lets a live key in, and an agency switched off is refused at once', async () => {
      expect((await rest('GET', 'v1/agency/topics', keyA)).status).toBe(200)
      await payload.update({ ...quiet, collection: 'agencies', id: agencyA.id, data: { active: false } as never })
      try {
        expect((await rest('GET', 'v1/agency/topics', keyA)).status).toBe(401)
      } finally {
        await payload.update({ ...quiet, collection: 'agencies', id: agencyA.id, data: { active: true } as never })
      }
      expect((await rest('GET', 'v1/agency/topics', keyA)).status).toBe(200)
    })
  })

  describe('GET /topics', () => {
    it('lists topics by slug and name only', async () => {
      const res = await rest('GET', 'v1/agency/topics', keyA)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(res.body.items).toContainEqual({ slug: 'zzaf-admissions', name: 'ZZAF admissions' })
      for (const item of res.body.items) expect(Object.keys(item).sort()).toEqual(['name', 'slug'])
    })
  })

  describe('POST /files', () => {
    it('takes PNG, JPEG, WebP and AVIF, for the signed-in agency, under a new name, waiting for the scan', async () => {
      for (const [format, type] of [['png', 'image/png'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp'], ['avif', 'image/avif']] as const) {
        const res = await rest('POST', 'v1/agency/files', keyA, form(good, [{ name: `zzaf-${format}.${format}`, type, bytes: await image(format) }]))
        expect(res.status, `${format}: ${JSON.stringify(res.body)}`).toBe(201)
        expect(res.body).toMatchObject({ originalName: `zzaf-${format}.${format}`, mimeType: type, alt: good.alt, licence: good.licence, credit: good.credit, scanStatus: 'pending', showsPeople: false })
        expect(Object.keys(res.body).sort()).toEqual(['alt', 'consentConfirmed', 'createdAt', 'credit', 'filesize', 'height', 'id', 'licence', 'mimeType', 'originalName', 'scanStatus', 'showsPeople', 'width'])
        const stored = await payload.findByID({ ...quiet, collection: 'submissionFiles', id: res.body.id })
        expect(String((stored as Doc).agency)).toBe(String(agencyA.id))
        expect((stored as Doc).filename).toMatch(/^[0-9a-f-]{36}\.(png|jpg|webp|avif)$/)
        const dir = (payload.collections.submissionFiles.config.upload as { staticDir: string }).staticDir
        expect(existsSync(path.join(dir, (stored as Doc).filename))).toBe(true)
      }
    })

    it('goes by the bytes: a renamed PNG is stored as a PNG; SVG, GIF, video and renamed ones are refused with 415', async () => {
      const png = await image('png')
      const renamed = await rest('POST', 'v1/agency/files', keyA, form(good, [{ name: 'zzaf-renamed.jpg', type: 'image/jpeg', bytes: png }]))
      expect(renamed.status).toBe(201)
      expect(renamed.body.mimeType).toBe('image/png')
      const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
      const gif = new Uint8Array(await sharp({ create: { width: 4, height: 4, channels: 3, background: '#f00' } }).gif().toBuffer())
      const mp4 = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypisom'), 0, 0, 2, 0, ...new TextEncoder().encode('isomiso2mp41'), ...new Uint8Array(64)])
      const heic = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypheic'), 0, 0, 0, 0, ...new TextEncoder().encode('mif1heic'), ...new Uint8Array(64)])
      for (const [name, type, bytes] of [
        ['zzaf.svg', 'image/svg+xml', svg],
        ['zzaf-svg.png', 'image/png', svg],
        ['zzaf.gif', 'image/gif', gif],
        ['zzaf-gif.png', 'image/png', gif],
        ['zzaf.mp4', 'video/mp4', mp4],
        ['zzaf-mp4.avif', 'image/avif', mp4],
        ['zzaf.heic', 'image/heic', heic],
      ] as const) {
        const res = await rest('POST', 'v1/agency/files', keyA, form(good, [{ name, type, bytes }]))
        expect(res.status, name).toBe(415)
        expect(res.body.error.code).toBe('unsupported_file_type')
      }
    })

    it('takes an image just under 5 MB and refuses one over it with 413', async () => {
      const near = await noisePng(1250)
      expect(near.byteLength).toBeGreaterThan(4_500_000)
      expect(near.byteLength).toBeLessThan(5 * 1024 * 1024)
      expect((await rest('POST', 'v1/agency/files', keyA, form(good, [{ name: 'zzaf-near.png', type: 'image/png', bytes: near }]))).status).toBe(201)
      const over = new Uint8Array(5 * 1024 * 1024 + 1)
      over.set(await image('png'))
      const res = await rest('POST', 'v1/agency/files', keyA, form(good, [{ name: 'zzaf-over.png', type: 'image/png', bytes: over }]))
      expect(res.status).toBe(413)
      expect(res.body.error.code).toBe('file_too_large')
      // A declared length over the limit is refused before the body is read.
      const declared = await rest('POST', 'v1/agency/files', { ...keyA, 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': String(6 * 1024 * 1024) }, new Uint8Array(10))
      expect(declared.status).toBe(413)
    })

    it('needs alt text and a licence, consent when it shows people, one file, and only the listed fields', async () => {
      const png = await image('png')
      const file = [{ name: 'zzaf-v.png', type: 'image/png', bytes: png }]
      const missing = await rest('POST', 'v1/agency/files', keyA, form({}, file))
      expect(missing.status).toBe(422)
      expect(missing.body.error).toMatchObject({ code: 'validation_failed', message: 'Some fields need attention.' })
      expect(missing.body.error.fields.map((f: Doc) => f.field).sort()).toEqual(['alt', 'licence'])
      const people = await rest('POST', 'v1/agency/files', keyA, form({ ...good, showsPeople: 'true' }, file))
      expect(people.status).toBe(422)
      expect(people.body.error.fields).toEqual([{ field: 'consentConfirmed', message: 'An image that shows people needs consent confirmed.' }])
      expect((await rest('POST', 'v1/agency/files', keyA, form({ ...good, showsPeople: 'true', consentConfirmed: 'true' }, file))).status).toBe(201)
      const flag = await rest('POST', 'v1/agency/files', keyA, form({ ...good, showsPeople: 'yes' }, file))
      expect(flag.body.error.fields).toEqual([{ field: 'showsPeople', message: 'Use true or false.' }])
      const none = await rest('POST', 'v1/agency/files', keyA, form(good))
      expect(none.status).toBe(422)
      expect(none.body.error.fields).toEqual([{ field: 'file', message: 'Attach exactly one image as file.' }])
      const two = await rest('POST', 'v1/agency/files', keyA, form(good, [...file, ...file]))
      expect(two.status).toBe(422)
      const extra = await rest('POST', 'v1/agency/files', keyA, form({ ...good, agency: String(agencyB.id), scanStatus: 'clean' }, file))
      expect(extra.status).toBe(400)
      expect(extra.body.error).toEqual({ code: 'bad_request', message: 'Some fields are not accepted.', fields: [{ field: 'agency', message: 'Unknown field.' }, { field: 'scanStatus', message: 'Unknown field.' }] })
      const json = await rest('POST', 'v1/agency/files', keyA, { alt: 'x' })
      expect(json.status).toBe(400)
      expect(json.body.error.code).toBe('bad_request')
    })

    it("answers 503 when the private bucket is not set up, and saves nothing", async () => {
      const handler = postFile({ ...neuroncxAgencyOptions(), storage: undefined }).handler
      const signedIn = { ...(await payload.findByID({ ...quiet, collection: 'agencies', id: agencyA.id })), collection: 'agencies', _strategy: 'api-key' }
      const req = await createLocalReq({ user: signedIn as never }, payload)
      const before = (await payload.count({ collection: 'submissionFiles', where: { agency: { equals: agencyA.id } }, overrideAccess: true })).totalDocs
      const res = await handler(req)
      expect(res.status).toBe(503)
      expect((await res.json()).error).toEqual({ code: 'not_configured', message: 'Image uploads are not set up on this site yet. Ask the site team.' })
      expect((await payload.count({ collection: 'submissionFiles', where: { agency: { equals: agencyA.id } }, overrideAccess: true })).totalDocs).toBe(before)
    })
  })

  describe('files stay private', () => {
    let fileA: Doc
    beforeAll(async () => {
      fileA = (await rest('POST', 'v1/agency/files', keyA, form(good, [{ name: 'zzaf-private.png', type: 'image/png', bytes: await image('png') }]))).body
    })

    it('are never read through generated routes by an agency, its own files included; staff read them and the file', async () => {
      const stored = (await payload.findByID({ ...quiet, collection: 'submissionFiles', id: fileA.id })) as Doc
      for (const key of [keyA, keyB, {}]) {
        expect((await rest('GET', `submissionFiles/${fileA.id}`, key)).status).toBe(403)
        expect((await rest('GET', 'submissionFiles', key)).status).toBe(403)
        expect((await rest('GET', `submissionFiles/file/${stored.filename}`, key)).status).toBe(403)
      }
      expect((await rest('GET', `submissionFiles/${fileA.id}`, staffKey)).status).toBe(200)
      const file = await rest('GET', `submissionFiles/file/${stored.filename}`, staffKey)
      expect(file.status).toBe(200)
    })

    it('are never created, changed or deleted through generated routes; an admin in person sets the scan result only', async () => {
      expect((await rest('POST', 'submissionFiles', keyA, form(good, [{ name: 'zzaf-gen.png', type: 'image/png', bytes: await image('png') }]))).status).toBe(403)
      expect((await rest('POST', 'submissionFiles', staffKey, form(good, [{ name: 'zzaf-gen.png', type: 'image/png', bytes: await image('png') }]))).status).toBe(403)
      expect((await rest('PATCH', `submissionFiles/${fileA.id}`, keyA, { scanStatus: 'clean' })).status).toBe(403)
      expect((await rest('PATCH', `submissionFiles/${fileA.id}`, staffKey, { scanStatus: 'clean' })).status).toBe(403)
      expect((await rest('DELETE', `submissionFiles/${fileA.id}`, staffKey)).status).toBe(403)
      const admin = (await payload.find({ ...quiet, collection: 'users', where: { email: { equals: 'zzaf-staff@example.test' } } })).docs[0]
      const inPerson = { ...admin, collection: 'users', _strategy: 'local-jwt' }
      const author = { ...inPerson, role: 'author' }
      await expect(payload.update({ collection: 'submissionFiles', id: fileA.id, data: { scanStatus: 'clean' } as never, user: author as never, overrideAccess: false })).rejects.toMatchObject({ name: 'Forbidden' })
      const marked = (await payload.update({ collection: 'submissionFiles', id: fileA.id, data: { scanStatus: 'clean', manualScanReason: 'Checked by hand for the test.', alt: 'Changed', agency: agencyB.id } as never, user: inPerson as never, overrideAccess: false })) as Doc
      expect(marked.scanStatus).toBe('clean')
      expect(marked.alt).toBe(good.alt)
      expect(String(typeof marked.agency === 'object' ? marked.agency.id : marked.agency)).toBe(String(agencyA.id))
    })
  })

  describe('setup', () => {
    it('refuses local file storage in production', () => {
      vi.stubEnv('NODE_ENV', 'production')
      expect(() => agencyContentPlugin({ ...neuroncxAgencyOptions(), storage: { localDir: '/tmp/x' } })({ collections: [{ slug: 'posts', fields: [] }] } as never)).toThrow(/tests and local development only/)
    })

    it('starts with no private bucket set: nothing stored, and POST /files answers 503', async () => {
      vi.stubEnv('NODE_ENV', 'production')
      for (const name of ['AGENCY_FILES_BUCKET', 'AGENCY_FILES_REGION', 'AGENCY_FILES_ACCESS_KEY_ID', 'AGENCY_FILES_SECRET_ACCESS_KEY']) vi.stubEnv(name, undefined)
      const options = neuroncxAgencyOptions()
      expect(options.storage).toBeUndefined()
      const built = (await agencyContentPlugin(options)({ collections: [{ slug: 'posts', fields: [] }] } as never)) as Doc
      const files = built.collections.find((c: Doc) => c.slug === 'submissionFiles')
      expect(files.upload).toMatchObject({ disableLocalStorage: true })
      expect(files.upload.staticDir).toBeUndefined()
    })

    it('puts agency files in their own bucket with a second s3Storage, leaving other upload collections alone', async () => {
      vi.stubEnv('NODE_ENV', 'production')
      const vars = { AGENCY_FILES_BUCKET: 'zz-private-bucket', AGENCY_FILES_REGION: 'ap-south-1', AGENCY_FILES_ACCESS_KEY_ID: 'zz-dummy-id', AGENCY_FILES_SECRET_ACCESS_KEY: 'zz-dummy-secret' }
      for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v)
      const options = neuroncxAgencyOptions()
      expect(options.storage).toEqual({ s3: { bucket: 'zz-private-bucket', region: 'ap-south-1', accessKeyId: 'zz-dummy-id', secretAccessKey: 'zz-dummy-secret' } })
      const media = { slug: 'media', upload: { staticDir: 'media' }, fields: [] }
      const built = (await agencyContentPlugin(options)({ collections: [media, { slug: 'posts', fields: [] }] } as never)) as Doc
      const files = built.collections.find((c: Doc) => c.slug === 'submissionFiles')
      expect(files.upload.disableLocalStorage).toBe(true)
      expect(files.upload.handlers?.length).toBeGreaterThan(0)
      expect(files.hooks.afterChange?.length ?? 0).toBeGreaterThan(0)
      const untouched = built.collections.find((c: Doc) => c.slug === 'media')
      expect(untouched.upload).toEqual({ staticDir: 'media' })
    })
  })
})
