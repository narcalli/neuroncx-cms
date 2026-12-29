import type { Access, CollectionConfig, Field, Payload, Where } from 'payload'

import { isServerWrite, serverContext } from './context'
import { SUBMISSIONS } from './slugs'
import type { AgencyContentOptions } from './types'

/** On the media collection: the agency article an image was copied for, until its post is published. */
export const HELD_FIELD = 'agencyHeldFor'

const heldField = (): Field => ({
  name: HELD_FIELD,
  type: 'relationship',
  relationTo: SUBMISSIONS as never,
  index: true,
  access: { create: ({ req }) => isServerWrite(req.context), update: () => false },
  admin: { position: 'sidebar', readOnly: true, description: 'Copied from an agency article. Hidden from visitors until its post is published.' },
})

/**
 * The media collection with held images out of sight: for anyone but staff
 * (visitors, agency keys), its own read rule plus "not held". Payload's file
 * route checks the same rule (uploads/checkFileAccess.js), so a held image's
 * file address is refused too. A file served from somewhere Payload does not
 * check (a public bucket, Next's public folder) is not covered by this.
 */
export const withAgencyMedia = (collection: CollectionConfig, options: AgencyContentOptions): CollectionConfig => {
  const own = collection.access?.read
  const read: Access = async (args) => {
    const base = own ? await own(args) : Boolean(args.req.user)
    if (!base || options.isStaff(args.req)) return base
    const notHeld: Where = { [HELD_FIELD]: { equals: null } }
    return base === true ? notHeld : { and: [base as Where, notHeld] }
  }
  return { ...collection, access: { ...collection.access, read }, fields: [...collection.fields, heldField()] }
}

/** The article's post is published: its images are shown. */
export const releaseHeldMedia = async (payload: Payload, options: AgencyContentOptions, submissionId: string) => {
  await payload.update({
    collection: options.media.collection as never,
    where: { [HELD_FIELD]: { equals: submissionId } },
    data: { [HELD_FIELD]: null } as never,
    depth: 0,
    overrideAccess: true,
    context: serverContext(),
  })
}
