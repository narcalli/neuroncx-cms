/**
 * This site's settings for the agency content API: the one file in the
 * plugin that knows about the NeuronCx CMS. Another site writes its own;
 * nothing else in src/plugins/agencyContent imports from outside it.
 */
import os from 'os'
import path from 'path'

import { isApiKeyRequest } from '@/access/apiKeyRequest'
import { hasRole } from '@/access/roles'
import { isStaff } from '@/access/staff'

import type { AgencyContentOptions, FileStorage } from './types'

/**
 * The private bucket for agency files: four values of its own, never the
 * media bucket's (docs/agency-api/build-notes.md, Env values needed). Under
 * tests, always a folder in the system temp directory, so a test never
 * reaches a real bucket.
 */
const fileStorage = (): FileStorage => {
  const env = process.env
  if (env.NODE_ENV === 'test') return { localDir: path.join(os.tmpdir(), 'ncx-agency-files-test') }
  const bucket = env.AGENCY_FILES_BUCKET
  const region = env.AGENCY_FILES_REGION
  const accessKeyId = env.AGENCY_FILES_ACCESS_KEY_ID
  const secretAccessKey = env.AGENCY_FILES_SECRET_ACCESS_KEY
  if (bucket && region && accessKeyId && secretAccessKey) return { s3: { bucket, region, accessKeyId, secretAccessKey } }
  return undefined
}

export const neuroncxAgencyOptions = (): AgencyContentOptions => ({
  isStaff,
  // The same rule as src/access/adminInPerson.ts, as a plain boolean.
  isAdmin: (req) => hasRole(req.user, 'admin') && !isApiKeyRequest(req),
  topics: { collection: 'categories', slugField: 'slug', nameField: 'title' },
  storage: fileStorage(),
  target: { collection: 'posts', contentField: 'content' },
  // The website's article route (neuroncx-website src/app/(frontend)/posts/[slug]).
  publishedUrl: (doc) => {
    const site = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '')
    return site && typeof doc.slug === 'string' ? `${site}/posts/${doc.slug}` : null
  },
})
