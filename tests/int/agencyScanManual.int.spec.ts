// @vitest-environment node
import 'dotenv/config'

import { createLocalReq, getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'
import { guardScanStatus } from '@/plugins/agencyContent/collections/submissionFiles'
import { neuroncxAgencyOptions } from '@/plugins/agencyContent/neuroncx'

import { rest } from '../helpers/routes'

/**
 * An agency file's bytes and scan result (spec section 8). The file cannot
 * be replaced once uploaded; infected is final; a hand change to clean needs
 * a reason and records who and when; once a scanner is set up, nobody
 * changes a result by hand. The scanner's own writes are not hand changes.
 * Temporary records: ZZSM, zzsm.
 */

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0 } as const
const DAY = 86_400_000
const SERVER = { agencyContentServerWrite: true }

describe('agency files: bytes and scan results', () => {
  let payload: Payload
  let admin: Doc
  let asAdmin: Record<string, string>
  const secret = `zzsm-${Date.now()}`
  const key = { Authorization: `agencies API-Key ${secret}` }
  const person = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'local-jwt' })
  const png = async (colour: string) => new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: colour } }).png().toBuffer())
  const upload = async (name: string) => {
    const f = new FormData()
    f.append('file', new Blob([(await png('#111')) as BlobPart], { type: 'image/png' }), name)
    f.append('alt', 'zzsm')
    f.append('licence', 'Owned by the agency')
    const res = await rest('POST', 'v1/agency/files', key, f)
    expect(res.status).toBe(201)
    return String(res.body.id)
  }
  const file = async (id: string) => (await payload.findByID({ ...quiet, collection: 'submissionFiles', id })) as Doc
  const byHand = (id: string, data: Doc) => payload.update({ collection: 'submissionFiles', id, data: data as never, user: person(admin) as never, overrideAccess: false, depth: 0 })
  const byServer = (id: string, scanStatus: string) => payload.update({ collection: 'submissionFiles', id, data: { scanStatus } as never, overrideAccess: true, context: SERVER })

  const sweep = async () => {
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzsm' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZSM' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const u of (await payload.find({ ...quiet, collection: 'users', where: { email: { like: 'zzsm-' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    await sweep()
    admin = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzsm-admin@example.test', password: secret, role: 'admin' } as never })) as Doc
    asAdmin = { Authorization: `JWT ${(await rest('POST', 'users/login', {}, { email: 'zzsm-admin@example.test', password: secret })).body.token}` }
    await payload.create({
      ...quiet,
      collection: 'agencies',
      data: { name: 'ZZSM agency', contactEmail: 'zzsm@example.test', keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey: secret } as never,
    })
  })
  afterAll(sweep)

  it('never lets anyone replace the file after upload, an admin in person included', async () => {
    const id = await upload('zzsm-replace.png')
    const before = await file(id)
    const f = new FormData()
    f.append('file', new Blob([(await png('#f0f')) as BlobPart], { type: 'image/png' }), 'zzsm-other.png')
    const res = await rest('PATCH', `submissionFiles/${id}`, asAdmin, f)
    expect([400, 403], JSON.stringify(res.body)).toContain(res.status)
    const replaced = payload.update({ collection: 'submissionFiles', id, data: {} as never, file: { data: Buffer.from(await png('#0ff')), mimetype: 'image/png', name: 'zzsm-x.png', size: 100 }, user: person(admin) as never, overrideAccess: false })
    await expect(replaced).rejects.toThrow(/cannot be replaced/)
    const after = await file(id)
    expect([after.filename, after.filesize]).toEqual([before.filename, before.filesize])
  })

  it('keeps infected final: no hand change undoes it', async () => {
    const id = await upload('zzsm-infected.png')
    await byServer(id, 'infected')
    for (const to of ['clean', 'pending', 'failed']) {
      await expect(byHand(id, { scanStatus: to, manualScanReason: 'I checked it myself.' })).rejects.toThrow(/infected/i)
    }
    expect((await file(id)).scanStatus).toBe('infected')
  })

  it('needs a reason to mark a file clean by hand, and records who and when', async () => {
    const id = await upload('zzsm-reason.png')
    await expect(byHand(id, { scanStatus: 'clean' })).rejects.toThrow(/reason/i)
    await expect(byHand(id, { scanStatus: 'clean', manualScanReason: '   ' })).rejects.toThrow(/reason/i)
    expect((await file(id)).scanStatus).toBe('pending')
    const marked = (await byHand(id, { scanStatus: 'clean', manualScanReason: 'Opened and checked on an isolated machine.' })) as Doc
    expect(marked).toMatchObject({ scanStatus: 'clean', manualScanReason: 'Opened and checked on an isolated machine.' })
    expect(String(marked.manualScanBy?.id ?? marked.manualScanBy)).toBe(String(admin.id))
    expect(Date.parse(marked.manualScanAt)).toBeGreaterThan(Date.now() - 60_000)
    // Who and when cannot be written by hand.
    const forged = (await byHand(id, { manualScanBy: null, manualScanAt: '2000-01-01T00:00:00.000Z' })) as Doc
    expect(String(forged.manualScanBy?.id ?? forged.manualScanBy)).toBe(String(admin.id))
    expect(forged.manualScanAt).not.toBe('2000-01-01T00:00:00.000Z')
  })

  it('turns hand changes off once a scanner is set up, and leaves the scanner its own writes', async () => {
    const id = await upload('zzsm-scanner.png')
    const withScanner = guardScanStatus({ ...neuroncxAgencyOptions(), scanner: { name: 'a real scanner', check: async () => ({ verdict: 'pending', detail: '' }) } })
    const original = await file(id)
    const req = await createLocalReq({ user: person(admin) as never }, payload)
    await expect(
      withScanner({ data: { scanStatus: 'clean', manualScanReason: 'Checked.' }, originalDoc: original, operation: 'update', req } as never),
    ).rejects.toThrow(/scanner is set up/)
    const serverReq = await createLocalReq({ context: SERVER }, payload)
    await expect(withScanner({ data: { scanStatus: 'clean' }, originalDoc: original, operation: 'update', req: serverReq } as never)).resolves.toMatchObject({ scanStatus: 'clean' })
    // And the scanner's own writes go through on the site as it is.
    await byServer(id, 'infected')
    expect((await file(id)).scanStatus).toBe('infected')
  })
})
