import type { Payload, PayloadRequest } from 'payload'

import type { FileScanner } from './scanning'

/** Who may do what, decided by the site that installs the plugin. */
export type RequestRule = (req: PayloadRequest) => boolean

export type S3FileStorage = {
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
}

/**
 * Where agency files are kept. A private S3 bucket of their own, never the
 * public media bucket. localDir is for tests and local development only:
 * the plugin refuses it in production. undefined: uploads are not set up yet, POST
 * /files answers 503 and the rest of the CMS runs as usual.
 */
export type FileStorage = { s3: S3FileStorage } | { localDir: string } | undefined

export type Limits = {
  /** Bytes per uploaded image. */
  maxFileBytes: number
  /** Characters in bodyMarkdown. */
  maxBodyChars: number
  /** Bytes in a JSON request body. */
  maxJsonBytes: number
  /** Images listed on one article. */
  maxImages: number
}

export type AgencyContentOptions = {
  /** A users record: CMS staff, as a person or with a key. */
  isStaff: RequestRule
  /** An admin signed in as themselves, never a key. */
  isAdmin: RequestRule
  /** The collection agencies pick a topic from, by slug. */
  topics: { collection: string; slugField: string; nameField: string }
  storage: FileStorage
  limits?: Partial<Limits>
  /**
   * Where accepted articles go: a collection with drafts, its rich text field,
   * and the block an image placed with {{image:FILE_ID}} becomes (its slug and
   * upload field). Without imageBlock, images cannot be placed.
   */
  target: { collection: string; contentField: string; imageBlock?: { blockType: string; field: string } }
  /** The draft created on accept, in the target collection's own fields. */
  toTargetData: (article: AcceptedArticle, payload: Payload) => Promise<Record<string, unknown>> | Record<string, unknown>
  /** Where accepted images are copied, and the record each one gets there. */
  media: { collection: string; toData: (file: AgencyFile) => Record<string, unknown> }
  /** An admin accepts each article first (spec section 7.1). Default on. */
  requireApproval?: boolean
  /** An admin publishes each draft (spec section 7.1). Default on. */
  requireManualPublish?: boolean
  /** The article's address on the site, once published. */
  publishedUrl?: (doc: Record<string, unknown>) => string | null
  /** Scans agency files for malware. Without one, files stay pending until an admin marks them. */
  scanner?: FileScanner
  /** Tells the site's admins when the automatic job gives up on an article. */
  notifyAdmins?: (payload: Payload, message: { subject: string; text: string }) => Promise<void>
}

export const DEFAULT_LIMITS: Limits = {
  maxFileBytes: 5 * 1024 * 1024,
  maxBodyChars: 100_000,
  maxJsonBytes: 1_000_000,
  maxImages: 20,
}

/** The two review settings, on unless switched off. */
export const settingsOf = (o: Pick<AgencyContentOptions, 'requireApproval' | 'requireManualPublish'>) => ({
  requireApproval: o.requireApproval !== false,
  requireManualPublish: o.requireManualPublish !== false,
})

/** An agency file as the site sees it when copying it to media. */
export type AgencyFile = { id: string; alt: string; credit?: string | null; licence: string; showsPeople: boolean; consentConfirmed: boolean }

/** What toTargetData gets on accept: the article, its content converted, and the copied images' new ids in media. */
export type AcceptedArticle = {
  submissionId: string
  title: string
  content: Record<string, unknown>
  heroImage: string | null
  images: string[]
  topic: string | null
  metaTitle: string | null
  metaDescription: string | null
}
