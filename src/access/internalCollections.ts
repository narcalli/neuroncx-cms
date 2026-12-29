/**
 * PAYLOAD INTERNALS: written against payload 3.84.1. Payload adds its own
 * collections (edit locks, preferences, the migrations log, folders) as it
 * builds the config, after plugins run, with no way to set their access in
 * the config. This sets it on the built config instead, before anything
 * uses it. If an upgrade renames these slugs, the rules here stop applying;
 * tests/int/accessMatrix.int.spec.ts then fails, since it checks every
 * collection's access against its table.
 */
import type { Access, SanitizedConfig } from 'payload'

import { isApiKeyRequest } from './apiKeyRequest'
import { isStaff } from './staff'

/** Staff signed in as themselves: never a key, never another auth collection. */
const personSignedIn: Access = ({ req }) => isStaff(req) && !isApiKeyRequest(req)

/** Only within what the collection's own rule allows, and never for a key. */
const personWithin =
  (own: Access | undefined): Access =>
  async (args) => {
    if (!personSignedIn(args)) return false
    return own ? await own(args) : true
  }

const RULES: Record<string, (access: Record<string, Access | undefined>) => Record<string, Access>> = {
  // "Being edited by": the admin creates and clears these for the person editing.
  'payload-locked-documents': () => ({ create: personSignedIn, read: personSignedIn, update: personSignedIn, delete: personSignedIn }),
  // readVersions too: Payload sets anyone signed in, though folders have no versions today.
  'payload-folders': () => ({ create: personSignedIn, read: personSignedIn, update: personSignedIn, delete: personSignedIn, readVersions: personSignedIn }),
  // One's own preferences only: Payload limits reading and deleting to them, and now changing too.
  'payload-preferences': (access) => ({
    create: personSignedIn,
    read: personWithin(access.read),
    update: personWithin(access.read),
    delete: personWithin(access.delete),
  }),
  // Written by Payload's migration runner, never through the API (REST has no routes; GraphQL did).
  'payload-migrations': () => ({ create: () => false, read: () => false, update: () => false, delete: () => false }),
}

const GLOBAL_RULES: Record<string, Record<string, Access>> = {
  // When any task runs on a schedule (the agency content API's do), Payload adds this global with its
  // default access: anyone signed in could read it and rewrite when each schedule last ran. Payload
  // reads and writes it through the database adapter (queues/operations/handleSchedules), so nobody needs the API.
  'payload-jobs-stats': { read: () => false, update: () => false, readVersions: () => false },
}

export const restrictInternalCollections = async (built: Promise<SanitizedConfig>): Promise<SanitizedConfig> => {
  const config = await built
  for (const collection of config.collections) {
    const rule = RULES[collection.slug]
    if (rule) collection.access = { ...collection.access, ...rule(collection.access as Record<string, Access | undefined>) }
  }
  for (const global of config.globals) {
    const rule = GLOBAL_RULES[global.slug]
    if (rule) global.access = { ...global.access, ...rule } as typeof global.access
  }
  return config
}

