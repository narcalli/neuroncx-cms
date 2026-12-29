import type { PayloadRequest } from 'payload'

import { AGENCIES } from './slugs'

/** Signed in with an agency's API key (spec section 4.1). */
export const isAgency = ({ user }: Pick<PayloadRequest, 'user'>): boolean => user?.collection === AGENCIES

export type SignedInAgency = { id: string; name: string; active: boolean; keyExpiresAt: string; hourlyLimit: number }

/** The signed-in agency, from the request alone: never from anything the agency sends. */
export const agencyOf = (req: PayloadRequest): SignedInAgency | null => {
  if (!isAgency(req)) return null
  const user = req.user as unknown as Record<string, unknown>
  // Payload labels every key sign-in 'api-key' (payload 3.84.1, auth/strategies/apiKey.js); agencies have no other.
  if (user._strategy !== 'api-key') return null
  return {
    id: String(user.id),
    name: String(user.name ?? ''),
    active: user.active === true,
    keyExpiresAt: String(user.keyExpiresAt ?? ''),
    hourlyLimit: typeof user.hourlyLimit === 'number' ? user.hourlyLimit : 0,
  }
}
