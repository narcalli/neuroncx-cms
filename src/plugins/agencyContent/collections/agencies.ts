import type { CollectionConfig } from 'payload'

import { requeueWaiting } from '../automatic'
import { AGENCIES } from '../slugs'
import type { AgencyContentOptions } from '../types'

/**
 * Agencies (spec section 5.1): an API key each, and nothing else. No password
 * sign-in and no admin screen (access.admin), so the key is all an agency
 * has. Payload signs a key in whatever active and keyExpiresAt say; the
 * agency endpoints check both on every call (../auth.ts). Everything here is
 * an admin's, in person: a key never reads or changes an agency, its own
 * included, so an agency cannot raise its own limit or expiry.
 */
export const agenciesCollection = ({ isAdmin }: AgencyContentOptions): CollectionConfig => {
  const admin = ({ req }: { req: Parameters<typeof isAdmin>[0] }) => isAdmin(req)
  return {
    slug: AGENCIES,
    labels: { singular: 'Contributor', plural: 'Contributor list' },
    auth: { useAPIKey: true, disableLocalStrategy: true },
    admin: {
      useAsTitle: 'name',
      group: 'External contributor',
      defaultColumns: ['name', 'contactEmail', 'active', 'keyExpiresAt', 'hourlyLimit'],
      description: 'External contributors, such as content agencies, and their API keys. A key works only while the contributor is active and before its expiry date.',
    },
    // Switched back on: its accepted articles waiting for the automatic job are queued again.
    hooks: { afterChange: [requeueWaiting] },
    access: {
      admin: () => false,
      create: admin,
      read: admin,
      update: admin,
      delete: admin,
      unlock: admin,
    },
    fields: [
      { name: 'name', type: 'text', required: true, unique: true },
      { name: 'contactEmail', type: 'email', required: true },
      {
        name: 'active',
        type: 'checkbox',
        defaultValue: true,
        admin: { description: 'Off: the key is refused at once, and waiting articles are not published.' },
      },
      {
        name: 'keyExpiresAt',
        type: 'date',
        required: true,
        admin: { description: 'The key is refused from this moment.', date: { pickerAppearance: 'dayAndTime' } },
      },
      {
        name: 'hourlyLimit',
        type: 'number',
        defaultValue: 60,
        min: 1,
        required: true,
        admin: { description: 'API calls allowed per hour.' },
      },
    ],
  }
}
