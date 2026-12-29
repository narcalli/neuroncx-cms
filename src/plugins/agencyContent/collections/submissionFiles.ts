import type { CollectionConfig, FieldAccess } from 'payload'

import { AGENCIES, SUBMISSION_FILES } from '../slugs'
import type { AgencyContentOptions } from '../types'

export const SCAN_STATUSES = ['pending', 'clean', 'infected', 'failed'] as const
export type ScanStatus = (typeof SCAN_STATUSES)[number]

/** The image types an agency may send (spec section 5.2): no SVG, GIF or video. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif'] as const

export const CONSENT_MESSAGE = 'An image that shows people needs consent confirmed.'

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
export const submissionFilesCollection = ({ isStaff, isAdmin, storage }: AgencyContentOptions): CollectionConfig => {
  const fixed: FieldAccess = () => false
  const local = storage && 'localDir' in storage ? storage.localDir : undefined
  return {
    slug: SUBMISSION_FILES,
    labels: { singular: 'Agency file', plural: 'Agency files' },
    admin: {
      useAsTitle: 'filename',
      group: 'Agency content',
      defaultColumns: ['filename', 'agency', 'scanStatus', 'createdAt'],
      description: 'Images sent by agencies. Private: never shown on the site. Copied into Media when an article is accepted.',
    },
    access: {
      create: () => false,
      read: ({ req }) => isStaff(req),
      update: ({ req }) => isAdmin(req),
      delete: () => false,
    },
    upload: {
      mimeTypes: [...IMAGE_TYPES],
      // Tests keep files on disk (the plugin allows localDir only under NODE_ENV=test). Otherwise the
      // private bucket's adapter stores them; with no bucket set, nothing is stored at all.
      ...(local ? { staticDir: local } : { disableLocalStorage: true }),
      crop: false,
      focalPoint: false,
    },
    fields: [
      { name: 'agency', type: 'relationship', relationTo: AGENCIES as never, required: true, index: true, access: { update: fixed } },
      { name: 'originalName', type: 'text', access: { update: fixed }, admin: { readOnly: true, description: 'The name the agency gave the file. Stored under a new name, so names never clash between agencies.' } },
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
        admin: { description: 'Only clean files are copied into Media. Set by the scanner; an admin can set it by hand.' },
      },
      { name: 'scanDetail', type: 'text', access: { update: fixed }, admin: { readOnly: true } },
      { name: 'scannedAt', type: 'date', access: { update: fixed }, admin: { readOnly: true } },
    ],
  }
}
