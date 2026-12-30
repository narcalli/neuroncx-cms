import type { Access, CollectionConfig, Field, Payload, PayloadRequest, Where } from 'payload'

import { isServerWrite, serverContext } from './context'
import { AGENCIES, AGENCY_USAGE, SUBMISSION_FILES, SUBMISSIONS } from './slugs'
import type { AgencyContentOptions } from './types'

/** On the media collection: the agency article an image was copied for. Kept for good. */
export const HELD_FIELD = 'agencyHeldFor'
/** On the media collection: hidden from visitors while its article's post is not live. */
export const HIDDEN_FIELD = 'agencyHidden'

const serverOnly = { create: ({ req }: { req: PayloadRequest }) => isServerWrite(req.context), update: () => false }

const fields = (): Field[] => [
  {
    name: HELD_FIELD,
    type: 'relationship',
    relationTo: SUBMISSIONS as never,
    index: true,
    access: serverOnly,
    label: 'External article',
    admin: { position: 'sidebar', readOnly: true, description: 'Copied from an external article.' },
  },
  {
    name: HIDDEN_FIELD,
    type: 'checkbox',
    index: true,
    access: serverOnly,
    admin: { position: 'sidebar', readOnly: true, description: 'Hidden from visitors while the article\'s post is not published.' },
  },
]

/**
 * The media collection with hidden images out of sight: for anyone but staff
 * (visitors, agency keys), its own read rule plus "not hidden". Payload's
 * file route checks the same rule (uploads/checkFileAccess.js), so a hidden
 * image's file address is refused too. A file served from somewhere Payload
 * does not check (a public bucket, Next's public folder) is not covered.
 */
export const withAgencyMedia = (collection: CollectionConfig, options: AgencyContentOptions): CollectionConfig => {
  const own = collection.access?.read
  const read: Access = async (args) => {
    const base = own ? await own(args) : Boolean(args.req.user)
    if (!base || options.isStaff(args.req)) return base
    const notHidden: Where = { [HIDDEN_FIELD]: { not_equals: true } }
    return base === true ? notHidden : { and: [base as Where, notHidden] }
  }
  return { ...collection, access: { ...collection.access, read }, fields: [...collection.fields, ...fields()] }
}

const setHidden = (payload: Payload, options: AgencyContentOptions, where: Where, hidden: boolean) =>
  payload.update({ collection: options.media.collection as never, where, data: { [HIDDEN_FIELD]: hidden } as never, depth: 0, overrideAccess: true, context: serverContext() })

/** The article's post is published: its images are shown. */
export const releaseHeldMedia = async (payload: Payload, options: AgencyContentOptions, submissionId: string) => {
  await setHidden(payload, options, { [HELD_FIELD]: { equals: submissionId } }, false)
}

type FieldLike = { type?: string; name?: string; relationTo?: string | string[]; fields?: FieldLike[]; tabs?: FieldLike[]; blocks?: { fields: FieldLike[] }[]; blockReferences?: (string | { fields: FieldLike[] })[] }

/**
 * Where a record can point at a media file: upload and relationship fields
 * at any depth (groups, named tabs, arrays, blocks), and in rich text the
 * upload nodes and block fields one and two levels down. MongoDB matches a
 * dotted path through arrays, so one path covers every row or block.
 */
const mediaPaths = (list: FieldLike[], media: string, blocks: Record<string, { fields: FieldLike[] }>, prefix = '', depth = 0): string[] => {
  if (depth > 8) return []
  const out: string[] = []
  for (const f of list) {
    const here = f.name ? `${prefix}${f.name}` : ''
    switch (f.type) {
      case 'upload':
      case 'relationship': {
        const rel = f.relationTo
        if (rel === media) out.push(here)
        else if (Array.isArray(rel) && rel.includes(media)) out.push(`${here}.value`)
        break
      }
      case 'group':
      case 'array':
        out.push(...mediaPaths(f.fields ?? [], media, blocks, f.name ? `${here}.` : prefix, depth + 1))
        break
      case 'blocks':
        for (const b of f.blocks ?? []) out.push(...mediaPaths(b.fields, media, blocks, `${here}.`, depth + 1))
        for (const ref of f.blockReferences ?? []) {
          const b = typeof ref === 'string' ? blocks[ref] : ref
          if (b) out.push(...mediaPaths(b.fields, media, blocks, `${here}.`, depth + 1))
        }
        break
      case 'tabs':
        for (const tab of f.tabs ?? []) out.push(...mediaPaths(tab.fields ?? [], media, blocks, tab.name ? `${prefix}${tab.name}.` : prefix, depth + 1))
        break
      case 'row':
      case 'collapsible':
        out.push(...mediaPaths(f.fields ?? [], media, blocks, prefix, depth + 1))
        break
      case 'richText':
        for (const level of ['root.children', 'root.children.children'])
          out.push(`${here}.${level}.value`, `${here}.${level}.value.id`, `${here}.${level}.fields.${'media'}`, `${here}.${level}.fields.image`)
        break
    }
  }
  return out
}

type Model = { exists: (q: unknown) => Promise<unknown>; base?: { Types?: { ObjectId?: new (id: string) => unknown } } }

/** Collections that are never published content. */
const NOT_CONTENT = new Set([AGENCIES, AGENCY_USAGE, SUBMISSIONS, SUBMISSION_FILES])

/**
 * Whether published content other than this post uses the media file: any
 * collection's live records (with drafts, those published; without, all) and
 * every global. Read straight from MongoDB, since Payload cannot query
 * "any field".
 */
export const mediaUsedElsewhere = async (payload: Payload, options: AgencyContentOptions, mediaId: string, except: { collection: string; id: string }): Promise<boolean> => {
  const db = payload.db as unknown as { collections: Record<string, Model>; globals?: Model }
  const blocks = Object.fromEntries(((payload.config as { blocks?: { slug: string; fields: FieldLike[] }[] }).blocks ?? []).map((b) => [b.slug, b]))
  const anyModel = Object.values(db.collections)[0]
  const ObjectId = anyModel?.base?.Types?.ObjectId
  const ids: unknown[] = [mediaId, ...(ObjectId ? [new ObjectId(mediaId)] : [])]
  const matching = (paths: string[]) => paths.flatMap((p) => ids.map((v) => ({ [p]: v })))
  for (const c of payload.config.collections) {
    if (c.slug === options.media.collection || c.slug.startsWith('payload-') || NOT_CONTENT.has(c.slug)) continue
    const paths = mediaPaths(c.fields as FieldLike[], options.media.collection, blocks)
    if (!paths.length) continue
    const live = c.versions && typeof c.versions === 'object' && c.versions.drafts ? { _status: 'published' } : {}
    const notThis = c.slug === except.collection && ObjectId ? { _id: { $ne: new ObjectId(except.id) } } : {}
    if (await db.collections[c.slug]?.exists({ ...live, ...notThis, $or: matching(paths) })) return true
  }
  for (const g of payload.config.globals) {
    const paths = mediaPaths(g.fields as FieldLike[], options.media.collection, blocks)
    if (paths.length && (await db.globals?.exists({ globalType: g.slug, $or: matching(paths) }))) return true
  }
  return false
}

/**
 * The article's post is no longer live: its images are hidden again, each
 * unless other published content uses it.
 */
export const rehideMedia = async (payload: Payload, options: AgencyContentOptions, submissionId: string, post: { collection: string; id: string }) => {
  const copies = await payload.find({ collection: options.media.collection as never, where: { [HELD_FIELD]: { equals: submissionId } }, depth: 0, pagination: false, overrideAccess: true, select: { id: true } as never })
  for (const m of copies.docs as { id: string | number }[]) {
    const id = String(m.id)
    if (!(await mediaUsedElsewhere(payload, options, id, post))) await setHidden(payload, options, { id: { equals: id } }, true)
  }
}
