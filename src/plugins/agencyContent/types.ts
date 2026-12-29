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
}

export const DEFAULT_LIMITS: Limits = {
  maxFileBytes: 5 * 1024 * 1024,
  maxBodyChars: 100_000,
}
