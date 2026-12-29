// @vitest-environment node
import 'dotenv/config'
import { existsSync } from 'fs'
import path from 'path'

import { getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'
import { agencyContentPlugin } from '@/plugins/agencyContent'
import { cleanUpFiles, scanPendingFiles, SCAN_TIMEOUT_MINUTES } from '@/plugins/agencyContent/jobs'
import { neuroncxAgencyOptions } from '@/plugins/agencyContent/neuroncx'
import { GUARDDUTY_TAG, guardDutyScanner, toScanStatus, type ScanResult } from '@/plugins/agencyContent/scanning'
import { countCall } from '@/plugins/agencyContent/usage'

import { fakeScanner } from '../helpers/fakeScanner'
import { rest } from '../helpers/routes'

/**
 * The agency content API, step 6 (agency-content-api-spec.md section 8):
 * the hourly limit, scanning and clean-up. Temporary records: ZZAL, zzal.
 */

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0 } as const
const DAY = 86_400_000
const MINUTE = 60_000

describe('scan results', () => {
  it('counts only an exact clean, infected or failed; anything else stays pending, never clean', () => {
    expect(toScanStatus({ verdict: 'clean', detail: 'ok' })).toEqual({ status: 'clean', detail: 'ok' })
    expect(toScanStatus({ verdict: 'infected', detail: 'x' }).status).toBe('infected')
    expect(toScanStatus({ verdict: 'failed', detail: 'x' }).status).toBe('failed')
    for (const odd of [undefined, null, {}, { verdict: 'CLEAN' }, { verdict: 'ok' }, { verdict: true }, 'clean', { status: 'clean' }]) expect(toScanStatus(odd).status, JSON.stringify(odd)).toBe('pending')
  })

  it("reads GuardDuty's tag: none yet is pending, the five documented values map, any other is failed", async () => {
    const sent: unknown[] = []
    const scannerWith = (tags: { Key: string; Value: string }[]) =>
      guardDutyScanner({
        bucket: 'zz-private',
        client: { send: async (cmd) => (sent.push(cmd), { TagSet: tags }) },
        command: (input) => ({ input }),
      })
    const file = { id: '1', filename: 'abc.png' }
    expect((await scannerWith([]).check(file)).verdict).toBe('pending')
    expect((await scannerWith([{ Key: 'Other', Value: 'NO_THREATS_FOUND' }]).check(file)).verdict).toBe('pending')
    const cases: [string, string][] = [
      ['NO_THREATS_FOUND', 'clean'],
      ['THREATS_FOUND', 'infected'],
      ['UNSUPPORTED', 'failed'],
      ['ACCESS_DENIED', 'failed'],
      ['FAILED', 'failed'],
      ['no_threats_found', 'failed'],
      ['SOMETHING_NEW', 'failed'],
    ]
    for (const [value, verdict] of cases) expect((await scannerWith([{ Key: GUARDDUTY_TAG, Value: value }]).check(file)).verdict, value).toBe(verdict)
    await scannerWith([]).check({ id: '2', filename: 'b.png', prefix: 'agency/' })
    expect(sent.at(-1)).toEqual({ input: { Bucket: 'zz-private', Key: 'agency/b.png' } })
  })
})

describe('agency limits, scanning and clean-up', () => {
  let payload: Payload
  let agencyId: string
  const secret = `zzal-${Date.now()}`
  const otherSecret = `zzal-other-${Date.now()}`
  const key = { Authorization: `agencies API-Key ${secret}` }
  const other = { Authorization: `agencies API-Key ${otherSecret}` }
  const upload = async (name: string) => {
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#3a3' } }).png().toBuffer()
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name)
    f.append('alt', 'A green square')
    f.append('licence', 'Owned by the agency')
    const res = await rest('POST', 'v1/agency/files', other, f)
    expect(res.status, JSON.stringify(res.body)).toBe(201)
    return String(res.body.id)
  }
  const file = async (id: string) => (await payload.findByID({ ...quiet, collection: 'submissionFiles', id })) as Doc
  const sweep = async () => {
    for (const d of (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zzal' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzal' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZAL' } }, pagination: false })).docs) {
      await (payload.db as any).collections.agencyUsage.deleteMany({ agency: String(d.id) })
      await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    }
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    await sweep()
    await (payload.db as any).collections.agencyUsage.createIndexes()
    const make = (name: string, apiKey: string, hourlyLimit: number) =>
      payload.create({
        ...quiet,
        collection: 'agencies',
        data: { name, contactEmail: `${name.replace(/\W+/g, '-').toLowerCase()}@example.test`, keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit, enableAPIKey: true, apiKey } as never,
      })
    agencyId = String((await make('ZZAL limited', secret, 3)).id)
    await make('ZZAL other', otherSecret, 1000)
  })
  afterAll(sweep)
  afterEach(() => vi.unstubAllEnvs())

  describe('the hourly limit', () => {
    it('answers 429 past hourlyLimit, with Retry-After, and says what is left on every answer', async () => {
      const remaining: string[] = []
      for (let i = 0; i < 3; i++) {
        const res = await rest('GET', 'v1/agency/topics', key)
        expect(res.status).toBe(200)
        expect(res.headers.get('x-ratelimit-limit')).toBe('3')
        remaining.push(String(res.headers.get('x-ratelimit-remaining')))
      }
      expect(remaining).toEqual(['2', '1', '0'])
      const over = await rest('GET', 'v1/agency/submissions', key)
      expect(over.status).toBe(429)
      expect(over.body).toEqual({ error: { code: 'rate_limited', message: expect.stringMatching(/made 3 calls this hour/) } })
      const wait = Number(over.headers.get('retry-after'))
      expect(wait).toBeGreaterThan(0)
      expect(wait).toBeLessThanOrEqual(3600)
      // Every endpoint counts, and another agency has its own count.
      expect((await rest('POST', 'v1/agency/submissions', key, { externalRef: 'zzal-x' })).status).toBe(429)
      expect((await rest('GET', 'v1/agency/topics', other)).status).toBe(200)
    })

    it('counts in the database, atomically, by the hour', async () => {
      const id = `zzal-count-${Date.now()}`
      const at = new Date('2030-01-01T10:15:00.000Z')
      const counts = await Promise.all(Array.from({ length: 20 }, () => countCall(payload, id, at)))
      expect(counts.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
      expect(await countCall(payload, id, new Date('2030-01-01T11:00:00.000Z'))).toBe(1)
      await (payload.db as any).collections.agencyUsage.deleteMany({ agency: id })
    })

    it('keeps the counts away from every generated route', async () => {
      const staff = { Authorization: 'users API-Key nobody' }
      for (const h of [key, staff, {}]) expect((await rest('GET', 'agencyUsage', h)).status).toBe(403)
      expect((await payload.count({ collection: 'agencyUsage', where: { agency: { equals: agencyId } }, overrideAccess: true })).totalDocs).toBeGreaterThan(0)
    })
  })

  describe('scanning', () => {
    it('records the scanner\'s answer, and fails a file whose scan never finishes', async () => {
      const ids = { clean: await upload('zzal-clean.png'), infected: await upload('zzal-infected.png'), error: await upload('zzal-error.png'), silent: await upload('zzal-silent.png'), odd: await upload('zzal-odd.png') }
      const byId = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]))
      const answers: Record<string, () => ScanResult | undefined> = {
        clean: () => ({ verdict: 'clean', detail: 'Fake: no threats.' }),
        infected: () => ({ verdict: 'infected', detail: 'Fake: EICAR.' }),
        error: () => {
          throw new Error('fake outage')
        },
        silent: () => undefined,
        odd: () => ({ verdict: 'probably-fine' as never, detail: '' }),
      }
      const options = { ...neuroncxAgencyOptions(), scanner: fakeScanner((f) => answers[byId[f.id]]?.() ?? { verdict: 'pending', detail: 'not mine' }) }
      const mine = { originalName: { like: 'zzal' } }
      await scanPendingFiles(payload, options, new Date(), mine)
      expect((await file(ids.clean)).scanStatus).toBe('clean')
      expect((await file(ids.infected))).toMatchObject({ scanStatus: 'infected', scanDetail: 'Fake: EICAR.' })
      for (const k of ['error', 'silent', 'odd'] as const) expect((await file(ids[k])).scanStatus, k).toBe('pending')
      expect((await file(ids.error)).scanDetail).toMatch(/fake outage/)
      // Past the time limit, a file still pending is failed, never clean.
      await scanPendingFiles(payload, options, new Date(Date.now() + (SCAN_TIMEOUT_MINUTES + 1) * MINUTE), mine)
      for (const k of ['error', 'silent', 'odd'] as const) {
        const f = await file(ids[k])
        expect(f.scanStatus, k).toBe('failed')
        expect(f.scanDetail).toMatch(/did not finish within/)
      }
      expect((await file(ids.clean)).scanStatus).toBe('clean')
      expect((await file(ids.infected)).scanStatus).toBe('infected')
    })

    it('changes nothing with no scanner set up: files wait for an admin', async () => {
      const id = await upload('zzal-manual.png')
      await scanPendingFiles(payload, { ...neuroncxAgencyOptions(), scanner: undefined }, new Date(Date.now() + 10 * DAY), { id: { equals: id } })
      expect((await file(id)).scanStatus).toBe('pending')
    })

    it('refuses the fake scanner outside tests, and approval off without a scanner', () => {
      const posts = { collections: [{ slug: 'posts', fields: [] }] } as never
      const scanner = fakeScanner(() => ({ verdict: 'clean', detail: '' }))
      expect(() => agencyContentPlugin({ ...neuroncxAgencyOptions(), scanner })(posts)).not.toThrow()
      vi.stubEnv('NODE_ENV', 'production')
      expect(() => agencyContentPlugin({ ...neuroncxAgencyOptions(), storage: undefined, scanner })(posts)).toThrow(/for tests only/)
      vi.unstubAllEnvs()
      expect(() => agencyContentPlugin({ ...neuroncxAgencyOptions(), requireApproval: false, scanner: undefined })(posts)).toThrow(/no scanner is set up/)
      expect(() => agencyContentPlugin({ ...neuroncxAgencyOptions(), requireApproval: false, scanner })(posts)).not.toThrow()
    })

    it('uses GuardDuty only when asked, on the private bucket', () => {
      vi.stubEnv('NODE_ENV', 'production')
      for (const [k, v] of Object.entries({ AGENCY_FILES_BUCKET: 'zz-b', AGENCY_FILES_REGION: 'ap-south-1', AGENCY_FILES_ACCESS_KEY_ID: 'zz-id', AGENCY_FILES_SECRET_ACCESS_KEY: 'zz-secret' })) vi.stubEnv(k, v)
      expect(neuroncxAgencyOptions().scanner).toBeUndefined()
      vi.stubEnv('AGENCY_SCAN_PROVIDER', 'guardduty')
      expect(neuroncxAgencyOptions().scanner?.name).toBe('GuardDuty Malware Protection for S3')
      vi.stubEnv('AGENCY_FILES_BUCKET', undefined)
      expect(neuroncxAgencyOptions().scanner).toBeUndefined()
    })

    it('runs both checks on a schedule, through the job runner', () => {
      const tasks = (payload.config.jobs.tasks ?? []) as Doc[]
      expect(tasks.find((t) => t.slug === 'agencyScanFiles')?.schedule).toEqual([{ cron: '*/2 * * * *', queue: 'agency' }])
      expect(tasks.find((t) => t.slug === 'agencyCleanUp')?.schedule).toEqual([{ cron: '17 * * * *', queue: 'agency' }])
    })
  })

  describe('clean-up', () => {
    it('deletes week-old files no article lists, and never one that is in use, whatever the article status', async () => {
      const unused = await upload('zzal-unused.png')
      const asHero = await upload('zzal-hero.png')
      const inImages = await upload('zzal-images.png')
      const rejectedHero = await upload('zzal-rejected.png')
      const send = (ref: string, body: Doc) =>
        rest('POST', 'v1/agency/submissions', other, { externalRef: ref, contentType: 'article', title: `ZZAL ${ref}`, bodyMarkdown: 'Text.', ...body })
      expect((await send('zzal-a', { heroImage: asHero })).status).toBe(201)
      expect((await send('zzal-b', { images: [inImages] })).status).toBe(201)
      const rejected = await send('zzal-c', { heroImage: rejectedHero })
      await payload.update({ collection: 'submissions', id: rejected.body.id, data: { status: 'rejected', feedback: 'No.' } as never, overrideAccess: true, context: { agencyContentServerWrite: true } })
      const unusedDoc = await file(unused)
      const dir = (payload.collections.submissionFiles.config.upload as { staticDir: string }).staticDir
      expect(existsSync(path.join(dir, unusedDoc.filename))).toBe(true)

      const mine = { originalName: { like: 'zzal' } }
      // Six days on, nothing is old enough.
      await cleanUpFiles(payload, new Date(Date.now() + 6 * DAY), mine)
      expect((await payload.count({ collection: 'submissionFiles', where: { id: { equals: unused } }, overrideAccess: true })).totalDocs).toBe(1)

      // Eight days on: only the unused file goes, its stored file with it.
      const fileIds = [unused, asHero, inImages, rejectedHero]
      await cleanUpFiles(payload, new Date(Date.now() + 8 * DAY), mine)
      const left = (await payload.find({ ...quiet, collection: 'submissionFiles', where: { id: { in: fileIds } }, pagination: false })).docs.map((d) => String(d.id))
      expect(left.sort()).toEqual([asHero, inImages, rejectedHero].sort())
      expect(existsSync(path.join(dir, unusedDoc.filename))).toBe(false)
    })
  })
})
