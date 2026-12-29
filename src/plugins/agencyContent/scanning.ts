// @aws-sdk/client-s3 comes with @payloadcms/storage-s3 (docs/agency-api/build-notes.md).
import { GetObjectTaggingCommand, S3Client } from '@aws-sdk/client-s3'

import type { ScanStatus } from './collections/submissionFiles'

/**
 * Scanning agency files for malware (spec section 8), behind one small
 * interface so the scanner can change without touching the rest. A scanner
 * answers for one stored file; the plugin decides what that means
 * (toScanStatus): only an exact "clean" makes a file clean.
 */

export type ScanVerdict = 'clean' | 'infected' | 'failed' | 'pending'
export type ScanResult = { verdict: ScanVerdict; detail: string }

export type ScannedFile = { id: string; filename: string; prefix?: string | null; mimeType?: string | null; originalName?: string | null }

export type FileScanner = {
  name: string
  /** A stand-in for tests. The plugin refuses to start with one unless NODE_ENV is 'test'. */
  testOnly?: boolean
  /** A stand-in for trying the API on this machine (localTrial.ts). The plugin refuses it in production. */
  localOnly?: boolean
  check: (file: ScannedFile) => Promise<ScanResult>
}

/**
 * The scanner's answer as a scan status. Anything but an exact clean, infected
 * or failed (a missing answer, an unknown word, a thrown error) is pending:
 * never clean. A file pending past the time limit is failed (scanJob).
 */
export const toScanStatus = (result: unknown): { status: ScanStatus; detail: string } => {
  const r = (result ?? {}) as Partial<ScanResult>
  const detail = typeof r.detail === 'string' ? r.detail.slice(0, 300) : ''
  if (r.verdict === 'clean' || r.verdict === 'infected' || r.verdict === 'failed') return { status: r.verdict, detail }
  return { status: 'pending', detail: detail || 'No result from the scanner yet.' }
}

/** The tag GuardDuty Malware Protection for S3 puts on each scanned object, and its values (AWS GuardDuty user guide, checked 29 Dec 2026). */
export const GUARDDUTY_TAG = 'GuardDutyMalwareScanStatus'
const GUARDDUTY_VALUES: Record<string, ScanVerdict> = {
  NO_THREATS_FOUND: 'clean',
  THREATS_FOUND: 'infected',
  UNSUPPORTED: 'failed',
  ACCESS_DENIED: 'failed',
  FAILED: 'failed',
}

/** The one S3 call the scanner makes, so tests can stand in for S3 without the network. */
export type TaggingClient = { send: (command: unknown) => Promise<{ TagSet?: { Key?: string; Value?: string }[] }> }

/**
 * GuardDuty Malware Protection for S3, protecting the private bucket with
 * object tagging switched on. GuardDuty scans each new object and tags it
 * with GUARDDUTY_TAG. This reads the tag: no tag yet is pending; the five
 * documented values map to clean, infected or failed; any other value is
 * failed. Needs s3:GetObjectTagging on the bucket.
 */
export const guardDutyScanner = (options: { bucket: string; client: TaggingClient; command: (input: { Bucket: string; Key: string }) => unknown }): FileScanner => ({
  name: 'GuardDuty Malware Protection for S3',
  check: async (file) => {
    const Key = file.prefix ? `${file.prefix.replace(/\/+$/, '')}/${file.filename}` : file.filename
    const out = await options.client.send(options.command({ Bucket: options.bucket, Key }))
    const tag = out.TagSet?.find((t) => t.Key === GUARDDUTY_TAG)
    if (!tag?.Value) return { verdict: 'pending', detail: 'GuardDuty has not tagged the file yet.' }
    const verdict = GUARDDUTY_VALUES[tag.Value]
    if (!verdict) return { verdict: 'failed', detail: `GuardDuty gave an unknown result: ${tag.Value}.` }
    return { verdict, detail: `GuardDuty: ${tag.Value}.` }
  },
})

/** The GuardDuty scanner with a real S3 client, for the private bucket. */
export const guardDutyForBucket = (s3: { bucket: string; region: string; accessKeyId: string; secretAccessKey: string }): FileScanner => {
  const client = new S3Client({ region: s3.region, credentials: { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey } })
  return guardDutyScanner({ bucket: s3.bucket, client: client as unknown as TaggingClient, command: (input) => new GetObjectTaggingCommand(input) })
}
