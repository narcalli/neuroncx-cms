import type { CollectionAfterChangeHook, Payload, PayloadRequest, TaskConfig } from 'payload'

import { AUTOMATIC_JOB, serverContext } from './context'
import { AGENCY_QUEUE } from './jobs'
import { acceptSteps, claimForJob, keepClaim, releaseClaim } from './review'
import { AGENCIES, SUBMISSION_FILES, SUBMISSIONS } from './slugs'
import type { AgencyContentOptions } from './types'

type Doc = Record<string, any>

export const PROCESS_TASK = 'agencyProcessSubmission'
/** Retries after an error, with growing waits; then the admins are told (spec section 7.2, step 7). */
export const PROCESS_ATTEMPTS = 5
const WAIT_FOR_SCAN_MS = 2 * 60_000

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === 'object' ? String((v as Doc).id) : String(v))

export type ProcessOutcome =
  | 'not_waiting'
  | 'agency_off'
  | 'rejected'
  | 'waiting_for_scan'
  | 'busy'
  | 'accepted'
  | 'published'

const note = (existing: unknown, line: string) => [String(existing ?? '').trim(), `${new Date().toISOString()}: ${line}`].filter(Boolean).join('\n')

/** A server write on the submission: past the status rules, which are for people. */
const saveSubmission = (payload: Payload, id: string, data: Doc) =>
  payload.update({ collection: SUBMISSIONS as never, id, data: data as never, depth: 0, overrideAccess: true, context: serverContext() })

/**
 * One article on the automatic path (spec section 7.2), safe to run any
 * number of times. Only an accepted article is worked on, and only while its
 * agency is still switched on (checked before creating and again before
 * publishing; if off, it is left for an admin with an internal note). A file
 * infected or failed rejects the article with a plain reason; files still
 * pending mean wait (the job comes back in two minutes; a scan that never
 * finishes is failed after an hour, which ends the wait). Then the accept
 * steps, under the same claim as an admin's, so the article never gets a
 * second post; and, if the article arrived with manual publishing off, the
 * post is published by this job, the one writer that may publish without an
 * admin. decidedBy stays empty; decidedAt is set.
 */
export const processSubmission = async (payload: Payload, options: AgencyContentOptions, id: string): Promise<ProcessOutcome> => {
  const load = async () => (await payload.findByID({ collection: SUBMISSIONS as never, id, depth: 0, overrideAccess: true, disableErrors: true })) as Doc | null
  let submission = await load()
  if (!submission || submission.status !== 'accepted') return 'not_waiting'

  const agencyOn = async () => {
    const agency = (await payload.findByID({ collection: AGENCIES as never, id: String(idOf(submission!.agency)), depth: 0, overrideAccess: true, disableErrors: true })) as Doc | null
    return agency?.active === true
  }
  const hold = async () => {
    await saveSubmission(payload, id, { internalNotes: note(submission!.internalNotes, 'Not processed: the agency is switched off. Switch it back on, or decide the article by hand.') })
    return 'agency_off' as const
  }
  if (!(await agencyOn())) return hold()

  if (!idOf(submission.post)) {
    const fileIds = [...new Set([idOf(submission.heroImage), ...((submission.images ?? []) as unknown[]).map(idOf)].filter((v): v is string => Boolean(v)))]
    const files = fileIds.length
      ? ((await payload.find({ collection: SUBMISSION_FILES as never, where: { id: { in: fileIds } }, depth: 0, pagination: false, overrideAccess: true })).docs as Doc[])
      : []
    const bad = fileIds.filter((fid) => {
      const f = files.find((d) => String(d.id) === fid)
      return !f || f.scanStatus === 'infected' || f.scanStatus === 'failed'
    })
    if (bad.length) {
      await saveSubmission(payload, id, {
        status: 'rejected',
        feedback: `${bad.length === 1 ? 'One image' : `${bad.length} images`} did not pass the security scan, so the article was not published. Send it again with other images under a new reference.`,
        decidedAt: new Date().toISOString(),
      })
      return 'rejected'
    }
    if (files.some((f) => f.scanStatus !== 'clean')) return 'waiting_for_scan'

    const token = await claimForJob(payload, id)
    if (!token) return 'busy'
    try {
      // Renewed at every step, so the claim does not expire while this runs. An earlier run's post is reused.
      const done = await acceptSteps(payload, options, submission, { user: null, overrideAccess: true }, () => keepClaim(payload, id, token))
      submission = (await saveSubmission(payload, id, { post: done.postId, acceptLock: null, acceptLockUntil: null, decidedAt: new Date().toISOString() })) as Doc
    } catch (err) {
      await releaseClaim(payload, id, token)
      throw err
    }
  }

  if (submission.manualPublishRequired !== false) return 'accepted'
  if (!(await agencyOn())) return hold()
  // Publishing marks the article published (target.ts, syncPublished).
  await payload.update({
    collection: options.target.collection as never,
    id: String(idOf(submission.post)),
    data: { _status: 'published' } as never,
    depth: 0,
    overrideAccess: true,
    context: { ...serverContext(), [AUTOMATIC_JOB]: true },
  })
  return 'published'
}

const queue = (payload: Payload, id: string, waitUntil?: Date) =>
  payload.jobs.queue({ task: PROCESS_TASK as never, input: { submission: id } as never, queue: AGENCY_QUEUE, ...(waitUntil ? { waitUntil } : {}) })

/**
 * afterChange on submissions: an article that has just become accepted is
 * handed to the job when there is work for it: no draft yet (approval off,
 * accepted on arrival) or a draft to publish (manual publishing off).
 */
export const queueAutomaticWork: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req }) => {
  const becameAccepted = doc.status === 'accepted' && (operation === 'create' || previousDoc?.status !== 'accepted')
  if (becameAccepted && (!idOf(doc.post) || doc.manualPublishRequired === false)) await queue(req.payload, String(doc.id))
  return doc
}

/**
 * afterChange on agencies: switched back on, the agency's accepted articles
 * that the job held (no draft yet, or manual publishing off and not yet
 * published) are queued again.
 */
export const requeueWaiting: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req }) => {
  if (operation !== 'update' || doc.active !== true || previousDoc?.active === true) return doc
  const waiting = (
    await req.payload.find({
      collection: SUBMISSIONS as never,
      where: { and: [{ agency: { equals: doc.id } }, { status: { equals: 'accepted' } }, { or: [{ post: { exists: false } }, { manualPublishRequired: { equals: false } }] }] },
      depth: 0,
      pagination: false,
      overrideAccess: true,
      req,
      select: { id: true } as never,
    })
  ).docs as Doc[]
  for (const s of waiting) await queue(req.payload, String(s.id))
  return doc
}

export const processTask = (options: AgencyContentOptions): TaskConfig =>
  ({
    slug: PROCESS_TASK,
    label: 'External articles: accept and publish automatically',
    inputSchema: [{ name: 'submission', type: 'text', required: true }],
    retries: { attempts: PROCESS_ATTEMPTS, backoff: { type: 'exponential', delay: 60_000 } },
    handler: async ({ input, req }: { input: { submission: string }; req: PayloadRequest }) => {
      const outcome = await processSubmission(req.payload, options, input.submission)
      if (outcome === 'waiting_for_scan' || outcome === 'busy') await queue(req.payload, input.submission, new Date(Date.now() + WAIT_FOR_SCAN_MS))
      return { output: { outcome } }
    },
    // On the last failed attempt only: the article stays accepted, and the admins are told.
    onFail: async ({ input, req, taskStatus }: { input?: { submission?: string }; req: PayloadRequest; taskStatus: { totalTried?: number } | null }) => {
      if ((taskStatus?.totalTried ?? 0) < PROCESS_ATTEMPTS) return
      const id = String(input?.submission ?? '')
      req.payload.logger.error(`Agency article ${id}: automatic processing failed after ${PROCESS_ATTEMPTS} retries; left as accepted.`)
      await options.notifyAdmins?.(req.payload, {
        subject: 'An external article could not be published automatically',
        text: `The external article ${id} is accepted, but the automatic job failed after ${PROCESS_ATTEMPTS} retries. Open it under External contributor > External articles and finish it by hand.`,
      })
    },
  }) as unknown as TaskConfig
