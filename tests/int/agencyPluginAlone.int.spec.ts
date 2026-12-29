// @vitest-environment node
import 'dotenv/config'
import os from 'os'
import path from 'path'

import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig, createLocalReq, getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { agencyContentPlugin } from '@/plugins/agencyContent'
import { LIVE_ADMIN_ONLY_MESSAGE } from '@/plugins/agencyContent/target'

import { TEST_DB_URL } from '../../scripts/test-db.mjs'

/**
 * The plugin on a site with none of this site's own rules: no History
 * rollback rule, no closing of Payload's internal collections and globals,
 * no staff-only defaults. What the plugin promises it must keep by itself
 * (spec section 2, "Build it so it can move"): a version restored to live on
 * an agency post needs an admin, and the payload-jobs-stats global its
 * scheduled tasks bring is closed to the API. Its own database.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

type Doc = Record<string, any>
const DAY = 86_400_000

const isStaff = (req: { user?: Doc | null }) => req.user?.collection === 'users'
const isAdmin = (req: { user?: Doc | null }) => req.user?.collection === 'users' && req.user?.role === 'admin' && req.user?._strategy !== 'api-key'

const bareSite = () =>
  buildConfig({
    secret: 'zz-plugin-alone-secret',
    db: mongooseAdapter({ url: TEST_DB_URL.replace('/neuroncx?', '/agency_plugin_alone?') }),
    editor: lexicalEditor(),
    sharp,
    admin: { user: 'users' },
    collections: [
      { slug: 'users', auth: { useAPIKey: true }, fields: [{ name: 'role', type: 'select', options: ['admin', 'author'], defaultValue: 'author' }] },
      { slug: 'categories', access: { read: () => true }, fields: [{ name: 'title', type: 'text' }, { name: 'slug', type: 'text' }] },
      { slug: 'media', access: { read: () => true }, upload: { staticDir: path.join(os.tmpdir(), 'ncx-plugin-alone-media') }, fields: [{ name: 'alt', type: 'text' }] },
      {
        slug: 'posts',
        versions: { drafts: true },
        access: { read: () => true, create: ({ req }) => isStaff(req), update: ({ req }) => isStaff(req), delete: ({ req }) => isStaff(req) },
        fields: [
          { name: 'title', type: 'text' },
          { name: 'content', type: 'richText' },
        ],
      },
    ],
    plugins: [
      agencyContentPlugin({
        isStaff,
        isAdmin,
        topics: { collection: 'categories', slugField: 'slug', nameField: 'title' },
        storage: { localDir: path.join(os.tmpdir(), 'ncx-plugin-alone-files') },
        target: { collection: 'posts', contentField: 'content' },
        toTargetData: (a) => ({ title: a.title, content: a.content }),
        media: { collection: 'media', toData: (f) => ({ alt: f.alt }) },
      }),
    ],
  })

describe('the plugin without this site\'s own rules', () => {
  let payload: Payload
  let admin: Doc
  let author: Doc
  let postId: string
  const person = (u: Doc) => ({ ...u, collection: 'users', _strategy: 'local-jwt' })

  beforeAll(async () => {
    payload = await getPayload({ config: bareSite(), key: 'agency-plugin-alone' })
    // A fresh database each run. MongoDB cannot create a collection inside a transaction, so every one is made first.
    const db = payload.db as any
    await db.connection.dropDatabase()
    for (const model of [...Object.values(db.collections), ...Object.values(db.versions ?? {}), db.globals].filter(Boolean)) await (model as any).createCollection()
    for (const model of Object.values(db.collections)) await (model as any).createIndexes()
    await (await import('@/plugins/agencyContent/review')).ensureOnePostIndex(payload, { target: { collection: 'posts' } } as never)
    admin = (await payload.create({ collection: 'users', data: { email: 'zzpa-admin@example.test', password: 'zzpa-password', role: 'admin' } as never, overrideAccess: true })) as Doc
    author = (await payload.create({ collection: 'users', data: { email: 'zzpa-author@example.test', password: 'zzpa-password', role: 'author' } as never, overrideAccess: true })) as Doc
    const agency = (await payload.create({
      collection: 'agencies',
      data: { name: 'ZZPA agency', contactEmail: 'zzpa@example.test', keyExpiresAt: new Date(Date.now() + DAY).toISOString(), enableAPIKey: true, apiKey: 'zzpa-key' } as never,
      overrideAccess: true,
    })) as Doc
    const submission = (await payload.create({
      collection: 'submissions',
      data: { agency: agency.id, externalRef: 'zzpa-1', contentType: 'article', title: 'ZZPA one', bodyMarkdown: 'Text.', status: 'in_review', contentHash: 'x' } as never,
      overrideAccess: true,
      context: { agencyContentServerWrite: true },
    })) as Doc
    await payload.update({ collection: 'submissions', id: submission.id, data: { status: 'accepted' } as never, user: person(admin) as never, overrideAccess: false })
    postId = String(((await payload.findByID({ collection: 'submissions', id: submission.id, overrideAccess: true, depth: 0 })) as Doc).post)
    // Published twice by the admin.
    await payload.update({ collection: 'posts', id: postId, data: { _status: 'published', title: 'ZZPA live one' } as never, user: person(admin) as never, overrideAccess: false })
    await payload.update({ collection: 'posts', id: postId, data: { _status: 'published', title: 'ZZPA live two' } as never, user: person(admin) as never, overrideAccess: false })
  })
  afterAll(async () => {
    await payload.db.connection?.dropDatabase?.()
    await payload.db.destroy?.()
  })

  it('refuses an author restoring an old version of an agency post to live, with no History rule to do it', async () => {
    const versions = await payload.findVersions({ collection: 'posts', where: { parent: { equals: postId } }, sort: 'createdAt', overrideAccess: true })
    const first = versions.docs.find((v) => (v.version as Doc).title === 'ZZPA live one')!
    await expect(payload.restoreVersion({ collection: 'posts', id: String(first.id), user: person(author) as never, overrideAccess: false })).rejects.toThrow(LIVE_ADMIN_ONLY_MESSAGE)
    expect(((await payload.findByID({ collection: 'posts', id: postId, overrideAccess: true })) as Doc).title).toBe('ZZPA live two')
    // And the draft=true route to publishing.
    await expect(
      payload.update({ collection: 'posts', id: postId, draft: true, data: { _status: 'published', title: 'ZZPA by author' } as never, user: person(author) as never, overrideAccess: false }),
    ).rejects.toThrow(LIVE_ADMIN_ONLY_MESSAGE)
  })

  it('closes payload-jobs-stats, which its scheduled tasks bring, with no site rule to do it', async () => {
    const stats = payload.config.globals.find((g) => g.slug === 'payload-jobs-stats')
    expect(stats, 'the global exists once tasks run on a schedule').toBeTruthy()
    for (const user of [null, person(author), person(admin), { id: 'a1', collection: 'agencies', _strategy: 'api-key' }]) {
      const req = await createLocalReq({ user: user as never }, payload)
      for (const op of ['read', 'update'] as const) expect(Boolean(await (stats!.access as Record<string, (a: unknown) => unknown>)[op]({ req })), `${op} for ${JSON.stringify(user)}`).toBe(false)
    }
  })
})
