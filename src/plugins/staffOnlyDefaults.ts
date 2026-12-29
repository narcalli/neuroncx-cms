import type { Plugin } from 'payload'

import { authenticated } from '@/access/authenticated'

/**
 * PAYLOAD INTERNALS (payload 3.84.1). Two rules no collection here set, which
 * Payload leaves open to anyone signed in, from any auth collection:
 * - readVersions: with none, auth/executeAccess.js lets anyone signed in read
 *   versions, drafts included, through REST and GraphQL.
 * - unlock: collections/config/defaults.js sets Boolean(user) on every
 *   collection; it matters on auth collections, where it clears a sign-in lock.
 * Where a collection (or a global with versions) has no rule of its own, this
 * sets staff only (src/access/staff.ts). Listed last, so it also covers
 * collections other plugins add.
 */
export const staffOnlyDefaultsPlugin: Plugin = (config) => ({
  ...config,
  collections: config.collections?.map((c) => ({
    ...c,
    access: {
      ...c.access,
      ...(c.versions && !c.access?.readVersions ? { readVersions: authenticated } : {}),
      ...(!c.access?.unlock ? { unlock: authenticated } : {}),
    },
  })),
  globals: config.globals?.map((g) =>
    g.versions && !g.access?.readVersions ? { ...g, access: { ...g.access, readVersions: authenticated } } : g,
  ),
})
