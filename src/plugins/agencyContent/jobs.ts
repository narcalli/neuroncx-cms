import type { Payload, PayloadRequest, TaskConfig, Where } from 'payload'

import { serverContext } from './context'
import { toScanStatus } from './scanning'
import { SUBMISSION_FILES, SUBMISSIONS } from './slugs'
import type { AgencyContentOptions } from './types'
import { pruneUsage } from './usage'

type Doc = Record<string, any>

/** The queue the plugin's jobs wait on. The scheduler runs every queue (docs/cms/ncx-sync.md). */
export const AGENCY_QUEUE = 'agency'

export const SCAN_TIMEOUT_MINUTES = 60
export const UNUSED_FILE_DAYS = 7
const SCAN_BATCH = 25
const CLEAN_BATCH = 100

/**
 * Asks the scanner about files still pending, oldest first, and records the
 * answer. Only an exact clean is clean (toScanStatus). A file still pending
 * after SCAN_TIMEOUT_MINUTES is failed: a scan that never finishes never
 * becomes clean. With no scanner set up nothing changes, and an admin marks
 * files by hand. `within` narrows the files looked at (tests keep to their own).
 */
export const scanPendingFiles = async (payload: Payload, options: AgencyContentOptions, now = new Date(), within?: Where) => {
  const scanner = options.scanner
  if (!scanner) return { checked: 0 }
  const pending = (
    await payload.find({
      collection: SUBMISSION_FILES as never,
      where: { and: [{ scanStatus: { equals: 'pending' } }, ...(within ? [within] : [])] },
      sort: 'createdAt',
      limit: SCAN_BATCH,
      depth: 0,
      overrideAccess: true,
    })
  ).docs as Doc[]
  for (const file of pending) {
    let result
    try {
      result = toScanStatus(await scanner.check({ id: String(file.id), filename: String(file.filename), prefix: file.prefix ?? null, mimeType: file.mimeType ?? null, originalName: file.originalName ?? null }))
    } catch (err) {
      result = { status: 'pending' as const, detail: `The scanner could not be asked: ${(err as Error).message}`.slice(0, 300) }
    }
    const age = now.getTime() - Date.parse(String(file.createdAt))
    if (result.status === 'pending' && age > SCAN_TIMEOUT_MINUTES * 60_000) {
      result = { status: 'failed', detail: `The scan did not finish within ${SCAN_TIMEOUT_MINUTES} minutes. ${result.detail}`.slice(0, 300) }
    }
    if (result.status === file.scanStatus && result.detail === file.scanDetail) continue
    await payload.update({
      collection: SUBMISSION_FILES as never,
      id: file.id,
      data: { scanStatus: result.status, scanDetail: result.detail, ...(result.status === 'pending' ? {} : { scannedAt: now.toISOString() }) } as never,
      depth: 0,
      overrideAccess: true,
      context: serverContext(),
    })
  }
  return { checked: pending.length }
}

/**
 * Deletes agency files older than UNUSED_FILE_DAYS that no article lists, as
 * its cover or among its images, whatever the article's status (spec
 * section 8). Deleting the record removes the stored file too. Also drops
 * old call counts. `within` narrows the files looked at (tests keep to their own).
 */
export const cleanUpFiles = async (payload: Payload, now = new Date(), within?: Where) => {
  const cutoff = new Date(now.getTime() - UNUSED_FILE_DAYS * 86_400_000).toISOString()
  // Read every page first, then delete, so deleting never shifts a page still to be read.
  const unused: string[] = []
  for (let page = 1; ; page++) {
    const old = await payload.find({
      collection: SUBMISSION_FILES as never,
      where: { and: [{ createdAt: { less_than: cutoff } }, ...(within ? [within] : [])] },
      sort: 'createdAt',
      page,
      limit: CLEAN_BATCH,
      depth: 0,
      overrideAccess: true,
      select: { id: true } as never,
    })
    const ids = (old.docs as Doc[]).map((d) => String(d.id))
    if (!ids.length) break
    const using = (
      await payload.find({
        collection: SUBMISSIONS as never,
        where: { or: [{ heroImage: { in: ids } }, { images: { in: ids } }] },
        depth: 0,
        pagination: false,
        overrideAccess: true,
        select: { heroImage: true, images: true } as never,
      })
    ).docs as Doc[]
    const used = new Set(using.flatMap((s) => [s.heroImage, ...((s.images as unknown[]) ?? [])].filter(Boolean).map((v) => String(typeof v === 'object' ? (v as Doc).id : v))))
    unused.push(...ids.filter((i) => !used.has(i)))
    if (!old.hasNextPage) break
  }
  for (const id of unused) await payload.delete({ collection: SUBMISSION_FILES as never, id, overrideAccess: true, context: serverContext() })
  await pruneUsage(payload, now)
  return { deleted: unused.length }
}

/** The two scheduled tasks. The scheduler call (every minute) queues and runs them. */
export const agencyTasks = (options: AgencyContentOptions): TaskConfig[] => [
  {
    slug: 'agencyScanFiles',
    label: 'External files: check scans',
    schedule: [{ cron: '*/2 * * * *', queue: AGENCY_QUEUE }],
    handler: async ({ req }: { req: PayloadRequest }) => ({ output: await scanPendingFiles(req.payload, options) }),
  } as unknown as TaskConfig,
  {
    slug: 'agencyCleanUp',
    label: 'External files: delete unused',
    schedule: [{ cron: '17 * * * *', queue: AGENCY_QUEUE }],
    handler: async ({ req }: { req: PayloadRequest }) => ({ output: await cleanUpFiles(req.payload) }),
  } as unknown as TaskConfig,
]
