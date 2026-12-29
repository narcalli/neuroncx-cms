// @vitest-environment node
// Payload's REST, GraphQL and MCP routes stream Node buffers, which jsdom's own classes reject.
import 'dotenv/config'

import { createLocalReq, getPayload, type Payload } from 'payload'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { cronSecretMatches, jobsAccess } from '@/access/jobsRun'
import { isAgency, isOutsider, isStaff } from '@/access/staff'
import { noteBenchmarkGate, OUTSIDER_PUBLISH_MESSAGE } from '@/lifecycle/benchmarkGate'
import config from '@/payload.config'
import { ragAfterChange, RAG_QUEUE } from '@/rag/hooks'
import { KEY_SCHEDULE_MESSAGE, schedulePublish, STAFF_SCHEDULE_MESSAGE } from '@/review/schedulePublish'

import { graphql, rest } from '../helpers/routes'

/**
 * "Signed in" is not staff (src/access/staff.ts): an account from any auth
 * collection other than users gets what a visitor gets, through REST and
 * GraphQL, while staff sign-in, staff API keys, the website's draft preview
 * and MCP keep working. The outside account is a real agency API key
 * (src/plugins/agencyContent), signed in by Payload as it would be live.
 * Temporary records: zz-staff-.
 */

type Doc = Record<string, any>
// A scheduled publish saves without disableRevalidate, and revalidatePath needs a Next request.
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

const quiet = { overrideAccess: true, depth: 0, context: { disableRevalidate: true } } as const

describe('isStaff', () => {
  it('counts a users record, as a person, with a key or over MCP, and nothing else', () => {
    for (const _strategy of ['local-jwt', 'api-key', 'mcp-api-key']) expect(isStaff({ user: { collection: 'users', _strategy } as never })).toBe(true)
    for (const collection of ['agencies', 'payload-mcp-api-keys']) {
      expect(isStaff({ user: { collection, _strategy: 'api-key' } as never })).toBe(false)
      expect(isOutsider({ user: { collection, _strategy: 'api-key' } as never })).toBe(true)
    }
    expect(isAgency({ user: { collection: 'agencies', _strategy: 'api-key' } as never })).toBe(true)
    expect(isAgency({ user: { collection: 'users', _strategy: 'api-key' } as never })).toBe(false)
    expect(isStaff({ user: null })).toBe(false)
    expect(isOutsider({ user: null })).toBe(false)
  })
})

describe('through REST and GraphQL', () => {
  let payload: Payload
  let author: Doc
  let draftPage: Doc
  let livePage: Doc
  let customer: Doc
  let topic: Doc
  const password = `zz-staff-${Date.now()}`
  const outsiderSecret = `zz-staff-outsider-${Date.now()}`
  const staffSecret = `zz-staff-key-${Date.now()}`
  const mcpSecret = `zz-staff-mcp-${Date.now()}`
  const outsider = { Authorization: `agencies API-Key ${outsiderSecret}` }
  const staffKey = { Authorization: `users API-Key ${staffSecret}` }
  const page = (slug: string, extra: Doc = {}) => ({ title: `ZZ staff ${slug}`, slug, hero: { type: 'none' }, layout: [{ blockType: 'content', columns: [] }], ...extra })

  const sweep = async () => {
    for (const d of (await payload.find({ ...quiet, collection: 'pages', where: { slug: { like: 'zz-staff-' } }, draft: true, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'pages', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'customers', where: { slug: { like: 'zz-staff-' } }, draft: true, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'customers', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'categories', where: { slug: { like: 'zz-staff-' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'categories', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'payload-mcp-api-keys', where: { label: { like: 'zz-staff' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'payload-mcp-api-keys', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZSA' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const u of (await payload.find({ ...quiet, collection: 'users', where: { email: { like: 'zz-staff-' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    await sweep()
    author = await payload.create({
      ...quiet,
      collection: 'users',
      data: { email: 'zz-staff-author@example.test', password, role: 'author', enableAPIKey: true, apiKey: staffSecret } as never,
    })
    // The outside account: an agency with a live key. And an MCP key, used at the MCP endpoint.
    await payload.create({
      ...quiet,
      collection: 'agencies',
      data: { name: 'ZZSA agency', contactEmail: 'zz-staff-agency@example.test', keyExpiresAt: new Date(Date.now() + 86_400_000).toISOString(), enableAPIKey: true, apiKey: outsiderSecret } as never,
    })
    await payload.create({
      ...quiet,
      collection: 'payload-mcp-api-keys',
      data: { user: author.id, label: 'zz-staff mcp', enableAPIKey: true, apiKey: mcpSecret, pages: { find: true } } as never,
    })
    draftPage = await payload.create({ ...quiet, collection: 'pages', draft: true, data: page('zz-staff-draft', { _status: 'draft' }) as never })
    // Live, with a newer draft on top: what the website's preview should show.
    livePage = await payload.create({ ...quiet, collection: 'pages', data: page('zz-staff-live', { _status: 'published' }) as never })
    await payload.update({ ...quiet, collection: 'pages', id: livePage.id, draft: true, data: { title: 'ZZ staff live, newer draft' } as never })
    topic = await payload.create({ ...quiet, collection: 'categories', data: { title: 'ZZ staff topic', slug: 'zz-staff-topic' } as never })
    customer = await payload.create({
      ...quiet,
      collection: 'customers',
      data: { slug: 'zz-staff-customer', name: 'ZZ Staff Real Client', anonymisedName: 'A ZZ staff group', summary: 'ZZ summary', showName: false, clientName: 'ZZ Staff Client Name', _status: 'published' } as never,
    })
  })
  afterAll(sweep)

  it('signs the outside account in, as an account that is not staff', async () => {
    const { user } = await payload.auth({ headers: new Headers(outsider) })
    expect(user).toMatchObject({ collection: 'agencies', _strategy: 'api-key' })
  })

  describe('an account from outside users gets what a visitor gets', () => {
    it('over REST: no drafts, no versions, no writes', async () => {
      for (const headers of [{}, outsider]) {
        const drafts = await rest('GET', `pages?where[slug][equals]=zz-staff-draft&draft=true&depth=0`, headers)
        expect(drafts.status).toBe(200)
        expect(drafts.body.totalDocs).toBe(0)
        // The live page, not its newer draft. (With draft=true a visitor gets nothing for it: Payload reads the
        // latest version, which is a draft. That is Payload's behaviour for visitors, unchanged here.)
        const live = await rest('GET', `pages?where[slug][equals]=zz-staff-live&depth=0`, headers)
        expect(live.body.docs.map((d: Doc) => d.title)).toEqual(['ZZ staff zz-staff-live'])
        expect((await rest('GET', `pages/versions?where[parent][equals]=${livePage.id}`, headers)).status).toBe(403)
      }
      expect((await rest('POST', 'pages', outsider, page('zz-staff-made'))).status).toBe(403)
      expect((await rest('PATCH', `pages/${draftPage.id}`, outsider, { title: 'ZZ changed' })).status).toBe(403)
      expect((await rest('DELETE', `pages/${draftPage.id}`, outsider)).status).toBe(403)
      expect((await rest('POST', 'categories', outsider, { title: 'ZZ staff topic' })).status).toBe(403)
      expect((await payload.findByID({ ...quiet, collection: 'pages', id: draftPage.id, draft: true })).title).toBe('ZZ staff zz-staff-draft')
    })

    it("over REST: a customer's real name and client name stay hidden", async () => {
      const read = await rest('GET', `customers/${customer.id}?depth=0`, outsider)
      expect(read.status).toBe(200)
      expect(read.body).toMatchObject({ name: 'A ZZ staff group', slug: null })
      expect(read.body.clientName).toBeUndefined()
      const search = await rest('GET', `customers?where[name][like]=ZZ Staff Real&depth=0`, outsider)
      expect(search.body.totalDocs).toBe(0)
    })

    it('over REST: refused by the custom endpoints and the job runner', async () => {
      expect((await rest('GET', `pages/${livePage.id}/rollback-check?version=x`, outsider)).status).toBe(401)
      expect((await rest('GET', `sectors/${livePage.id}/benchmark-status`, outsider)).status).toBe(401)
      expect((await rest('POST', `pages/${draftPage.id}/move-block`, outsider, { blockId: 'b', toId: livePage.id })).status).toBe(401)
      expect((await rest('GET', 'payload-jobs/run?limit=1', outsider)).status).toBe(401)
      expect((await rest('GET', 'payload-jobs/handle-schedules', outsider)).status).toBe(401)
      expect((await rest('GET', 'payload-jobs?limit=1', outsider)).status).toBe(403)
    })

    it("never reads or changes an agency record, its own included, nor agency files, over REST or GraphQL", async () => {
      const own = (await payload.find({ ...quiet, collection: 'agencies', where: { name: { equals: 'ZZSA agency' } } })).docs[0]
      expect((await rest('GET', 'agencies', outsider)).status).toBe(403)
      expect((await rest('GET', `agencies/${own.id}`, outsider)).status).toBe(403)
      expect((await rest('GET', 'agencies/me', outsider)).status).toBe(403)
      expect((await rest('PATCH', `agencies/${own.id}`, outsider, { hourlyLimit: 100000, keyExpiresAt: '2099-01-01T00:00:00.000Z' })).status).toBe(403)
      expect((await rest('GET', 'submissionFiles', outsider)).status).toBe(403)
      expect((await graphql(`{ Agencies { totalDocs } }`, outsider)).errors?.[0]?.message).toMatch(/not allowed/i)
      expect((await graphql(`mutation { updateAgency(id: "${own.id}", data: { hourlyLimit: 100000 }) { id } }`, outsider)).errors?.[0]?.message).toMatch(/not allowed/i)
      expect((await graphql(`{ SubmissionFiles { totalDocs } }`, outsider)).errors?.[0]?.message).toMatch(/not allowed/i)
      expect((await payload.findByID({ ...quiet, collection: 'agencies', id: own.id })).hourlyLimit).toBe(60)
    })

    it('over GraphQL: no drafts, no versions, no writes, no real names', async () => {
      for (const headers of [{}, outsider]) {
        const drafts = await graphql(`{ Pages(where: { slug: { equals: "zz-staff-draft" } }, draft: true) { totalDocs } }`, headers)
        expect(drafts.data?.Pages?.totalDocs).toBe(0)
        const versions = await graphql(`{ versionsPages(where: { parent: { equals: "${livePage.id}" } }) { totalDocs } }`, headers)
        expect(versions.errors?.[0]?.message).toMatch(/not allowed/i)
      }
      const made = await graphql(`mutation { createCategory(data: { title: "ZZ staff gql", slug: "zz-staff-gql" }) { id } }`, outsider)
      expect(made.errors?.[0]?.message, JSON.stringify(made.errors).slice(0, 600)).toMatch(/not allowed/i)
      const changed = await graphql(`mutation { updateCategory(id: "${topic.id}", data: { title: "ZZ changed" }) { id } }`, outsider)
      expect(changed.errors?.[0]?.message, JSON.stringify(changed.errors).slice(0, 600)).toMatch(/not allowed/i)
      const removed = await graphql(`mutation { deleteCategory(id: "${topic.id}") { id } }`, outsider)
      expect(removed.errors?.[0]?.message).toMatch(/not allowed/i)
      expect((await payload.findByID({ ...quiet, collection: 'categories', id: topic.id })).title).toBe('ZZ staff topic')
      const gone = await graphql(`mutation { deletePage(id: "${draftPage.id}") { id } }`, outsider)
      expect(gone.errors?.[0]?.message).toMatch(/not allowed/i)
      const jobs = await graphql(`{ PayloadJobs(limit: 1) { totalDocs } }`, outsider)
      expect(jobs.errors?.[0]?.message).toMatch(/not allowed/i)
      const client = await graphql(`{ Customer(id: "${customer.id}") { name clientName } }`, outsider)
      expect(client.data?.Customer).toEqual({ name: 'A ZZ staff group', clientName: null })
      expect((await payload.find({ ...quiet, collection: 'categories', where: { slug: { equals: 'zz-staff-gql' } } })).totalDocs).toBe(0)
    })
  })

  describe('staff and MCP still work', () => {
    it('signs a person in with email and password, and the session sees drafts over REST and GraphQL', async () => {
      const login = await rest('POST', 'users/login', {}, { email: 'zz-staff-author@example.test', password })
      expect(login.status, JSON.stringify(login.body)).toBe(200)
      const session = { Authorization: `JWT ${login.body.token}` }
      expect((await rest('GET', 'users/me', session)).body.user?.id).toBe(author.id)
      expect((await rest('GET', `pages?where[slug][equals]=zz-staff-draft&draft=true&depth=0`, session)).body.totalDocs).toBe(1)
      const gql = await graphql(`{ Pages(where: { slug: { equals: "zz-staff-draft" } }, draft: true) { totalDocs } }`, session)
      expect(gql.data?.Pages?.totalDocs).toBe(1)
    })

    it("lets a staff API key save a draft, read versions and a customer's real name, but not delete", async () => {
      const made = await rest('POST', 'pages?draft=true', staffKey, page('zz-staff-by-key', { _status: 'draft' }))
      expect(made.status).toBe(201)
      expect(made.body.doc._status).toBe('draft')
      expect((await rest('GET', `pages/versions?where[parent][equals]=${livePage.id}`, staffKey)).body.totalDocs).toBeGreaterThan(0)
      expect((await rest('GET', `customers/${customer.id}?depth=0`, staffKey)).body).toMatchObject({ name: 'ZZ Staff Real Client', clientName: 'ZZ Staff Client Name' })
      expect((await rest('DELETE', `pages/${made.body.doc.id}`, staffKey)).status).toBe(403)
    })

    it("shows the website's draft preview the newer draft, signed in as it does (neuroncx-website src/utilities/cms.ts)", async () => {
      const preview = await rest('GET', `pages?where[slug][equals]=zz-staff-live&draft=true&depth=0&limit=1`, staffKey)
      expect(preview.body.docs.map((d: Doc) => d.title)).toEqual(['ZZ staff live, newer draft'])
      const gql = await graphql(`{ Pages(where: { slug: { equals: "zz-staff-live" } }, draft: true) { docs { title } } }`, staffKey)
      expect(gql.data?.Pages?.docs).toEqual([{ title: 'ZZ staff live, newer draft' }])
    })

    it("answers an MCP key at /api/mcp as its user, who is staff, so it finds drafts", async () => {
      const call = await rest(
        'POST',
        'mcp',
        { Authorization: `Bearer ${mcpSecret}`, Accept: 'application/json, text/event-stream' },
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'findPages', arguments: { where: JSON.stringify({ slug: { equals: 'zz-staff-draft' } }), draft: true } },
        },
      )
      expect(call.status).toBe(200)
      const text = typeof call.body === 'string' ? call.body : JSON.stringify(call.body)
      expect(text).toContain('ZZ staff zz-staff-draft')
      // And refused with the wrong key.
      expect((await rest('POST', 'mcp', { Authorization: 'Bearer zz-staff-not-a-key' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).status).toBe(401)
    })
  })
})

/**
 * Agency keys sign in with the same 'api-key' label as staff keys (payload
 * 3.84.1, auth/strategies/apiKey.js). Every rule that reads that label
 * (src/access/apiKeyRequest.ts) must still refuse an agency key, and still
 * treat a staff key as it did.
 */
describe("rules that read the 'api-key' label", () => {
  let payload: Payload
  beforeAll(async () => {
    payload = await getPayload({ config: await config })
  })
  const agencyKey = { id: '000000000000000000000009', collection: 'agencies', _strategy: 'api-key' }
  const adminKey = { id: '000000000000000000000001', collection: 'users', role: 'admin', _strategy: 'api-key' }
  const authorKey = { ...adminKey, role: 'author' }
  const admin = { ...adminKey, _strategy: 'local-jwt' }
  const reqFor = (user: unknown) => createLocalReq({ user: user as never }, payload)

  it('refuses an agency key, and treats staff keys as before, in every such rule', async () => {
    const { adminInPerson, ownerOrAdminInPerson } = await import('@/access/adminInPerson')
    const { isApiKeyRequest } = await import('@/access/apiKeyRequest')
    const { noPublishWithApiKey, API_KEY_PUBLISH_MESSAGE } = await import('@/fields/publishStatus')
    const statusOptions = async (user: unknown) => ({ req: await reqFor(user), collectionSlug: 'posts', hasMany: false, options: [{ label: 'Published', value: 'published' }, { label: 'Draft', value: 'draft' }] }) as never
    const pages = payload.collections.pages.config.access
    const media = payload.collections.media.config.access
    const locks = payload.collections['payload-locked-documents'].config.access
    for (const [user, expected] of [
      [agencyKey, { key: true, adminInPerson: false, owner: false, publish: API_KEY_PUBLISH_MESSAGE, del: false, mediaUpdate: false, locks: false }],
      [adminKey, { key: true, adminInPerson: false, owner: false, publish: API_KEY_PUBLISH_MESSAGE, del: false, mediaUpdate: false, locks: false }],
      [authorKey, { key: true, adminInPerson: false, owner: false, publish: API_KEY_PUBLISH_MESSAGE, del: false, mediaUpdate: false, locks: false }],
      [admin, { key: false, adminInPerson: true, owner: true, publish: true, del: true, mediaUpdate: true, locks: true }],
    ] as const) {
      const req = await reqFor(user)
      const got = {
        key: isApiKeyRequest(req),
        adminInPerson: Boolean(await adminInPerson({ req })),
        owner: Boolean(await ownerOrAdminInPerson({ req })),
        publish: await noPublishWithApiKey('published', await statusOptions(user)),
        del: Boolean(await pages.delete!({ req })),
        mediaUpdate: Boolean(await media.update!({ req })),
        locks: Boolean(await locks.create!({ req })),
      }
      expect(got, JSON.stringify(user)).toEqual(expected)
    }
    // Schedule publish: an agency key is refused as not staff, a staff key as a key.
    const args = async (user: unknown) => ({ req: await reqFor(user), type: 'publish', date: new Date(), doc: { relationTo: 'pages', value: 'x' } }) as never
    expect(await schedulePublish(await args(agencyKey))).toEqual({ error: STAFF_SCHEDULE_MESSAGE })
    expect(await schedulePublish(await args(adminKey))).toEqual({ error: KEY_SCHEDULE_MESSAGE })
  })
})

describe('the job runner and the jobs queue', () => {
  let payload: Payload
  let admin: Doc
  let author: Doc
  let page: Doc
  const jobIds: string[] = []
  const as = (user: Doc, _strategy: string) => ({ ...user, collection: 'users', _strategy })
  const reqWith = async (user: unknown, authorization?: string) => {
    const req = await createLocalReq({ user: user as never }, payload)
    ;(req as { headers: Headers }).headers = new Headers(authorization ? { authorization } : {})
    return req
  }
  const sweep = async () => {
    for (const d of (await payload.find({ ...quiet, collection: 'pages', where: { slug: { like: 'zz-staffjobs-' } }, draft: true, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'pages', id: d.id })
    for (const u of (await payload.find({ ...quiet, collection: 'users', where: { email: { like: 'zz-staffjobs-' } }, pagination: false })).docs)
      await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    await sweep()
    const password = `zz-staffjobs-${Date.now()}`
    admin = await payload.create({ ...quiet, collection: 'users', data: { email: 'zz-staffjobs-admin@example.test', password, role: 'admin' } as never })
    author = await payload.create({ ...quiet, collection: 'users', data: { email: 'zz-staffjobs-author@example.test', password, role: 'author' } as never })
    page = await payload.create({
      ...quiet,
      collection: 'pages',
      draft: true,
      data: { title: 'ZZ staff jobs page', slug: 'zz-staffjobs-page', hero: { type: 'none' }, layout: [{ blockType: 'content', columns: [] }], _status: 'draft' } as never,
    })
  })
  afterEach(() => vi.unstubAllEnvs())
  afterAll(async () => {
    for (const id of jobIds) await payload.delete({ ...quiet, collection: 'payload-jobs', id }).catch(() => undefined)
    await sweep()
  })

  it('matches CRON_SECRET only when it is set and the header is exactly "Bearer <secret>"', () => {
    for (const secret of [undefined, '']) {
      vi.stubEnv('CRON_SECRET', secret)
      for (const header of ['Bearer undefined', 'Bearer ', 'Bearer', '', null, undefined]) expect(cronSecretMatches(header)).toBe(false)
    }
    vi.stubEnv('CRON_SECRET', 'the-cron-secret')
    expect(cronSecretMatches('Bearer the-cron-secret')).toBe(true)
    for (const header of ['Bearer the-cron-secreT', 'Bearer the-cron-secret ', 'Bearer x', 'Bearer undefined', 'the-cron-secret', `Bearer ${'a'.repeat(200)}`, null])
      expect(cronSecretMatches(header)).toBe(false)
  })

  it('runs jobs only for an admin in person or the scheduler with CRON_SECRET', async () => {
    vi.stubEnv('CRON_SECRET', 'the-cron-secret')
    const outsider = { id: 'k1', collection: 'payload-mcp-api-keys', _strategy: 'api-key' }
    const cases: [unknown, string | undefined, boolean][] = [
      [null, undefined, false],
      [null, 'Bearer wrong', false],
      [null, 'Bearer the-cron-secret', true],
      [outsider, undefined, false],
      [as(author, 'local-jwt'), undefined, false],
      [as(author, 'api-key'), undefined, false],
      [as(admin, 'api-key'), undefined, false],
      [as(admin, 'mcp-api-key'), undefined, false],
      [as(admin, 'local-jwt'), undefined, true],
    ]
    for (const [user, header, may] of cases) expect(jobsAccess.run({ req: await reqWith(user, header) }), JSON.stringify({ user, header })).toBe(may)
    vi.stubEnv('CRON_SECRET', '')
    expect(jobsAccess.run({ req: await reqWith(null, 'Bearer ') })).toBe(false)
    expect(jobsAccess.run({ req: await reqWith(null, 'Bearer undefined') })).toBe(false)
  })

  it('refuses the runner over REST with no secret configured, whatever the header', async () => {
    for (const secret of [undefined, '']) {
      vi.stubEnv('CRON_SECRET', secret)
      for (const authorization of ['Bearer undefined', 'Bearer ', 'Bearer']) {
        expect((await rest('GET', 'payload-jobs/run?limit=1', { Authorization: authorization })).status).toBe(401)
        expect((await rest('GET', 'payload-jobs/handle-schedules', { Authorization: authorization })).status).toBe(401)
      }
    }
  })

  it('lets staff, not other accounts, queue or cancel through the Local API with access checked', async () => {
    for (const [user, may] of [[as(author, 'local-jwt'), true], [as(author, 'api-key'), true], [{ id: 'k1', collection: 'payload-mcp-api-keys' }, false], [null, false]] as const) {
      const req = await reqWith(user)
      expect(jobsAccess.queue({ req })).toBe(may)
      expect(jobsAccess.cancel({ req })).toBe(may)
    }
  })

  it('still queues the RAG sync from a hook during an author\'s save', async () => {
    const id = `zz-staffjobs-rag-${Date.now()}`
    const req = await reqWith(as(author, 'local-jwt'))
    await ragAfterChange({ doc: { id, _status: 'published' }, previousDoc: {}, collection: { slug: 'integrations' }, req } as never)
    const queued = await payload.find({ ...quiet, collection: 'payload-jobs', where: { taskSlug: { equals: 'ragSyncDoc' }, 'input.id': { equals: id } } })
    expect(queued.docs).toHaveLength(1)
    expect(queued.docs[0]).toMatchObject({ queue: RAG_QUEUE })
    jobIds.push(String(queued.docs[0].id))
  })

  it("still runs an author's scheduled publish, which runs as the author", async () => {
    const standards = (await payload.findGlobal({ slug: 'contentStandards', depth: 0, overrideAccess: true })) as { reviewRequired?: boolean }
    // With the review workflow on, an author may not schedule on pages at all; the test database has it off.
    expect(standards.reviewRequired ?? false).toBe(false)
    const req = await reqWith(as(author, 'local-jwt'))
    // The admin's date picker sends a Date.
    const result = await schedulePublish({ req, type: 'publish', date: new Date(Date.now() - 1000), doc: { relationTo: 'pages', value: page.id } } as never)
    expect(result).not.toHaveProperty('error')
    await payload.jobs.run({ where: { 'input.doc.value': { equals: page.id } } } as never)
    const left = await payload.find({ ...quiet, collection: 'payload-jobs', where: { 'input.doc.value': { equals: page.id } } })
    expect((await payload.findByID({ ...quiet, collection: 'pages', id: page.id }))._status, JSON.stringify(left.docs).slice(0, 1500)).toBe('published')
  })
})

describe('the benchmark gate note (#20) and Schedule publish (#21): nobody, staff and outsiders kept apart', () => {
  let payload: Payload
  beforeAll(async () => {
    payload = await getPayload({ config: await config })
  })
  const staff = { id: '000000000000000000000001', collection: 'users', role: 'author', _strategy: 'local-jwt' }
  const outsider = { id: '000000000000000000000002', collection: 'agencies', _strategy: 'api-key' }
  const reqFor = async (user: unknown) => createLocalReq({ user: user as never }, payload)

  it('gate: nobody signed in is left alone, as before; staff are checked, as before; an outsider is refused', async () => {
    const content = { name: 'ZZ gate', _status: 'published' }
    const nobody = await reqFor(null)
    await expect(noteBenchmarkGate('sectors', content, undefined, nobody)).resolves.toBeUndefined()
    expect(nobody.context.benchmarkGate).toBeUndefined()
    const asStaff = await reqFor(staff)
    await expect(noteBenchmarkGate('sectors', content, undefined, asStaff)).resolves.toBeUndefined()
    expect(asStaff.context.benchmarkGate).toHaveProperty(['sectors:new'])
    await expect(noteBenchmarkGate('sectors', content, undefined, await reqFor(outsider))).rejects.toMatchObject({ status: 403, message: OUTSIDER_PUBLISH_MESSAGE })
    // Collections the gate does not cover are untouched.
    await expect(noteBenchmarkGate('pages', content, undefined, await reqFor(outsider))).resolves.toBeUndefined()
  })

  it('schedule: nobody signed in is refused, as before; a staff key is refused, as before; an outsider is refused', async () => {
    const args = async (user: unknown) => ({ req: await reqFor(user), type: 'publish', date: new Date().toISOString(), doc: { relationTo: 'pages', value: 'x' } }) as never
    expect(await schedulePublish(await args(null))).toEqual({ error: KEY_SCHEDULE_MESSAGE })
    expect(await schedulePublish(await args({ ...staff, _strategy: 'api-key' }))).toEqual({ error: KEY_SCHEDULE_MESSAGE })
    expect(await schedulePublish(await args(outsider))).toEqual({ error: STAFF_SCHEDULE_MESSAGE })
  })
})
