import type { CollectionConfig, Field, FieldAccess } from 'payload'

import { queueAutomaticWork } from '../automatic'
import { decideSubmission, undoFailedAccept } from '../review'
import { AGENCIES, SUBMISSION_FILES, SUBMISSIONS } from '../slugs'
import { DEFAULT_LIMITS, type AgencyContentOptions } from '../types'

export const STATUSES = ['in_review', 'changes_requested', 'rejected', 'accepted', 'published'] as const
export type SubmissionStatus = (typeof STATUSES)[number]

const LABELS: Record<SubmissionStatus, string> = {
  in_review: 'In review',
  changes_requested: 'Changes requested',
  rejected: 'Rejected',
  accepted: 'Accepted',
  published: 'Published',
}

/** The fields an agency sends: kept exactly as sent (spec section 5.3); editing happens on the draft post. */
export const AGENCY_FIELDS = ['externalRef', 'contentType', 'title', 'bodyMarkdown', 'topic', 'heroImage', 'images', 'metaTitle', 'metaDescription'] as const

/**
 * Articles sent by agencies (spec section 5.3), waiting for the site. Staff
 * read them; nothing is created through generated routes (POST
 * /api/v1/agency/submissions saves them for the signed-in agency). What the
 * agency sent never changes after it arrives, except by the agency's own
 * resend; an admin in person decides (status, feedback and internal notes),
 * and the server records who decided and when. One reference per agency
 * (the unique index on agency and externalRef), which also keeps two
 * identical requests at once down to one record.
 */
export const submissionsCollection = (options: AgencyContentOptions, usersSlug: string): CollectionConfig => {
  const { isStaff, isAdmin, target, topics } = options
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  const fixed: FieldAccess = () => false
  const byAdmin: FieldAccess = ({ req }) => isAdmin(req)
  const readOnly = { readOnly: true }
  const sent = (field: Field & { name: string }): Field => ({ ...field, access: { update: fixed }, admin: { ...(field.admin ?? {}), ...readOnly } }) as Field
  return {
    slug: SUBMISSIONS,
    labels: { singular: 'External article', plural: 'External articles' },
    admin: {
      useAsTitle: 'title',
      group: 'External contributor',
      defaultColumns: ['title', 'agency', 'status', 'updatedAt'],
      description: 'Articles sent by external contributors. Nothing here is public. Accepting one creates a draft article.',
    },
    access: {
      create: () => false,
      read: ({ req }) => isStaff(req),
      update: ({ req }) => isAdmin(req),
      delete: ({ req }) => isAdmin(req),
    },
    indexes: [{ fields: ['agency', 'externalRef'], unique: true }],
    hooks: { beforeChange: [decideSubmission(options)], afterChange: [queueAutomaticWork], afterError: [undoFailedAccept(options)] },
    fields: [
      sent({ name: 'agency', label: 'Contributor', type: 'relationship', relationTo: AGENCIES as never, required: true, index: true }),
      sent({ name: 'externalRef', type: 'text', required: true, maxLength: 100 }),
      sent({ name: 'contentType', type: 'select', options: [{ label: 'Article', value: 'article' }], required: true }),
      sent({ name: 'title', type: 'text', required: true, maxLength: 160 }),
      // Its own maxLength: Payload's default for text is 40,000 characters (config defaultMaxTextLength).
      sent({ name: 'bodyMarkdown', type: 'textarea', required: true, maxLength: limits.maxBodyChars }),
      sent({ name: 'topic', type: 'relationship', relationTo: topics.collection as never }),
      sent({ name: 'heroImage', type: 'relationship', relationTo: SUBMISSION_FILES as never }),
      sent({ name: 'images', type: 'relationship', relationTo: SUBMISSION_FILES as never, hasMany: true }),
      sent({ name: 'metaTitle', type: 'text', maxLength: 160 }),
      sent({ name: 'metaDescription', type: 'textarea', maxLength: 300 }),
      {
        name: 'status',
        type: 'select',
        required: true,
        defaultValue: 'in_review',
        index: true,
        options: STATUSES.map((value) => ({ label: LABELS[value], value })),
        access: { update: byAdmin },
        admin: { position: 'sidebar' },
      },
      {
        name: 'feedback',
        type: 'textarea',
        access: { update: byAdmin },
        admin: { description: 'Shown to the contributor. Needed to ask for changes or to reject.' },
      },
      {
        name: 'internalNotes',
        type: 'textarea',
        access: { update: byAdmin },
        admin: { description: 'For the site team only. Never shown to the contributor.' },
      },
      // Set by the server only.
      { name: 'contentHash', type: 'text', index: true, access: { update: fixed }, admin: { ...readOnly, hidden: true } },
      { name: 'revision', type: 'number', defaultValue: 1, access: { update: fixed }, admin: { ...readOnly, position: 'sidebar' } },
      {
        name: 'approvalRequired',
        type: 'checkbox',
        access: { update: fixed },
        admin: { ...readOnly, position: 'sidebar', description: 'The setting when the article arrived, which it follows.' },
      },
      { name: 'manualPublishRequired', type: 'checkbox', access: { update: fixed }, admin: { ...readOnly, position: 'sidebar' } },
      { name: 'post', type: 'relationship', relationTo: target.collection as never, access: { update: fixed }, admin: { ...readOnly, position: 'sidebar' } },
      { name: 'publishedUrl', type: 'text', access: { update: fixed }, admin: { ...readOnly, position: 'sidebar' } },
      { name: 'decidedBy', type: 'relationship', relationTo: usersSlug as never, access: { update: fixed }, admin: { ...readOnly, position: 'sidebar' } },
      { name: 'decidedAt', type: 'date', access: { update: fixed }, admin: { ...readOnly, position: 'sidebar' } },
      {
        name: 'finishNow',
        type: 'checkbox',
        label: 'Finish now',
        access: { update: byAdmin },
        admin: {
          position: 'sidebar',
          description: 'For an accepted article the automatic job could not finish: makes the draft now, as you, and publishes it if it arrived with manual publishing off.',
          condition: (data) => data?.status === 'accepted',
        },
      },
      // Held while the accept steps run, so an article is accepted once; it expires unless renewed (../review.ts).
      { name: 'acceptLock', type: 'text', access: { read: fixed, update: fixed }, admin: { hidden: true } },
      { name: 'acceptLockUntil', type: 'date', access: { read: fixed, update: fixed }, admin: { hidden: true } },
    ],
  }
}
