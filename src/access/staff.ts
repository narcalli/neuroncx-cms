import type { PayloadRequest } from 'payload'

/**
 * Someone from the CMS team: signed in from the users collection, as a
 * person or with their API key (an MCP request signs in as the key's owner
 * in users too). Not merely signed in: any other auth collection (agency
 * keys, for one) is never staff, so "signed in" rules must use this, not
 * Boolean(req.user).
 */
export const isStaff = ({ user }: Pick<PayloadRequest, 'user'>): boolean => user?.collection === 'users'

/** Signed in, but not from users: refused wherever staff would be let in. */
export const isOutsider = ({ user }: Pick<PayloadRequest, 'user'>): boolean => Boolean(user) && user?.collection !== 'users'

/** Signed in with an agency's API key (src/plugins/agencyContent). */
export { isAgency } from '@/plugins/agencyContent/access'
