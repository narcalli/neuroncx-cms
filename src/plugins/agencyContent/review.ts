import { randomUUID } from 'crypto'

import { createLocalReq, ValidationError, type CollectionAfterErrorHook, type CollectionBeforeChangeHook, type Payload, type PayloadRequest } from 'payload'

import { isServerWrite, serverContext } from './context'
import { shownError } from './errors'
import { convertArticle } from './markdown'
import { SUBMISSION_FILES, SUBMISSIONS } from './slugs'
import { readStoredFile } from './storedFile'
import type { AgencyContentOptions } from './types'

type Doc = Record<string, any>

export const ADMIN_ONLY_MESSAGE = 'Only an admin signed in to the CMS can ask for changes, reject or accept an agency article.'
export const NOT_CLEAN_MESSAGE = 'Every image must pass the scan before the article is accepted.'
export const BUSY_MESSAGE = 'This article is being accepted already, or was decided a moment ago. Reload it.'

/** The moves a person may make (spec section 7.3). The rest are the server's: resend, publish. */
const ADMIN_MOVES: Record<string, string[]> = { in_review: ['changes_requested', 'rejected', 'accepted'] }

const invalid = (path: string, message: string) => new ValidationError({ collection: SUBMISSIONS, errors: [{ path, message }] })

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === 'object' ? String((v as Doc).id) : String(v))

type Model = { findOneAndUpdate: (...a: unknown[]) => Promise<unknown>; updateOne: (...a: unknown[]) => Promise<unknown> }

const modelOf = (payload: Payload): Model => {
  const model = (payload.db as unknown as { collections?: Record<string, Model> }).collections?.[SUBMISSIONS]
  if (!model?.findOneAndUpdate) throw new Error('agencyContentPlugin: accepting needs the MongoDB adapter, for an atomic claim.')
  return model
}

/** The MongoDB session of the save's transaction, if it runs in one (db-mongodb 3.84.1, utilities/getSession.js). */
const sessionOf = async (payload: Payload, req: PayloadRequest | undefined) => {
  const id = req?.transactionID instanceof Promise ? await req.transactionID : req?.transactionID
  return id ? (payload.db as unknown as { sessions?: Record<string, unknown> }).sessions?.[String(id)] : undefined
}

/**
 * Claims the article for accepting, at once and only once: the record must
 * still be at this status and unclaimed. One atomic update in MongoDB
 * (Payload's own update finds, then writes, so two at once would both get
 * through), inside the save's transaction when there is one: a second claim
 * at once then meets a write conflict, and a failed save undoes the claim.
 * Returns the claim, or null when someone else has it or it moved on.
 */
const claim = async (payload: Payload, req: PayloadRequest | undefined, id: string, from: string): Promise<string | null> => {
  const token = randomUUID()
  const session = await sessionOf(payload, req)
  try {
    const won = await modelOf(payload).findOneAndUpdate(
      { _id: id, status: from, $or: [{ acceptLock: null }, { acceptLock: { $exists: false } }] },
      { $set: { acceptLock: token } },
      { new: true, ...(session ? { session } : {}) },
    )
    return won ? token : null
  } catch (err) {
    // WriteConflict: another save holds the record in its transaction.
    if ((err as { code?: number }).code === 112 || (err as { errorLabels?: string[] }).errorLabels?.includes('TransientTransactionError')) return null
    throw err
  }
}

const release = async (payload: Payload, req: PayloadRequest | undefined, id: string, token: string) => {
  const session = await sessionOf(payload, req)
  await modelOf(payload)
    .updateOne({ _id: id, acceptLock: token }, { $set: { acceptLock: null } }, session ? { session } : {})
    .catch(() => undefined)
}

export type AcceptResult = { postId: string; mediaIds: string[] }

/**
 * The accept steps (spec section 7.3, On accept), for the admin path and the
 * automatic job alike: every file clean; each image copied into media with
 * its alt text and credit; the Markdown converted and a draft created in the
 * target collection, linked back to the article. All as the given user with
 * their access (user null and overrideAccess for the job). Each write is
 * its own, committed as it goes, so if a later step fails the copies made
 * so far are deleted here (files included), not left in storage.
 */
export const acceptSteps = async (
  payload: Payload,
  options: AgencyContentOptions,
  submission: Doc,
  actor: { user: PayloadRequest['user'] | null; overrideAccess: boolean },
): Promise<AcceptResult> => {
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

  const { state, problems } = await convertArticle(payload, options.target, String(submission.bodyMarkdown ?? ''))
  if (problems.length) throw invalid('bodyMarkdown', problems.map((p) => p.message).join(' '))

  const req = await createLocalReq({ user: (actor.user ?? undefined) as never, context: serverContext() }, payload)
  const as = { req, overrideAccess: actor.overrideAccess, depth: 0 } as const
  const copied = new Map<string, string>()
  try {
    for (const id of fileIds) {
      const file = files.find((d) => String(d.id) === id)!
      const data = await readStoredFile(payload, SUBMISSION_FILES, file)
      const media = (await payload.create({
        ...as,
        collection: options.media.collection as never,
        data: options.media.toData({
          id,
          alt: String(file.alt ?? ''),
          credit: file.credit ?? null,
          licence: String(file.licence ?? ''),
          showsPeople: file.showsPeople === true,
          consentConfirmed: file.consentConfirmed === true,
        }) as never,
        file: { data, mimetype: String(file.mimeType), name: String(file.filename), size: data.byteLength },
      })) as Doc
      copied.set(id, String(media.id))
    }
    const article = {
      submissionId: String(submission.id),
      title: String(submission.title),
      content: state as unknown as Record<string, unknown>,
      heroImage: heroId ? copied.get(heroId)! : null,
      images: imageIds.map((id) => copied.get(id)!),
      topic: idOf(submission.topic),
      metaTitle: submission.metaTitle ?? null,
      metaDescription: submission.metaDescription ?? null,
    }
    const post = (await payload.create({
      ...as,
      collection: options.target.collection as never,
      draft: true,
      data: { ...(await options.toTargetData(article, payload)), _status: 'draft', [SOURCE_FIELD]: String(submission.id) } as never,
    })) as Doc
    return { postId: String(post.id), mediaIds: [...copied.values()] }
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

const ACCEPTED_KEY = 'agencyContentAccepted'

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
    const id = String(originalDoc!.id)
    const token = await claim(req.payload, req, id, from)
    if (!token) throw invalid('status', BUSY_MESSAGE)
    try {
      const done = await acceptSteps(req.payload, options, { ...originalDoc, ...data, id }, { user: req.user, overrideAccess: false })
      data.post = done.postId
      data.acceptLock = null
      ;(req.context as Record<string, unknown>)[ACCEPTED_KEY] = { id, token, ...done }
      return data
    } catch (err) {
      await release(req.payload, req, id, token)
      throw err
    }
  }

/**
 * afterError on submissions: when the save of an accept fails after the
 * accept steps ran (another field refused it, the database dropped it), the
 * draft and the copies they made are removed and the claim released, so
 * the article is back in review with nothing left over.
 */
export const undoFailedAccept =
  (options: AgencyContentOptions): CollectionAfterErrorHook =>
  async ({ req }) => {
    const done = (req.context as Record<string, unknown>)?.[ACCEPTED_KEY] as (AcceptResult & { id: string; token: string }) | undefined
    if (!done) return
    delete (req.context as Record<string, unknown>)[ACCEPTED_KEY]
    await req.payload.delete({ collection: options.target.collection as never, id: done.postId, overrideAccess: true, context: serverContext() }).catch(() => undefined)
    await removeMedia(req.payload, options, done.mediaIds)
    await release(req.payload, undefined, done.id, done.token)
  }

/** The same claim for the automatic job, which has no save of its own: on an accepted article with no claim held. */
export const claimForJob = (payload: Payload, id: string) => claim(payload, undefined, id, 'accepted')
export const releaseClaim = (payload: Payload, id: string, token: string) => release(payload, undefined, id, token)
