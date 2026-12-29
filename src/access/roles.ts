import type { PayloadRequest } from 'payload'

import type { User } from '@/payload-types'

export type Role = User['role']

/**
 * True when the signed-in user has one of these roles (src/fields/role.ts).
 * A user saved before roles existed has none in the database, but Payload
 * fills the default on read, so they count as Author until
 * scripts/backfill-user-roles.ts gives them a role. Only a users record has
 * a role: a role field on another auth collection never counts.
 */
export const hasRole = (user: PayloadRequest['user'], ...roles: Role[]): boolean =>
  Boolean(user && user.collection === 'users' && 'role' in user && user.role && roles.includes(user.role))
