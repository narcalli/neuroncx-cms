// @vitest-environment node
import 'dotenv/config'

import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'

import { graphql, rest } from '../helpers/routes'

/**
 * API keys never travel with a linked record. Payload decrypts a key on
 * every read of its account (auth/baseFields/apiKey.js), including when the
 * account is populated into another record: an agency into its articles and
 * files, a staff user into decidedBy, updatedBy, authors, History or a
 * post's versions. Only a direct read of the account itself returns its key.
 * Checked through REST, GraphQL, versions, History, MCP and the logs.
 * Temporary records: ZZAK, zzak.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

type Doc = Record<string, any>
const quiet = { overrideAccess: true, depth: 0, context: { disableRevalidate: true } } as const
const DAY = 86_400_000

describe('API keys in linked records', () => {
  let payload: Payload
  let admin: Doc
  let agency: Doc
  let submissionId: string
  let postId: string
  const password = `zzak-${Date.now()}`
  const agencySecret = `zzak-agency-key-${Date.now()}`
  const adminSecret = `zzak-admin-key-${Date.now()}`
  const mcpSecret = `zzak-mcp-${Date.now()}`
  const secrets = [agencySecret, adminSecret]
  let asAdmin: Record<string, string>
  const logged: string[] = []
  const person = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'local-jwt' })
  const noKeyIn = (value: unknown, where: string) => {
    const text = JSON.stringify(value)
    for (const s of secrets) expect(text, `${where} carries an API key`).not.toContain(s)
  }

  const sweep = async () => {
    const admins = (await payload.find({ ...quiet, collection: 'users', where: { email: { equals: 'zzak-admin@example.test' } } })).docs
    for (const p of (await payload.find({ ...quiet, collection: 'posts', where: { title: { like: 'ZZAK' } }, draft: true, pagination: false })).docs)
      await payload.delete({ collection: 'posts', id: p.id, context: { disableRevalidate: true }, ...(admins[0] ? { user: person(admins[0] as Doc) as never, overrideAccess: false } : { overrideAccess: true }) })
    for (const p of (await payload.find({ ...quiet, collection: 'pages', where: { slug: { like: 'zzak-' } }, draft: true, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'pages', id: p.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissions', where: { externalRef: { like: 'zzak' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissions', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'submissionFiles', where: { originalName: { like: 'zzak' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'submissionFiles', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'payload-mcp-api-keys', where: { label: { like: 'zzak' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'payload-mcp-api-keys', id: d.id })
    for (const d of (await payload.find({ ...quiet, collection: 'agencies', where: { name: { like: 'ZZAK' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'agencies', id: d.id })
    for (const u of (await payload.find({ ...quiet, collection: 'users', where: { email: { like: 'zzak-' } }, pagination: false })).docs) await payload.delete({ ...quiet, collection: 'users', id: u.id })
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    await sweep()
    for (const level of ['info', 'warn', 'error', 'debug'] as const) {
      const original = payload.logger[level].bind(payload.logger)
      vi.spyOn(payload.logger, level).mockImplementation(((...args: unknown[]) => {
        logged.push(JSON.stringify(args, (_k, v) => (v instanceof Error ? { message: v.message, stack: v.stack } : v)))
        return (original as (...a: unknown[]) => void)(...args)
      }) as never)
    }
    admin = (await payload.create({ ...quiet, collection: 'users', data: { email: 'zzak-admin@example.test', password, role: 'admin', enableAPIKey: true, apiKey: adminSecret } as never })) as Doc
    agency = (await payload.create({
      ...quiet,
      collection: 'agencies',
      data: { name: 'ZZAK agency', contactEmail: 'zzak@example.test', keyExpiresAt: new Date(Date.now() + DAY).toISOString(), hourlyLimit: 100000, enableAPIKey: true, apiKey: agencySecret } as never,
    })) as Doc
    await payload.create({ ...quiet, collection: 'payload-mcp-api-keys', data: { user: admin.id, label: 'zzak mcp', enableAPIKey: true, apiKey: mcpSecret, pages: { find: true } } as never })
    asAdmin = { Authorization: `JWT ${(await rest('POST', 'users/login', {}, { email: 'zzak-admin@example.test', password })).body.token}` }
    const sent = await rest('POST', 'v1/agency/submissions', { Authorization: `agencies API-Key ${agencySecret}` }, { externalRef: 'zzak-1', contentType: 'article', title: 'ZZAK one', bodyMarkdown: 'Text.' })
    submissionId = sent.body.id
    // An admin in person accepts: decidedBy links the admin, and the draft post is saved by them (History, updatedBy).
    await payload.update({ collection: 'submissions', id: submissionId, data: { status: 'accepted' } as never, user: person(admin) as never, overrideAccess: false, depth: 0 })
    postId = String(((await payload.findByID({ ...quiet, collection: 'submissions', id: submissionId })) as Doc).post)
    await payload.update({ collection: 'posts', id: postId, draft: true, data: { authors: [admin.id], title: 'ZZAK one, edited' } as never, user: person(admin) as never, overrideAccess: false, depth: 0, context: { disableRevalidate: true } })
    await payload.create({
      collection: 'pages',
      data: { title: 'ZZAK page', slug: 'zzak-page', hero: { type: 'none' }, layout: [{ blockType: 'content', columns: [] }], _status: 'draft' } as never,
      draft: true,
      user: person(admin) as never,
      overrideAccess: false,
      context: { disableRevalidate: true },
    })
  })
  afterAll(sweep)

  it('still shows an account its own key, and an admin the key on the account itself', async () => {
    expect((await rest('GET', `agencies/${agency.id}`, asAdmin)).body.apiKey).toBe(agencySecret)
    expect((await rest('GET', `users/${admin.id}`, asAdmin)).body.apiKey).toBe(adminSecret)
    expect((await rest('GET', 'users/me', asAdmin)).body.user.apiKey).toBe(adminSecret)
  })

  it('never returns a key through REST, at any depth', async () => {
    for (const depth of [1, 2, 3]) {
      noKeyIn((await rest('GET', `submissions/${submissionId}?depth=${depth}`, asAdmin)).body, `submissions depth ${depth}`)
      noKeyIn((await rest('GET', `submissions?depth=${depth}`, asAdmin)).body, `submissions list depth ${depth}`)
      noKeyIn((await rest('GET', `posts/${postId}?depth=${depth}&draft=true`, asAdmin)).body, `post depth ${depth}`)
      noKeyIn((await rest('GET', `posts/versions?where[parent][equals]=${postId}&depth=${depth}`, asAdmin)).body, `post versions depth ${depth}`)
      noKeyIn((await rest('GET', `contentEvents?where[doc][equals]=${postId}&depth=${depth}`, asAdmin)).body, `History depth ${depth}`)
      noKeyIn((await rest('GET', `payload-mcp-api-keys?depth=${depth}`, asAdmin)).body, `MCP keys depth ${depth}`)
    }
    const populated = (await rest('GET', `submissions/${submissionId}?depth=1`, asAdmin)).body
    expect(populated.agency).toMatchObject({ name: 'ZZAK agency' })
    expect(populated.agency.apiKey ?? null).toBeNull()
    // Asking for the key by name through populate or select does not bring it back.
    noKeyIn((await rest('GET', `submissions/${submissionId}?depth=1&populate[agencies][apiKey]=true`, asAdmin)).body, 'populate apiKey')
    noKeyIn((await rest('GET', `submissions/${submissionId}?depth=1&select[agency]=true&populate[agencies][apiKey]=true&populate[agencies][enableAPIKey]=true`, asAdmin)).body, 'select populate')
  })

  it('never returns a key through GraphQL', async () => {
    const res = await graphql(
      `{ Submission(id: "${submissionId}") { agency { name apiKey } decidedBy { email apiKey } } Post(id: "${postId}", draft: true) { authors { email apiKey } updatedBy { email apiKey } } }`,
      asAdmin,
    )
    expect(res.data?.Submission?.agency?.name, JSON.stringify(res)).toBe('ZZAK agency')
    noKeyIn(res, 'GraphQL')
    const versions = await graphql(`{ versionsPosts(where: { parent: { equals: "${postId}" } }) { docs { version { authors { apiKey } updatedBy { apiKey } } } } }`, asAdmin)
    noKeyIn(versions, 'GraphQL versions')
    const events = await graphql(`{ ContentEvents(where: { doc: { equals: "${postId}" } }) { docs { user { apiKey } } } }`, asAdmin)
    noKeyIn(events, 'GraphQL History')
    // GraphQL cannot tell a linked record from a direct one, so it returns no key at all; REST still does, directly.
    noKeyIn(await graphql(`{ Agency(id: "${agency.id}") { apiKey } User(id: "${admin.id}") { apiKey } meUser { user { apiKey } } }`, asAdmin), 'GraphQL direct')
  })

  it('never returns a key through MCP', async () => {
    const res = await rest('POST', 'mcp', { Authorization: `Bearer ${mcpSecret}`, Accept: 'application/json, text/event-stream' }, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'findPages', arguments: { where: JSON.stringify({ slug: { equals: 'zzak-page' } }), draft: true, depth: 3 } },
    })
    expect(res.status).toBe(200)
    expect(JSON.stringify(res.body)).toContain('ZZAK page')
    noKeyIn(res.body, 'MCP')
  })

  it('never writes a key to the logs', () => {
    expect(logged.length).toBeGreaterThanOrEqual(0)
    for (const line of logged) noKeyIn(line, 'a log line')
  })
})
