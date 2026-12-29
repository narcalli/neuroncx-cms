import { createHash, timingSafeEqual } from 'crypto'

import type { PayloadRequest } from 'payload'

import { hasRole } from './roles'
import { isApiKeyRequest } from './apiKeyRequest'
import { isStaff } from './staff'

const digest = (value: string) => createHash('sha256').update(value).digest()

/**
 * Whether the Authorization header is "Bearer <CRON_SECRET>". With
 * CRON_SECRET unset or empty, nothing matches, "Bearer " and "Bearer
 * undefined" included. Both sides are hashed first, so the comparison takes
 * the same time whatever the lengths.
 */
export const cronSecretMatches = (authorization: string | null | undefined): boolean => {
  const secret = process.env.CRON_SECRET
  if (!secret || !authorization) return false
  return timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))
}

/**
 * Payload's jobs access (config.jobs.access). Running jobs (GET
 * /api/payload-jobs/run and /handle-schedules): an admin signed in as
 * themselves, or the scheduler with CRON_SECRET (docs/cms/ncx-sync.md).
 * Queueing and cancelling through the Local API with access checked: staff
 * only. Payload's own defaults let anyone signed in do all three. Hooks and
 * the scheduled publish queue with access overridden, so they are unaffected.
 */
export const jobsAccess = {
  run: ({ req }: { req: PayloadRequest }): boolean =>
    (hasRole(req.user, 'admin') && !isApiKeyRequest(req)) || cronSecretMatches(req.headers.get('authorization')),
  queue: ({ req }: { req: PayloadRequest }): boolean => isStaff(req),
  cancel: ({ req }: { req: PayloadRequest }): boolean => isStaff(req),
}
