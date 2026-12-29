import type { PayloadRequest } from 'payload'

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
 * public media bucket. localDir is for tests only: the plugin refuses it
 * unless NODE_ENV is 'test'. undefined: uploads are not set up yet, POST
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
  /** Where accepted articles go: a collection with drafts, and its rich text field. */
  target: { collection: string; contentField: string }
  /** An admin accepts each article first (spec section 7.1). Default on. */
  requireApproval?: boolean
  /** An admin publishes each draft (spec section 7.1). Default on. */
  requireManualPublish?: boolean
  /** The article's address on the site, once published. */
  publishedUrl?: (doc: Record<string, unknown>) => string | null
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
