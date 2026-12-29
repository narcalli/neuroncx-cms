import type { CollectionConfig, Payload } from 'payload'

import type { BeforeAgencyCall } from './auth'
import { AgencyApiError } from './errors'
import { AGENCY_USAGE } from './slugs'

/**
 * Calls per agency per clock hour (spec section 8), counted in MongoDB so
 * every server instance shares the count: never in memory. Written only by
 * the counter below; nobody reads it through the API.
 */
export const agencyUsageCollection = (): CollectionConfig => ({
  slug: AGENCY_USAGE,
  admin: { hidden: true },
  access: { create: () => false, read: () => false, update: () => false, delete: () => false },
  indexes: [{ fields: ['agency', 'hour'], unique: true }],
  fields: [
    { name: 'agency', type: 'text', required: true },
    { name: 'hour', type: 'text', required: true },
    { name: 'count', type: 'number', required: true, defaultValue: 0 },
  ],
})

type Model = { findOneAndUpdate: (...a: unknown[]) => Promise<{ count?: number } | null>; deleteMany: (...a: unknown[]) => Promise<unknown> }
const modelOf = (payload: Payload): Model => {
  const model = (payload.db as unknown as { collections?: Record<string, Model> }).collections?.[AGENCY_USAGE]
  if (!model?.findOneAndUpdate) throw new Error('agencyContentPlugin: the hourly limit needs the MongoDB adapter.')
  return model
}

const hourOf = (now: Date) => now.toISOString().slice(0, 13)

/** Adds one call to the agency's count for this hour, atomically, and returns the new count. */
export const countCall = async (payload: Payload, agencyId: string, now = new Date()): Promise<number> => {
  const filter = { agency: agencyId, hour: hourOf(now) }
  const update = { $inc: { count: 1 }, $set: { updatedAt: now }, $setOnInsert: { createdAt: now } }
  const run = () => modelOf(payload).findOneAndUpdate(filter, update, { upsert: true, new: true })
  let doc
  try {
    doc = await run()
  } catch (err) {
    // Two first calls in an hour at once: both upsert, the unique index keeps one, the other adds to it.
    if ((err as { code?: number }).code !== 11000) throw err
    doc = await run()
  }
  return doc?.count ?? 1
}

/**
 * Before every agency call: over hourlyLimit this hour answers 429, with
 * Retry-After (seconds to the next hour). Each response carries the limit
 * and what is left of it.
 */
export const limitCalls: BeforeAgencyCall = async (req, agency) => {
  const now = new Date()
  const count = await countCall(req.payload, agency.id, now)
  const limit = agency.hourlyLimit
  const nextHour = new Date(now)
  nextHour.setUTCMinutes(60, 0, 0)
  const headers = {
    'X-RateLimit-Limit': String(limit),
    'X-RateLimit-Remaining': String(Math.max(0, limit - count)),
    'X-RateLimit-Reset': String(Math.floor(nextHour.getTime() / 1000)),
  }
  if (count > limit) {
    throw new AgencyApiError('rate_limited', `This key has made ${limit} calls this hour, its limit. Try again after ${nextHour.toISOString()}.`, undefined, {
      ...headers,
      'Retry-After': String(Math.max(1, Math.ceil((nextHour.getTime() - now.getTime()) / 1000))),
    })
  }
  return headers
}

/** Counts older than two days are of no further use. */
export const pruneUsage = async (payload: Payload, now = new Date()) => {
  const cutoff = hourOf(new Date(now.getTime() - 2 * 86_400_000))
  await modelOf(payload).deleteMany({ hour: { $lt: cutoff } })
}
