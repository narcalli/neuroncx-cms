import type { CollectionAfterChangeHook, CollectionBeforeOperationHook, CollectionConfig, Field, Payload, Where } from 'payload'

import { isAutomaticJob, isServerWrite, serverContext } from './context'
import { shownError } from './errors'
import { rehideMedia, releaseHeldMedia } from './media'
import { SKIP_SYNC, SOURCE_FIELD } from './review'
import { SUBMISSIONS } from './slugs'
import type { AgencyContentOptions } from './types'

type Doc = Record<string, any>

export const LIVE_ADMIN_ONLY_MESSAGE = 'Only an admin signed in to the CMS can publish, unpublish, change the live version of or delete an article that came from an agency.'

/** On the target collection: the agency article a draft came from. Set by the accept steps, never by hand. */
export const sourceField = (options: AgencyContentOptions): Field => ({
  name: SOURCE_FIELD,
  type: 'relationship',
  relationTo: SUBMISSIONS as never,
  // Unique, for records that have one: a partial index made on init (ensureOnePostIndex in review.ts).
  // Staff only: visitors neither see it nor filter by it (Payload refuses a where on a field they cannot read).
  access: { read: ({ req }) => options.isStaff(req), create: ({ req }) => isServerWrite(req.context), update: () => false },
  label: 'External article',
  admin: { position: 'sidebar', readOnly: true, description: 'Sent by an external contributor. Only an admin publishes it.' },
})

/** Whether any record this operation touches came from an agency. For a restore, args.id is the version's id. */
const touchesAgencyArticle = async (payload: Payload, collection: string, operation: string, args: Doc): Promise<boolean> => {
  let where: Where = args.id != null ? { id: { equals: args.id } } : (args.where ?? {})
  if (operation === 'restoreVersion') {
    const version = await payload.db.findVersions({ collection: collection as never, where: { id: { equals: args.id } }, limit: 1, pagination: false })
    const parent = (version.docs[0] as Doc | undefined)?.parent
    if (!parent) return false
    where = { id: { equals: typeof parent === 'object' ? parent.id : parent } }
  }
  const { totalDocs } = await payload.count({ collection: collection as never, where: { and: [where, { [SOURCE_FIELD]: { exists: true } }] }, overrideAccess: true })
  return totalDocs > 0
}

const isTrue = (v: unknown) => v === true || v === 'true'

/**
 * Whether the operation writes the live version: a delete; a restore without
 * draft; or an update that is not a draft save. Payload 3.84.1 saves a draft
 * only when draft is set and the status sent is not published
 * (collections/operations/utilities/update.js), so draft with published
 * publishes, through REST, bulk updates, autosave and GraphQL alike.
 */
export const writesLiveVersion = (operation: string, args: Doc): boolean => {
  if (operation === 'delete') return true
  if (operation === 'restoreVersion') return !isTrue(args.draft)
  if (operation !== 'update') return false
  const savesDraft = isTrue(args.draft) && args.data?._status !== 'published'
  return !savesDraft
}

/**
 * beforeOperation on the target collection (spec section 7.3): apart from
 * the automatic job, only an admin in person may write the live version of
 * an article that came from an agency: publish it, unpublish it, save over
 * it, restore a version to it or delete it. Real draft saves stay open to
 * editors, so the article is edited as usual.
 */
export const guardAgencyArticles =
  (options: AgencyContentOptions): CollectionBeforeOperationHook =>
  async ({ args, collection, operation, req }) => {
    const a = args as Doc
    if (!writesLiveVersion(operation, a)) return args
    // The plugin's own writes (undoing a failed accept) and the automatic job have checked their own rules.
    if (options.isAdmin(req) || isAutomaticJob(req.context) || isServerWrite(req.context)) return args
    if (await touchesAgencyArticle(req.payload, collection.slug, operation, a)) throw shownError(LIVE_ADMIN_ONLY_MESSAGE, 403)
    return args
  }

/**
 * afterChange on the target collection: when an agency article's draft is
 * published, its submission moves from accepted to published and records
 * the address (spec section 7.3, the last move), and its images are shown.
 * When the live post is unpublished (the record itself goes back to draft;
 * a draft save leaves the record as it was, payload 3.84.1
 * collections/operations/utilities/update.js), the submission goes back to
 * accepted with no address, and its images are hidden again unless other
 * published content uses them. Server writes: the agency sees the status
 * and address through GET /submissions.
 */
export const syncPublished =
  (options: AgencyContentOptions): CollectionAfterChangeHook =>
  async ({ collection, doc, req }) => {
    const sourceId = doc?.[SOURCE_FIELD] && typeof doc[SOURCE_FIELD] === 'object' ? doc[SOURCE_FIELD].id : doc?.[SOURCE_FIELD]
    if (!sourceId || req.context?.[SKIP_SYNC]) return doc
    const submission = (await req.payload
      .findByID({ collection: SUBMISSIONS as never, id: String(sourceId), depth: 0, overrideAccess: true, req, disableErrors: true })
      .catch(() => null)) as Doc | null
    if (!submission) return doc
    if (doc._status !== 'published') {
      if (submission.status !== 'published') return doc
      const record = (await req.payload.db.findOne({ collection: collection.slug, where: { id: { equals: doc.id } }, req })) as Doc | null
      if (record?._status === 'published') return doc // a draft saved over the live post
      await req.payload.update({
        collection: SUBMISSIONS as never,
        id: String(sourceId),
        data: { status: 'accepted', publishedUrl: null } as never,
        depth: 0,
        overrideAccess: true,
        req,
        context: serverContext(),
      })
      await rehideMedia(req.payload, options, String(sourceId), { collection: collection.slug, id: String(doc.id) })
      return doc
    }
    if (submission.status !== 'accepted') return doc
    await req.payload.update({
      collection: SUBMISSIONS as never,
      id: String(sourceId),
      data: { status: 'published', publishedUrl: options.publishedUrl?.(doc) ?? null } as never,
      depth: 0,
      overrideAccess: true,
      req,
      context: serverContext(),
    })
    await releaseHeldMedia(req.payload, options, String(sourceId))
    return doc
  }

/** The target collection with the source field and both hooks. */
export const withAgencyTarget = (collection: CollectionConfig, options: AgencyContentOptions): CollectionConfig => ({
  ...collection,
  fields: [...collection.fields, sourceField(options)],
  hooks: {
    ...collection.hooks,
    beforeOperation: [...(collection.hooks?.beforeOperation ?? []), guardAgencyArticles(options)],
    afterChange: [...(collection.hooks?.afterChange ?? []), syncPublished(options)],
  },
})
