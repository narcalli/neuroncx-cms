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
import { escapeHtml, sendSesEmail } from '@/email/ses'

import type { Payload } from 'payload'

import { isLocalDatabase, localNameScanner } from './localTrial'
import { guardDutyForBucket } from './scanning'
import type { AgencyContentOptions, FileStorage } from './types'

const slugify = (title: string) =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'article'

/** The title's slug, or with the article's id on the end when a post has it already (posts.slug is unique). */
const freeSlug = async (payload: Payload, title: string, submissionId: string) => {
  const base = slugify(title)
  const { totalDocs } = await payload.count({ collection: 'posts', where: { slug: { equals: base } }, overrideAccess: true })
  return totalDocs ? `${base}-${submissionId.slice(-6)}` : base
}

/** One paragraph of plain text, as Lexical stores it. */
const paragraph = (text: string) => ({
  root: {
    type: 'root',
    format: '',
    indent: 0,
    version: 1,
    direction: 'ltr',
    children: [{ type: 'paragraph', format: '', indent: 0, version: 1, direction: 'ltr', textFormat: 0, children: [{ type: 'text', text, format: 0, detail: 0, mode: 'normal', style: '', version: 1 }] }],
  },
})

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

/**
 * GuardDuty Malware Protection for S3 on the private bucket, once it is set
 * up there with object tagging on (build notes, Setup): AGENCY_SCAN_PROVIDER
 * set to guardduty. Until then no scanner, and an admin marks files clean.
 */
const scannerFor = (storage: FileStorage) =>
  process.env.AGENCY_SCAN_PROVIDER === 'guardduty' && storage && 's3' in storage ? guardDutyForBucket(storage.s3) : undefined

/** Where agency files go while trying the API on this machine (LOCAL_AGENCY_TRIAL). */
export const LOCAL_TRIAL_DIR = path.join(os.tmpdir(), 'ncx-agency-local-trial')

export type LocalTrial = 'images' | 'both-off'

/**
 * Trying the agency API on this machine, with images and, if wanted, both
 * review settings off, without a bucket or a scanner. Turned on from the
 * shell, never from a .env file:
 *
 *   LOCAL_AGENCY_TRIAL=images     agency images on local disk; the site's settings (both on);
 *                                 an admin marks files clean by hand
 *   LOCAL_AGENCY_TRIAL=both-off   the same, plus requireApproval and requireManualPublish off
 *                                 and a stand-in scanner that goes by the file name
 *
 * Only outside production and only with a database on this machine: with
 * NODE_ENV production or any other database it refuses to start. The name
 * is not on the amplify.yml allowlist, so it never reaches the live CMS.
 */
export const localTrial = (env: NodeJS.ProcessEnv = process.env): LocalTrial | null => {
  const asked = env.LOCAL_AGENCY_TRIAL?.trim()
  if (!asked) return null
  if (asked !== 'images' && asked !== 'both-off') throw new Error('LOCAL_AGENCY_TRIAL must be "images" or "both-off".')
  if (env.NODE_ENV === 'production') throw new Error('LOCAL_AGENCY_TRIAL is for trying the API on this machine. It cannot be used in production.')
  if (!isLocalDatabase(env.DATABASE_URL)) throw new Error('LOCAL_AGENCY_TRIAL needs a database on this machine (mongodb://127.0.0.1 or localhost). DATABASE_URL points somewhere else.')
  return asked
}

const trialOptions = (trial: LocalTrial | null): Partial<AgencyContentOptions> =>
  !trial
    ? {}
    : {
        storage: { localDir: LOCAL_TRIAL_DIR },
        ...(trial === 'both-off' ? { requireApproval: false, requireManualPublish: false, scanner: localNameScanner() } : { scanner: undefined }),
      }

export const neuroncxAgencyOptions = (): AgencyContentOptions => ({
  isStaff,
  // The same rule as src/access/adminInPerson.ts, as a plain boolean.
  isAdmin: (req) => hasRole(req.user, 'admin') && !isApiKeyRequest(req),
  topics: { collection: 'categories', slugField: 'slug', nameField: 'title' },
  storage: fileStorage(),
  scanner: scannerFor(fileStorage()),
  // To every admin, through SES as the review emails are (src/email/ses.ts).
  notifyAdmins: async (payload, { subject, text }) => {
    const admins = await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, depth: 0, pagination: false, overrideAccess: true, select: { email: true } })
    const to = admins.docs.map((u) => String(u.email ?? '')).filter(Boolean)
    const sent = await sendSesEmail({ to, subject, text, html: `<p>${escapeHtml(text)}</p>` })
    if (!sent.sent) payload.logger.warn(`Agency content: the admins were not emailed (${sent.reason}).`)
  },
  // A placed image becomes the posts editor's Media block (src/blocks/MediaBlock).
  target: { collection: 'posts', contentField: 'content', imageBlock: { blockType: 'mediaBlock', field: 'media' } },
  toTargetData: async (article, payload) => ({
    title: article.title,
    slug: await freeSlug(payload, article.title, article.submissionId),
    content: article.content,
    heroImage: article.heroImage,
    categories: article.topic ? [article.topic] : [],
    meta: {
      title: article.metaTitle ?? undefined,
      description: article.metaDescription ?? undefined,
      image: article.heroImage ?? undefined,
    },
  }),
  // Media has alt and a rich text caption. The credit goes in the caption; the licence stays on the agency file.
  media: {
    collection: 'media',
    toData: (file) => ({ alt: file.alt, ...(file.credit ? { caption: paragraph(`Credit: ${file.credit}`) } : {}) }),
  },
  // The public website address from config (as for preview and revalidation), and the website's article
  // route (neuroncx-website src/app/(frontend)/posts/[slug]). The plugin refuses a private address in production.
  publishedUrl: (doc) => {
    const site = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '')
    return site && typeof doc.slug === 'string' ? `${site}/posts/${doc.slug}` : null
  },
  // Only when LOCAL_AGENCY_TRIAL is set, on this machine (see localTrial).
  ...trialOptions(localTrial()),
})
