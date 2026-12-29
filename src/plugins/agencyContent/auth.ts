import type { Endpoint, PayloadHandler, PayloadRequest } from 'payload'

import { agencyOf, type SignedInAgency } from './access'
import { AgencyApiError, errorResponse } from './errors'

export type AgencyHandler = (req: PayloadRequest, agency: SignedInAgency) => Promise<Response>

/** Runs before every agency handler, after the key checks (the hourly limit, step 6). */
export type BeforeAgencyCall = (req: PayloadRequest, agency: SignedInAgency) => Promise<void>

const KEY_HEADER = 'Authorization: agencies API-Key <key>'

/**
 * Spec section 6, rule 1, on every agency endpoint: custom endpoints check no
 * sign-in of their own. Signed in with an agency key (a staff key or a person
 * is refused too), the agency switched on, the key not past keyExpiresAt.
 * Payload signs a key in whatever these say, so they are checked here on
 * every call. Then the agency's own handler, with the agency taken from the
 * sign-in only (rule 2).
 */
export const withAgency =
  (handler: AgencyHandler, before?: BeforeAgencyCall): PayloadHandler =>
  async (req) => {
    const agency = agencyOf(req)
    if (!agency) return errorResponse('unauthorized', `Send your agency API key in the header ${KEY_HEADER}.`)
    if (!agency.active) return errorResponse('unauthorized', 'This API key is switched off. Ask the site team to switch it back on.')
    const expires = Date.parse(agency.keyExpiresAt)
    if (!Number.isFinite(expires) || expires <= Date.now()) return errorResponse('unauthorized', 'This API key has expired. Ask the site team for a new expiry date.')
    try {
      if (before) await before(req, agency)
      return await handler(req, agency)
    } catch (err) {
      if (err instanceof AgencyApiError) return err.toResponse()
      req.payload.logger.error({ err }, `Agency API ${req.method} ${req.pathname ?? ''} failed`)
      return errorResponse('server_error', 'Something went wrong on our side. Try again later.')
    }
  }

export const agencyEndpoint = (method: Endpoint['method'], path: string, handler: AgencyHandler, before?: BeforeAgencyCall): Endpoint => ({
  method,
  path,
  handler: withAgency(handler, before),
})
