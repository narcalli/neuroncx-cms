import { ValidationError, type CollectionBeforeChangeHook, type CollectionBeforeOperationHook, type CollectionConfig, type FieldAccess } from 'payload'

import { isServerWrite } from '../context'
import { shownError } from '../errors'
import { AGENCIES, SUBMISSION_FILES } from '../slugs'
import type { AgencyContentOptions } from '../types'

export const SCAN_STATUSES = ['pending', 'clean', 'infected', 'failed'] as const
export type ScanStatus = (typeof SCAN_STATUSES)[number]

/** The image types an agency may send (spec section 5.2): no SVG, GIF or video. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif'] as const

export const CONSENT_MESSAGE = 'An image that shows people needs consent confirmed.'
export const NO_REPLACE_MESSAGE = 'An external file cannot be replaced once uploaded. Ask the contributor to send a new one.'
export const INFECTED_FINAL_MESSAGE = 'An infected file stays infected: its result cannot be changed by hand.'
export const SCANNER_ON_MESSAGE = 'A scanner is set up on this site, so scan results are not changed by hand.'

/**
 * beforeOperation: the stored file is never replaced (a new file on an update,
 * through REST, GraphQL or the Local API). The bytes that were scanned are
 * the bytes that get copied.
 */
const noReplacement: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if (operation === 'update' && (req.file || (args as { file?: unknown }).file)) throw shownError(NO_REPLACE_MESSAGE, 400)
  return args
}

/**
 * beforeChange: scan results changed by hand (spec section 8). Once a scanner
 * is set up, never. Infected never changes. Clean needs a reason. Every hand
 * change records who and when; those two are the server's to write. The
 * scanner's own writes, and the plugin's, are not hand changes.
 */
export const guardScanStatus =
  (options: AgencyContentOptions): CollectionBeforeChangeHook =>
  async ({ data, originalDoc, operation, req }) => {
    if (operation !== 'update' || isServerWrite(req.context)) return data
    const from = String(originalDoc?.scanStatus ?? 'pending')
    const to = String(data.scanStatus ?? from)
    if (to === from) {
      delete data.manualScanReason
      return data
    }
    if (options.scanner) throw shownError(SCANNER_ON_MESSAGE, 403)
    if (from === 'infected') throw shownError(INFECTED_FINAL_MESSAGE, 403)
    const reason = String(data.manualScanReason ?? '').trim()
    if (to === 'clean' && !reason)
      throw new ValidationError({ collection: SUBMISSION_FILES, errors: [{ path: 'manualScanReason', message: 'Give a reason for marking this file clean by hand.' }] })
    data.manualScanReason = reason || null
    data.manualScanBy = req.user?.id ?? null
    data.manualScanAt = new Date().toISOString()
    data.scanDetail = `Set by hand to ${to}.`
    return data
  }

/**
 * Agencies' images (spec section 5.2), kept apart from media, which anyone
 * can read the moment a file is saved. Staff read them, files included
 * (Payload's file route checks read access); agencies never do, through any
 * generated route. Nothing is created, changed or deleted through generated
 * routes: POST /files saves them on the server for the signed-in agency,
 * and the clean-up job deletes them. The one exception is the scan result,
 * which only an admin in person may set by hand (until scanning is live,
 * that is how a file becomes clean). What the agency sent cannot be edited.
 */
export const submissionFilesCollection = (options: AgencyContentOptions, usersSlug = 'users'): CollectionConfig => {
  const { isStaff, isAdmin, storage } = options
  const fixed: FieldAccess = () => false
  const local = storage && 'localDir' in storage ? storage.localDir : undefined
  return {
    slug: SUBMISSION_FILES,
    labels: { singular: 'External file', plural: 'External files' },
    admin: {
      useAsTitle: 'filename',
      group: 'External contributor',
      defaultColumns: ['filename', 'agency', 'scanStatus', 'createdAt'],
      description: 'Images sent by external contributors. Private: never shown on the site. Copied into Media when an article is accepted.',
    },
    access: {
      create: () => false,
      read: ({ req }) => isStaff(req),
      update: ({ req }) => isAdmin(req),
      delete: () => false,
    },
    hooks: { beforeOperation: [noReplacement], beforeChange: [guardScanStatus(options)] },
    upload: {
      mimeTypes: [...IMAGE_TYPES],
      // Tests keep files on disk (the plugin allows localDir only under NODE_ENV=test). Otherwise the
      // private bucket's adapter stores them; with no bucket set, nothing is stored at all.
      ...(local ? { staticDir: local } : { disableLocalStorage: true }),
      crop: false,
      focalPoint: false,
    },
    fields: [
      { name: 'agency', label: 'Contributor', type: 'relationship', relationTo: AGENCIES as never, required: true, index: true, access: { update: fixed } },
      { name: 'originalName', type: 'text', access: { update: fixed }, admin: { readOnly: true, description: 'The name the contributor gave the file. Stored under a new name, so names never clash between contributors.' } },
      { name: 'alt', type: 'text', required: true, maxLength: 300, access: { update: fixed } },
      { name: 'credit', type: 'text', maxLength: 200, access: { update: fixed } },
      { name: 'licence', type: 'text', required: true, maxLength: 300, access: { update: fixed } },
      { name: 'showsPeople', type: 'checkbox', defaultValue: false, access: { update: fixed } },
      {
        name: 'consentConfirmed',
        type: 'checkbox',
        defaultValue: false,
        access: { update: fixed },
        validate: (value: unknown, { siblingData }: { siblingData: Record<string, unknown> }) =>
          siblingData?.showsPeople === true && value !== true ? CONSENT_MESSAGE : true,
      },
      {
        name: 'scanStatus',
        type: 'select',
        required: true,
        defaultValue: 'pending',
        options: SCAN_STATUSES.map((value) => ({ label: value[0].toUpperCase() + value.slice(1), value })),
        index: true,
        access: { update: ({ req }) => isAdmin(req) },
        admin: { description: 'Only clean files are copied into Media. Set by the scanner. Until a scanner is set up an admin can set it by hand, with a reason for clean; infected is final.' },
      },
      {
        name: 'manualScanReason',
        type: 'textarea',
        label: 'Reason (hand change)',
        access: { update: ({ req }) => isAdmin(req) },
        admin: { description: 'Needed to mark the file clean by hand.' },
      },
      { name: 'manualScanBy', type: 'relationship', relationTo: usersSlug as never, access: { update: fixed }, admin: { readOnly: true } },
      { name: 'manualScanAt', type: 'date', access: { update: fixed }, admin: { readOnly: true } },
      { name: 'scanDetail', type: 'text', access: { update: fixed }, admin: { readOnly: true } },
      { name: 'scannedAt', type: 'date', access: { update: fixed }, admin: { readOnly: true } },
    ],
  }
}
