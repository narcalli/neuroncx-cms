import { randomUUID } from 'crypto'

import {
  createLocalReq,
  ValidationError,
  type CollectionAfterErrorHook,
  type CollectionBeforeChangeHook,
  type Payload,
  type PayloadRequest,
} from 'payload'

import { isServerWrite, serverContext } from './context'
import { shownError } from './errors'
import { convertArticle } from './markdown'
import { HELD_FIELD, HIDDEN_FIELD, releaseHeldMedia } from './media'
import { SUBMISSION_FILES, SUBMISSIONS } from './slugs'
import { readStoredFile } from './storedFile'
import type { AgencyContentOptions } from './types'

type Doc = Record<string, any>

export const ADMIN_ONLY_MESSAGE = 'Only an admin signed in to the CMS can ask for changes, reject or accept an agency article.'
export const FINISH_ADMIN_ONLY_MESSAGE = 'Only an admin signed in to the CMS can finish an agency article by hand.'
export const NOT_CLEAN_MESSAGE = 'Every image must pass the scan before the article is accepted.'
export const BUSY_MESSAGE = 'This article is being accepted already, or was decided a moment ago. Reload it.'
export const CLAIM_LOST_MESSAGE = 'The claim on this article was lost: another process took it over after it expired.'

/** How long a claim holds without being renewed. The work holding it renews it at every step. */
export const CLAIM_TTL_MS = 10 * 60_000

/** The moves a person may make (spec section 7.3). The rest are the server's: resend, publish. */
const ADMIN_MOVES: Record<string, string[]> = { in_review: ['changes_requested', 'rejected', 'accepted'] }

const invalid = (path: string, message: string) => new ValidationError({ collection: SUBMISSIONS, errors: [{ path, message }] })

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === 'object' ? String((v as Doc).id) : String(v))

type Model = {
  findOneAndUpdate: (...a: unknown[]) => Promise<unknown>
  updateOne: (...a: unknown[]) => Promise<{ matchedCount?: number }>
}

export const submissionsModel = (payload: Payload): Model => {
  const model = (payload.db as unknown as { collections?: Record<string, Model> }).collections?.[SUBMISSIONS]
  if (!model?.findOneAndUpdate) throw new Error('agencyContentPlugin: accepting needs the MongoDB adapter, for an atomic claim.')
  return model
}

/** The MongoDB session of the save's transaction, if it runs in one (db-mongodb 3.84.1, utilities/getSession.js). */
export const sessionOf = async (payload: Payload, req: PayloadRequest | undefined) => {
  const id = req?.transactionID instanceof Promise ? await req.transactionID : req?.transactionID
  return id ? (payload.db as unknown as { sessions?: Record<string, unknown> }).sessions?.[String(id)] : undefined
}

const isWriteConflict = (err: unknown) =>
  (err as { code?: number }).code === 112 || Boolean((err as { errorLabels?: string[] }).errorLabels?.includes('TransientTransactionError'))

/**
 * Claims the article for accepting, at once and only once: the record must
 * still be at this status, and hold no claim, or only one that has expired
 * (its holder died: nothing renewed it for CLAIM_TTL_MS). One atomic update in
 * MongoDB (Payload's own update finds, then writes, so two at once would both
 * get through), inside the save's transaction when there is one: a second
 * claim at once then meets a write conflict. Returns the claim, or null.
 */
const claim = async (payload: Payload, req: PayloadRequest | undefined, id: string, from: string): Promise<string | null> => {
  const token = randomUUID()
  const now = new Date()
  const session = await sessionOf(payload, req)
  try {
    const won = await submissionsModel(payload).findOneAndUpdate(
      { _id: id, status: from, $or: [{ acceptLock: null }, { acceptLock: { $exists: false } }, { acceptLockUntil: { $lt: now } }] },
      { $set: { acceptLock: token, acceptLockUntil: new Date(now.getTime() + CLAIM_TTL_MS) } },
      { new: true, ...(session ? { session } : {}) },
    )
    return won ? token : null
  } catch (err) {
    if (isWriteConflict(err)) return null
    throw err
  }
}

/**
 * Renews a claim, so it never expires while the work holding it goes on.
 * Throws when the claim is no longer this one (it expired and was taken):
 * the work stops rather than run alongside the new holder.
 */
export const keepClaim = async (payload: Payload, id: string, token: string, req?: PayloadRequest) => {
  const session = await sessionOf(payload, req)
  const res = await submissionsModel(payload).updateOne(
    { _id: id, acceptLock: token },
    { $set: { acceptLockUntil: new Date(Date.now() + CLAIM_TTL_MS) } },
    session ? { session } : {},
  )
  if (!res.matchedCount) throw new Error(CLAIM_LOST_MESSAGE)
}

const release = async (payload: Payload, req: PayloadRequest | undefined, id: string, token: string) => {
  const session = await sessionOf(payload, req)
  await submissionsModel(payload)
    .updateOne({ _id: id, acceptLock: token }, { $set: { acceptLock: null, acceptLockUntil: null } }, session ? { session } : {})
    .catch(() => undefined)
}

export type AcceptResult = { postId: string; mediaIds: string[]; reused: boolean }

/** The post already made for this article, if any (at most one: the unique index, ensureOnePostIndex). */
export const existingPost = async (payload: Payload, options: AgencyContentOptions, submissionId: string): Promise<string | null> => {
  const found = await payload.find({
    collection: options.target.collection as never,
    where: { [SOURCE_FIELD]: { equals: submissionId } },
    draft: true,
    depth: 0,
    limit: 1,
    overrideAccess: true,
    select: { id: true } as never,
  })
  return found.docs[0] ? String((found.docs[0] as Doc).id) : null
}

/**
 * The accept steps (spec section 7.3, On accept), for the admin path and the
 * automatic job alike: every file clean; each image copied into media with
 * its alt text and credit; the Markdown converted and a draft created in the
 * target collection, linked back to the article. All as the given user with
 * their access (user null and overrideAccess for the job). If the article
 * already has a post (an earlier run made it, then failed to record it),
 * that post is used and nothing is copied again; the database refuses a
 * second one anyway. Each write is its own, committed as it goes, so if a
 * later step fails the copies made so far are deleted here (files
 * included), not left in storage. keep renews the claim before each step.
 */
export const acceptSteps = async (
  payload: Payload,
  options: AgencyContentOptions,
  submission: Doc,
  actor: { user: PayloadRequest['user'] | null; overrideAccess: boolean },
  keep: () => Promise<void> = async () => undefined,
): Promise<AcceptResult> => {
  const submissionId = String(submission.id)
  const already = await existingPost(payload, options, submissionId)
  if (already) return { postId: already, mediaIds: [], reused: true }

  const heroId = idOf(submission.heroImage)
  const imageIds = ((submission.images ?? []) as unknown[]).map(idOf).filter((v): v is string => Boolean(v))
  const fileIds = [...new Set([heroId, ...imageIds].filter((v): v is string => Boolean(v)))]
  const files = fileIds.length
    ? ((await payload.find({ collection: SUBMISSION_FILES as never, where: { id: { in: fileIds } }, depth: 0, pagination: false, overrideAccess: true })).docs as Doc[])
    : []
  const agencyId = idOf(submission.agency)
  const notClean = fileIds.filter((id) => {
    const f = files.find((d) => String(d.id) === id)
    return !f || f.scanStatus !== 'clean' || idOf(f.agency) !== agencyId
  })
  if (notClean.length) throw invalid('status', `${NOT_CLEAN_MESSAGE} Not clean yet: ${notClean.length} of ${fileIds.length}.`)

  const markdown = String(submission.bodyMarkdown ?? '')
  const placement = { listed: imageIds, block: options.target.imageBlock }
  const checked = await convertArticle(payload, options.target, markdown, placement)
  if (checked.problems.length) throw invalid('bodyMarkdown', checked.problems.map((p) => p.message).join(' '))

  const req = await createLocalReq({ user: (actor.user ?? undefined) as never, context: serverContext() }, payload)
  const as = { req, overrideAccess: actor.overrideAccess, depth: 0 } as const
  const copied = new Map<string, string>()
  try {
    for (const id of fileIds) {
      await keep()
      const file = files.find((d) => String(d.id) === id)!
      const data = await readStoredFile(payload, SUBMISSION_FILES, file)
      const media = (await payload.create({
        ...as,
        collection: options.media.collection as never,
        data: {
          ...options.media.toData({
            id,
            alt: String(file.alt ?? ''),
            credit: file.credit ?? null,
            licence: String(file.licence ?? ''),
            showsPeople: file.showsPeople === true,
            consentConfirmed: file.consentConfirmed === true,
          }),
          // Hidden from visitors until the post is published (media.ts).
          [HELD_FIELD]: submissionId,
          [HIDDEN_FIELD]: true,
        } as never,
        file: { data, mimetype: String(file.mimeType), name: String(file.filename), size: data.byteLength },
      })) as Doc
      copied.set(id, String(media.id))
    }
    // Again, now each placed image's block points at its copy in media.
    const { state } = await convertArticle(payload, options.target, markdown, { ...placement, mediaFor: (fileId) => copied.get(fileId)! })
    const article = {
      submissionId,
      title: String(submission.title),
      content: state as unknown as Record<string, unknown>,
      heroImage: heroId ? copied.get(heroId)! : null,
      images: imageIds.map((id) => copied.get(id)!),
      topic: idOf(submission.topic),
      metaTitle: submission.metaTitle ?? null,
      metaDescription: submission.metaDescription ?? null,
    }
    await keep()
    let post: Doc
    try {
      post = (await payload.create({
        ...as,
        collection: options.target.collection as never,
        draft: true,
        data: { ...(await options.toTargetData(article, payload)), _status: 'draft', [SOURCE_FIELD]: submissionId } as never,
      })) as Doc
    } catch (err) {
      // Refused by the unique index: another run made the post first. Use it; drop these copies.
      const other = await existingPost(payload, options, submissionId)
      if (!other) throw err
      await removeMedia(payload, options, [...copied.values()])
      return { postId: other, mediaIds: [], reused: true }
    }
    return { postId: String(post.id), mediaIds: [...copied.values()], reused: false }
  } catch (err) {
    await removeMedia(payload, options, [...copied.values()])
    throw err
  }
}

export const removeMedia = async (payload: Payload, options: AgencyContentOptions, ids: string[]) => {
  for (const id of ids) {
    await payload.delete({ collection: options.media.collection as never, id, overrideAccess: true }).catch((err: unknown) => {
      payload.logger.error({ err }, `Agency content: could not remove copied media ${id}`)
    })
  }
}

/** On the target collection: which agency article a draft came from. Set by the accept steps only. */
export const SOURCE_FIELD = 'agencySubmission'

/**
 * One post per agency article, enforced by MongoDB: a unique index on the
 * target's link back, over records that have one only (a partial index; a
 * plain unique field would be sparse, and sparse still clashes on null).
 * Built on init.
 */
export const ensureOnePostIndex = async (payload: Payload, options: AgencyContentOptions) => {
  const model = (payload.db as unknown as { collections?: Record<string, { collection: { createIndex: (...a: unknown[]) => Promise<unknown> } }> }).collections?.[
    options.target.collection
  ]
  if (!model) throw new Error('agencyContentPlugin: one post per article needs the MongoDB adapter.')
  await model.collection.createIndex(
    { [SOURCE_FIELD]: 1 },
    { name: `${SOURCE_FIELD}_one_post`, unique: true, partialFilterExpression: { [SOURCE_FIELD]: { $type: 'objectId' } } },
  )
}

const ACCEPTED_KEY = 'agencyContentAccepted'
/** On a publish whose submission is set in the same save (finishByHand): syncPublished leaves it alone. */
export const SKIP_SYNC = 'agencyContentSkipSync'

const note = (existing: unknown, line: string) => [String(existing ?? '').trim(), `${new Date().toISOString()}: ${line}`].filter(Boolean).join('\n')

/** Claims, runs the accept steps with the claim renewed at each step, and keeps what was made for undoFailedAccept. */
const acceptWithClaim = async (req: PayloadRequest, options: AgencyContentOptions, doc: Doc, from: string) => {
  const id = String(doc.id)
  const token = await claim(req.payload, req, id, from)
  if (!token) throw invalid('status', BUSY_MESSAGE)
  try {
    const done = await acceptSteps(req.payload, options, doc, { user: req.user, overrideAccess: false }, () => keepClaim(req.payload, id, token, req))
    ;(req.context as Record<string, unknown>)[ACCEPTED_KEY] = { id, token, ...done }
    return done
  } catch (err) {
    await release(req.payload, req, id, token)
    throw err
  }
}

/**
 * The admin's "Finish now" on an accepted article (finishNow): the accept
 * steps the automatic job could not finish, run as the admin. A draft is
 * made if there is none; if the article arrived with manual publishing off,
 * it is published too, as the job would have, and the article marked
 * published. Refused while another process holds a live claim.
 */
const finishByHand = async (req: PayloadRequest, options: AgencyContentOptions, data: Doc, original: Doc) => {
  if (!options.isAdmin(req)) throw shownError(FINISH_ADMIN_ONLY_MESSAGE, 403)
  data.finishNow = false
  if (original.status !== 'accepted' || (data.status ?? original.status) !== 'accepted') throw invalid('finishNow', 'Only an accepted article can be finished by hand.')
  let postId = idOf(original.post)
  if (!postId) {
    postId = (await acceptWithClaim(req, options, { ...original, ...data, id: original.id }, 'accepted')).postId
    data.post = postId
    data.acceptLock = null
    data.acceptLockUntil = null
  }
  data.decidedAt = data.decidedAt ?? original.decidedAt ?? new Date().toISOString()
  data.internalNotes = note(data.internalNotes ?? original.internalNotes, `Finished by hand by ${String((req.user as { email?: string } | null)?.email ?? req.user?.id ?? 'an admin')}.`)
  if (original.manualPublishRequired === false) {
    // Published as the admin on a request of its own: the post was made outside this save's
    // transaction, which cannot see it. The article is marked published in this same save.
    const own = await createLocalReq({ user: req.user ?? undefined, context: { [SKIP_SYNC]: true } }, req.payload)
    const post = (await req.payload.update({ collection: options.target.collection as never, id: postId, data: { _status: 'published' } as never, depth: 0, req: own, user: req.user, overrideAccess: false })) as Doc
    data.status = 'published'
    data.publishedUrl = options.publishedUrl?.(post) ?? null
    await releaseHeldMedia(req.payload, options, String(original.id))
  }
  return data
}

/**
 * beforeChange on submissions: the moves people make (spec section 7.3),
 * enforced on the server whatever sent the save. Only an admin in person
 * changes the status, only along ADMIN_MOVES; asking for changes or
 * rejecting needs feedback; the server records who decided and when.
 * Accepting runs the accept steps first, once: the article is claimed
 * before anything is copied, and an article that already has a draft gets
 * no second one. If a step fails the save fails and the status stays as it
 * was. Feedback and notes can be edited without a move.
 */
export const decideSubmission =
  (options: AgencyContentOptions): CollectionBeforeChangeHook =>
  async ({ data, originalDoc, operation, req }) => {
    if (operation !== 'update' || isServerWrite(req.context)) return data
    if (data.finishNow === true) return finishByHand(req, options, data, originalDoc as Doc)
    const from = String(originalDoc?.status)
    const to = String(data.status ?? from)
    if (to === from) return data
    if (!options.isAdmin(req)) throw shownError(ADMIN_ONLY_MESSAGE, 403)
    if (!ADMIN_MOVES[from]?.includes(to)) throw invalid('status', `An article that is ${from.replace('_', ' ')} cannot be set to ${to.replace('_', ' ')} here.`)
    const feedback = String(data.feedback ?? originalDoc?.feedback ?? '').trim()
    if ((to === 'changes_requested' || to === 'rejected') && !feedback) throw invalid('feedback', 'Tell the agency what to change, or why it is rejected.')
    data.decidedBy = req.user?.id ?? null
    data.decidedAt = new Date().toISOString()
    if (to !== 'accepted') return data

    if (idOf(originalDoc?.post)) {
      data.post = idOf(originalDoc.post)
      return data
    }
    const done = await acceptWithClaim(req, options, { ...originalDoc, ...data, id: String(originalDoc!.id) }, from)
    data.post = done.postId
    data.acceptLock = null
    data.acceptLockUntil = null
    return data
  }

/**
 * afterError on submissions: when the save of an accept fails after the
 * accept steps ran (another field refused it, the database dropped it), the
 * draft and the copies they made are removed and the claim released, so
 * the article is back as it was with nothing left over. A post that was
 * reused, not made by this save, is left alone.
 */
export const undoFailedAccept =
  (options: AgencyContentOptions): CollectionAfterErrorHook =>
  async ({ req }) => {
    const done = (req.context as Record<string, unknown>)?.[ACCEPTED_KEY] as (AcceptResult & { id: string; token: string }) | undefined
    if (!done) return
    delete (req.context as Record<string, unknown>)[ACCEPTED_KEY]
    if (!done.reused) await req.payload.delete({ collection: options.target.collection as never, id: done.postId, overrideAccess: true, context: serverContext() }).catch(() => undefined)
    await removeMedia(req.payload, options, done.mediaIds)
    await release(req.payload, undefined, done.id, done.token)
  }

/** The same claim for the automatic job, which has no save of its own: on an accepted article. */
export const claimForJob = (payload: Payload, id: string) => claim(payload, undefined, id, 'accepted')
export const releaseClaim = (payload: Payload, id: string, token: string) => release(payload, undefined, id, token)
