import type { CollectionAfterChangeHook, CollectionBeforeOperationHook, CollectionConfig, Field, Payload, Where } from 'payload'

import { isAutomaticJob, isServerWrite, serverContext } from './context'
import { shownError } from './errors'
import { SOURCE_FIELD } from './review'
import { SUBMISSIONS } from './slugs'
import type { AgencyContentOptions } from './types'

type Doc = Record<string, any>

export const LIVE_ADMIN_ONLY_MESSAGE = 'Only an admin signed in to the CMS can publish, unpublish, change the live version of or delete an article that came from an agency.'

/** On the target collection: the agency article a draft came from. Set by the accept steps, never by hand. */
export const sourceField = (): Field => ({
  name: SOURCE_FIELD,
  type: 'relationship',
  relationTo: SUBMISSIONS as never,
  index: true,
  access: { create: ({ req }) => isServerWrite(req.context), update: () => false },
  admin: { position: 'sidebar', readOnly: true, description: 'Sent by an agency. Only an admin publishes it.' },
})

/** Whether any record this operation touches came from an agency. */
const touchesAgencyArticle = async (payload: Payload, collection: string, args: Doc): Promise<boolean> => {
  const marked: Where = { [SOURCE_FIELD]: { exists: true } }
  const where: Where = args.id != null ? { id: { equals: args.id } } : (args.where ?? {})
  const { totalDocs } = await payload.count({ collection: collection as never, where: { and: [where, marked] }, overrideAccess: true })
  return totalDocs > 0
}

/**
 * beforeOperation on the target collection (spec section 7.3): apart from
 * the automatic job, only an admin in person may publish an article that
 * came from an agency, unpublish it, change its live version (any save that
 * is not a draft) or delete it. Draft saves stay open to editors, so the
 * article is edited as usual. Today authors can publish when the review
 * workflow is off; for these articles they cannot.
 */
export const guardAgencyArticles =
  (options: AgencyContentOptions): CollectionBeforeOperationHook =>
  async ({ args, collection, operation, req }) => {
    const a = args as Doc
    const writesLive = operation === 'delete' || (operation === 'update' && !a.draft)
    // The plugin's own writes (undoing a failed accept) and the automatic job have checked their own rules.
    if (!writesLive || options.isAdmin(req) || isAutomaticJob(req.context) || isServerWrite(req.context)) return args
    if (await touchesAgencyArticle(req.payload, collection.slug, a)) throw shownError(LIVE_ADMIN_ONLY_MESSAGE, 403)
    return args
  }

/**
 * afterChange on the target collection: when an agency article's draft is
 * published, its submission moves from accepted to published and records
 * the address (spec section 7.3, the last move). A server write: the agency
 * sees the new status and address through GET /submissions.
 */
export const syncPublished =
  (options: AgencyContentOptions): CollectionAfterChangeHook =>
  async ({ doc, req }) => {
    const sourceId = doc?.[SOURCE_FIELD] && typeof doc[SOURCE_FIELD] === 'object' ? doc[SOURCE_FIELD].id : doc?.[SOURCE_FIELD]
    if (!sourceId || doc._status !== 'published') return doc
    const submission = (await req.payload
      .findByID({ collection: SUBMISSIONS as never, id: String(sourceId), depth: 0, overrideAccess: true, req, disableErrors: true })
      .catch(() => null)) as Doc | null
    if (!submission || submission.status !== 'accepted') return doc
    await req.payload.update({
      collection: SUBMISSIONS as never,
      id: String(sourceId),
      data: { status: 'published', publishedUrl: options.publishedUrl?.(doc) ?? null } as never,
      depth: 0,
      overrideAccess: true,
      req,
      context: serverContext(),
    })
    return doc
  }

/** The target collection with the source field and both hooks. */
export const withAgencyTarget = (collection: CollectionConfig, options: AgencyContentOptions): CollectionConfig => ({
  ...collection,
  fields: [...collection.fields, sourceField()],
  hooks: {
    ...collection.hooks,
    beforeOperation: [...(collection.hooks?.beforeOperation ?? []), guardAgencyArticles(options)],
    afterChange: [...(collection.hooks?.afterChange ?? []), syncPublished(options)],
  },
})
