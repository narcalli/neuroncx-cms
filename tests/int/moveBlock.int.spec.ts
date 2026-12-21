import config from '@payload-config'
import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { moveBlock, withoutIds } from '@/collections/Pages/blockMove'
import { Pages } from '@/collections/Pages'

/** Move a block to the end of another page, both saved as drafts. */

let payload: Payload
const quiet = { context: { disableRevalidate: true }, depth: 0 } as const
const created: string[] = []
const admin = { id: '000000000000000000000001', email: 'zz-mb@example.test', collection: 'users', role: 'admin', _strategy: 'local-jwt' } as any

const content = (text: string) => ({ blockType: 'content', blockName: text, columns: [] })
const page = async (slug: string, layout: Record<string, unknown>[]) => {
  const doc = await payload.create({
    ...quiet,
    collection: 'pages',
    data: { title: `ZZ MB ${slug}`, slug: `zz-mb-${slug}`, hero: { type: 'none' }, layout, _status: 'published' } as any,
  })
  created.push(String(doc.id))
  return doc as any
}
const draftOf = async (id: string) => (await payload.findByID({ ...quiet, collection: 'pages', id, draft: true })) as any
const liveOf = async (id: string) => (await payload.findByID({ ...quiet, collection: 'pages', id, draft: false })) as any
const names = (doc: any) => (doc.layout ?? []).map((b: any) => b.blockName)

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  const left = await payload.find({ ...quiet, collection: 'pages', where: { slug: { like: 'zz-mb-' } }, limit: 50, draft: true })
  for (const d of left.docs) await payload.delete({ ...quiet, collection: 'pages', id: d.id })
})

afterAll(async () => {
  for (const id of created) await payload.delete({ ...quiet, collection: 'pages', id }).catch(() => undefined)
})

describe('moving a block', () => {
  it('puts it at the end of the other page and takes it off this one, as drafts, with the live pages unchanged', async () => {
    const from = await page('from', [content('A'), content('B'), content('C')])
    const to = await page('to', [content('X')])
    const b = from.layout[1]

    const result = await moveBlock({ payload, user: admin, fromId: from.id, blockId: b.id, toId: to.id })
    expect(result).toEqual({ ok: true, blockType: 'content', to: { id: to.id, title: 'ZZ MB to' } })

    const toDraft = await draftOf(to.id)
    expect(names(toDraft)).toEqual(['X', 'B'])
    expect(toDraft.layout[1].id).not.toBe(b.id)
    expect(names(await draftOf(from.id))).toEqual(['A', 'C'])
    // Nothing changes on the live site until each page is published.
    expect(names(await liveOf(to.id))).toEqual(['X'])
    expect(names(await liveOf(from.id))).toEqual(['A', 'B', 'C'])
  })

  it('refuses without a user, the same page, or a block that is not there', async () => {
    const from = await page('refuse-from', [content('A')])
    const to = await page('refuse-to', [content('Z')])
    const id = from.layout[0].id
    expect(await moveBlock({ payload, user: null, fromId: from.id, blockId: id, toId: to.id })).toMatchObject({ ok: false, status: 401 })
    expect(await moveBlock({ payload, user: admin, fromId: from.id, blockId: id, toId: from.id })).toMatchObject({ ok: false, status: 400 })
    expect(await moveBlock({ payload, user: admin, fromId: from.id, blockId: 'nope', toId: to.id })).toMatchObject({ ok: false, status: 404 })
    expect(await moveBlock({ payload, user: admin, fromId: from.id, blockId: id, toId: '000000000000000000000000' })).toMatchObject({ ok: false, status: 404 })
    expect(names(await draftOf(from.id))).toEqual(['A'])
  })
})

describe('the parts', () => {
  it('drops every row id, nested ones too', () => {
    expect(withoutIds({ id: '1', blockType: 'x', items: [{ id: '2', a: 1, sub: [{ id: '3' }] }] })).toEqual({
      blockType: 'x',
      items: [{ a: 1, sub: [{}] }],
    })
  })

  it('offers the panel in the sidebar and the endpoint on Pages', () => {
    const field = Pages.fields.find((f: any) => f.name === 'moveBlock') as any
    expect(field).toMatchObject({ type: 'ui', admin: { position: 'sidebar', components: { Field: '@/collections/Pages/MoveBlock#MoveBlock' } } })
    expect(Pages.endpoints).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/:id/move-block', method: 'post' })]))
  })
})
